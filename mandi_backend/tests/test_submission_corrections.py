from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.establishments.models import Establishment, EstablishmentType
from apps.inspections.models import Checklist
from apps.integrations.models import CollectionSubmission, FormDeployment
from apps.integrations.providers import RemoteSubmission

SUBMISSION_XML = """<?xml version="1.0"?>
<data>
  <amount>5</amount>
  <photo>blur.jpg</photo>
  <rated>1</rated>
  <scoring><score_total>1</score_total><result_pct>50</result_pct></scoring>
  <meta><instanceID>uuid:old</instanceID></meta>
</data>
"""

FORM_XML = """<?xml version="1.0"?>
<h:html xmlns:h="http://www.w3.org/1999/xhtml">
  <h:head><model>
    <bind nodeset="/data/scoring/score_total" calculate="if( /data/rated  = '1', 1, 0)"/>
    <bind nodeset="/data/scoring/result_pct" calculate="if( /data/scoring/score_total  &gt; 0, round(100 *  /data/scoring/score_total  div 1, 1), 0)"/>
  </model></h:head>
</h:html>
"""


class FakeProvider:
    name = "odk"

    def __init__(self):
        self.version = "uuid:old"
        self.published = ""
        self.uploads = []
        self.opened = []
        self.remote = RemoteSubmission(
            submission_id="s1",
            establishment_id="",
            submitted_at=timezone.now(),
            form_version="v1",
            data={
                "amount": "7",
                "photo": "blur.jpg",
                "rated": "0",
                "__system": {"submissionDate": timezone.now().isoformat()},
            },
        )

    def submission_version(self, deployment, submission_id):
        return self.version

    def submission_xml(self, deployment, submission_id):
        return SUBMISSION_XML

    def form_definition(self, deployment):
        return FORM_XML

    def update_submission(self, deployment, submission_id, xml):
        self.published = xml
        return {}

    def upload_attachment(self, deployment, submission_id, filename, content, content_type):
        self.uploads.append((filename, content, content_type))
        return {}

    def open_attachment(self, deployment, submission_id, filename, version=None):
        self.opened.append((filename, version))
        return FakeDownload()

    def submission(self, deployment, submission_id):
        return self.remote


class FakeDownload:
    def iter_content(self, chunk_size=8192):
        yield b"old-bytes"

    def close(self):
        return None


