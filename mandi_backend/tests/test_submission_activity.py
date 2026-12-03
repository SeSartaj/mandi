from types import SimpleNamespace
from unittest.mock import Mock, patch

from django.test import SimpleTestCase
from rest_framework.exceptions import PermissionDenied
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.integrations.submission_activity import entry_metadata, parse_audit, submission_activity
from apps.integrations.providers import CollectionError
from apps.integrations.submissions import submission_answers
from config.api.collection import CollectionSubmissionActivity


def audit_csv(*events):
    return "event,node,start,end\n" + "\n".join(f"{kind},,{timestamp}," for kind, timestamp in events)


class SubmissionActivityTests(SimpleTestCase):
    def test_entry_and_scoring_metadata_stay_out_of_question_answers(self):
        answers = submission_answers({"audit": "audit.csv", "start_location": "34 69 0 5",
            "order_documents": 1, "q_documents_1": "1"}, {})
        self.assertEqual([answer["name"] for answer in answers], ["q_documents_1"])

    def test_entry_metadata_handles_nested_times_and_geojson_without_submission_time_fallback(self):
        entry = entry_metadata({"visit": {
            "start": "2026-11-29T10:00:00+04:30", "end": "2026-11-29T10:10:00+04:30",
            "start_location": {"type": "Point", "coordinates": [69.17, 34.52]},
        }})
        self.assertEqual(entry["duration_seconds"], 600)
        self.assertEqual(entry["started_at"], "2026-11-29T05:30:00+00:00")
        self.assertEqual(entry["location"]["latitude"], 34.52)
        self.assertIsNone(entry_metadata({"_submission_time": "2026-11-29T10:00:00Z"})["started_at"])

    def test_invalid_times_and_locations_do_not_become_valid_observations(self):
        entry = entry_metadata({"start": "bad date", "end": "2026-99-99T00:00:00Z", "start_location": "NaN 69 0 3"})
        self.assertIsNone(entry["started_at"])
        self.assertIsNone(entry["finished_at"])
        self.assertIsNone(entry["location"])
        self.assertIsNone(entry_metadata({"start": "2026-11-29T11:00:00Z", "end": "2026-11-29T10:00:00Z"})["duration_seconds"])

    def test_counts_breaks_and_returns_but_excludes_normal_finalization_exit(self):
        data = parse_audit(audit_csv(
            ("form start", 1700000000000), ("form exit", 1700000060000),
            ("form resume", 1700000180000), ("form exit", 1700000240000),
            ("form resume", 1700000270000), ("form exit", 1700000360000),
            ("form finalize", 1700000360000),
        ))
        self.assertEqual((data["starts"], data["exits"], data["resumes"]), (1, 2, 2))
        self.assertEqual(data["outside_seconds"], 150)
        self.assertTrue(data["events"][-2]["terminal"])

    def test_single_session_has_real_zero_breaks(self):
        data = parse_audit(audit_csv(("form start", 1700000000000), ("form finalize", 1700000060000), ("form exit", 1700000060000)))
        self.assertEqual((data["starts"], data["exits"], data["resumes"]), (1, 0, 0))

    def test_short_break_just_before_finalization_is_still_counted(self):
        data = parse_audit(audit_csv(("form start", 1700000000000),
            ("form exit", 1700000060000), ("form resume", 1700000060100),
            ("form finalize", 1700000060200)))
        self.assertEqual(data["exits"], 1)
        self.assertEqual(data["outside_seconds"], 0.1)

    def test_bad_csv_and_invalid_event_timestamps_are_not_zero_counts(self):
        for content in ["hello", "event,node,start,end\nquestion,/data/a,1,2", audit_csv(("form start", "NaN"))]:
            with self.subTest(content=content), self.assertRaises(ValueError):
                parse_audit(content)

    @patch("apps.integrations.submission_activity.provider")
    def test_no_audit_is_unavailable_not_zero_and_does_not_contact_provider(self, adapter):
        result = submission_activity(SimpleNamespace(data={"audit": "../../unlisted.csv"}))
        self.assertEqual(result["audit"]["status"], "not_recorded")
        self.assertIsNone(result["audit"]["exits"])
        adapter.assert_not_called()

    @patch("apps.integrations.submission_activity.provider")
    def test_authorized_attachment_is_read_closed_and_times_can_come_from_audit(self, adapter):
        response = Mock()
        response.iter_content.return_value = [audit_csv(("form start", 1700000000000), ("form finalize", 1700000060000)).encode()]
        adapter.return_value.open_attachment.return_value = response
        submission = SimpleNamespace(data={"_attachments": [{"filename": "audit.csv"}]}, deployment=SimpleNamespace(provider="odk"), submission_id="uuid:example")
        result = submission_activity(submission)
        self.assertEqual(result["audit"]["status"], "available")
        self.assertEqual(result["entry"]["duration_seconds"], 60)
        response.close.assert_called_once()

    @patch("apps.integrations.submission_activity.provider")
    def test_upstream_outage_preserves_metadata_and_reports_no_counts(self, adapter):
        adapter.return_value.open_attachment.side_effect = CollectionError("Unavailable")
        submission = SimpleNamespace(data={"start": "2026-11-29T10:00:00Z", "_attachments": [{"filename": "audit.csv"}]}, deployment=SimpleNamespace(provider="odk"), submission_id="a")
        result = submission_activity(submission)
        self.assertEqual(result["audit"]["status"], "unavailable")
        self.assertIsNone(result["audit"]["exits"])
        self.assertEqual(result["entry"]["started_at"], "2026-11-29T10:00:00+00:00")

    @patch("config.api.collection.submission_activity")
    @patch("config.api.collection.collection.submissions", side_effect=PermissionDenied())
    def test_permission_check_runs_before_loading_audit(self, submissions, activity):
        request = APIRequestFactory().get("/api/v1/collection-submissions/1/activity/")
        force_authenticate(request, user=Mock(is_authenticated=True))
        response = CollectionSubmissionActivity.as_view()(request, pk=1)
        self.assertEqual(response.status_code, 403)
        activity.assert_not_called()