class SubmissionCorrectionTests(TestCase):
    def setUp(self):
        self.reviewer = get_user_model().objects.create_user(
            username="corrector", display_name="Corrections officer"
        )
        self.reviewer.groups.add(Group.objects.get(name="Mandi inspection reviewers"))
        self.client = APIClient()
        self.client.force_authenticate(self.reviewer)
        self.checklist = Checklist.objects.create(code="correct", name="Corrections")
        self.deployment = FormDeployment.objects.create(
            checklist=self.checklist,
            provider="odk",
            project_id="1",
            form_id="correct",
            status="deployed",
            schema={
                "labels": {
                    "amount": "Amount",
                    "photo": "Photo",
                    "rated": "Rated",
                    "inspector_name": "Inspector",
                },
                "types": {
                    "amount": "integer",
                    "photo": "image",
                    "rated": "select_one yesno",
                    "inspector_name": "text",
                },
                "order": ["amount", "photo", "rated", "inspector_name"],
                "choices": {"rated": {"1": "Yes", "0": "No"}},
                "paths": {},
                "repeats": ["inspectors"],
                "repeat_questions": {"inspector_name": "inspectors"},
            },
        )
        establishment = Establishment.objects.create(
            name="Correction site", kind=EstablishmentType.objects.first()
        )
        self.submission = CollectionSubmission.objects.create(
            deployment=self.deployment,
            submission_id="s1",
            establishment=establishment,
            submitted_at=timezone.now(),
            review_status="needs_correction",
            reviewed_by=self.reviewer,
            reviewed_at=timezone.now(),
            correction_assignee=self.reviewer,
            correction_due=timezone.localdate(),
            data={
                "amount": "5",
                "photo": "blur.jpg",
                "rated": "1",
                "__system": {"submitterId": 999},
            },
        )
        self.url = f"/api/v1/collection-submissions/{self.submission.pk}/corrections/"
        self.provider = FakeProvider()
        patcher = patch(
            "apps.integrations.corrections.provider", lambda name: self.provider
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        api_patcher = patch(
            "config.api.collection.provider", lambda name: self.provider
        )
        api_patcher.start()
        self.addCleanup(api_patcher.stop)

    def post(self, payload, **kwargs):
        return self.client.post(self.url, payload, format=kwargs.pop("format", "json"), **kwargs)

    def test_form_lists_editable_answers_and_attachments(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.data)
        names = [item["name"] for item in response.data["questions"]]
        self.assertEqual(names, ["amount", "photo", "rated"])
        photo = next((item for item in response.data["attachments"]), None)
        self.assertEqual(photo["filename"], "blur.jpg")
        rate = next(item for item in response.data["questions"] if item["name"] == "rated")
        self.assertEqual({choice["value"] for choice in rate["choices"]}, {"1", "0"})
        self.assertTrue(response.data["can_correct"])

    def test_correction_publishes_version_and_reopens_review(self):
        response = self.post(
            {"changes": {"amount": "7", "rated": "0"}, "note": "Wrong count"}
        )
        self.assertEqual(response.status_code, 200, response.data)
        published = self.provider.published
        self.assertIn("<amount>7</amount>", published)
        self.assertIn("<rated>0</rated>", published)
        self.assertIn("<deprecatedID>uuid:old</deprecatedID>", published)
        self.assertNotIn("uuid:old</instanceID>", published)
        self.assertEqual(response.data["correction"]["changes"], {"amount": "7", "rated": "0"})
        self.submission.refresh_from_db()
        self.assertEqual(self.submission.review_status, "pending")
        self.assertIsNone(self.submission.correction_assignee)
        self.assertIsNone(self.submission.correction_due)
        self.assertEqual(self.submission.corrections.count(), 1)

    def test_stale_version_is_conflict(self):
        response = self.post(
            {
                "changes": {"amount": "9"},
                "expected_version": "uuid:other",
            }
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.provider.published, "")
        self.assertFalse(self.submission.corrections.exists())

    def test_attachment_replacement_keeps_current_filename(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        file = SimpleUploadedFile("clear.jpg", b"jpeg", content_type="image/jpeg")
        response = self.client.post(
            self.url,
            {"changes": "{}", "file.photo": file},
            format="multipart",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(
            self.provider.uploads, [("blur.jpg", b"jpeg", "image/jpeg")]
        )
        self.assertEqual(response.data["correction"]["replaced_files"], ["photo"])
        self.submission.refresh_from_db()
        self.assertEqual(self.submission.review_status, "pending")
        self.assertIsNone(self.submission.correction_due)

    def test_invalid_choice_and_unknown_question_are_rejected(self):
        self.assertEqual(self.post({"changes": {"rated": "9"}}).status_code, 400)
        self.assertEqual(self.post({"changes": {"invented": "x"}}).status_code, 400)
        self.assertEqual(self.post({"changes": {}}).status_code, 400)

    def test_repeat_questions_are_not_offered(self):
        response = self.client.get(self.url)
        names = [item["name"] for item in response.data["questions"]]
        self.assertNotIn("inspector_name", names)

    def test_repeat_answers_are_ignored_alongside_editable_ones(self):
        response = self.post(
            {"changes": {"amount": "7", "inspector_name": "Ali"}}
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["correction"]["changes"], {"amount": "7"})
        self.assertNotIn("Ali", self.provider.published)

    def test_repeat_only_correction_is_rejected(self):
        response = self.post({"changes": {"inspector_name": "Ali"}})
        self.assertEqual(response.status_code, 400)
        self.assertIn("repeats", str(response.data))
        self.assertEqual(self.provider.published, "")

    def test_attachment_names_are_not_edited_as_answers(self):
        response = self.post({"changes": {"amount": "7", "photo": "other.jpg"}})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn("other.jpg", self.provider.published)
        self.assertEqual(response.data["correction"]["changes"], {"amount": "7"})

    def test_unchanged_answer_is_not_recorded(self):
        response = self.post({"changes": {"amount": "5"}})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.provider.published, "")
        self.assertFalse(self.submission.corrections.exists())

    def test_unchanged_answers_are_dropped_from_a_mixed_payload(self):
        response = self.post(
            {"changes": {"amount": "7", "rated": "1", "inspector_name": ""}}
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["correction"]["changes"], {"amount": "7"})
        self.assertIn("<rated>1</rated>", self.provider.published)

    def test_scores_are_recalculated_after_the_correction(self):
        response = self.post({"changes": {"rated": "0"}})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIn("<score_total>0</score_total>", self.provider.published)
        self.assertIn("<result_pct>0</result_pct>", self.provider.published)
        self.assertGreater(response.data["correction"]["recalculated_fields"], 0)

    def test_attachment_urls_carry_the_submission_version(self):
        CollectionSubmission.objects.filter(pk=self.submission.pk).update(
            data={
                **self.submission.data,
                "meta": {"instanceID": "uuid:first-version"},
                "_attachments": [{"filename": "blur.jpg", "mimetype": "image/jpeg"}],
            }
        )
        response = self.client.get(f"/api/v1/collection-submissions/{self.submission.pk}/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["attachments"][0]["url"].endswith("?v=first-version"))

    def test_previous_file_comes_from_the_version_before_the_correction(self):
        from apps.integrations.models import SubmissionCorrection

        record = SubmissionCorrection.objects.create(
            submission=self.submission,
            changes={},
            replaced_files=["photo"],
            previous_version="uuid:before",
            new_version="uuid:after",
        )
        history = self.client.get(self.url).data["corrections"]
        previous = history[0]["previous_files"][0]
        self.assertEqual(previous["filename"], "blur.jpg")
        self.assertEqual(previous["kind"], "image")

        response = self.client.get(
            f"/api/v1/collection-submissions/{self.submission.pk}/corrections/"
            f"{record.pk}/attachments/blur.jpg/"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(b"".join(response.streaming_content), b"old-bytes")
        self.assertEqual(self.provider.opened, [("blur.jpg", "uuid:before")])
        self.assertIn("immutable", response["Cache-Control"])

    def test_history_lists_previous_and_current_values(self):
        self.post({"changes": {"amount": "7"}, "note": "Wrong count"})
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.data)
        entry = response.data["corrections"][0]
        self.assertEqual(entry["note"], "Wrong count")
        self.assertEqual(entry["changes"], [
            {
                "name": "amount",
                "label": "Amount",
                "label_translations": {},
                "previous": "5",
                "current": "7",
            }
        ])
        detail = self.client.get(f"/api/v1/collection-submissions/{self.submission.pk}/")
        self.assertEqual(detail.data["corrections"][0]["changes"][0]["previous"], "5")

    def test_history_hides_entries_that_changed_nothing(self):
        from apps.integrations.models import SubmissionCorrection

        SubmissionCorrection.objects.create(
            submission=self.submission,
            changes={"amount": "5"},
            previous={"amount": "5"},
        )
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["corrections"], [])

    def test_requires_permission(self):
        viewer = get_user_model().objects.create_user(username="viewer-only")
        viewer.groups.add(Group.objects.get(name="Mandi viewers"))
        self.client.force_authenticate(viewer)
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.assertEqual(self.post({"changes": {"amount": "1"}}).status_code, 403)

    def test_cannot_correct_own_submission(self):
        from apps.integrations.models import CollectorGrant

        CollectorGrant.objects.create(
            user=self.reviewer, deployment=self.deployment, remote_id="999"
        )
        response = self.post({"changes": {"amount": "8"}})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.provider.published, "")
