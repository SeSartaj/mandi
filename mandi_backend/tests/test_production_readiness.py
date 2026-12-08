from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch, Mock
import io

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from django.utils import timezone
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.accounts.models import ApiSession, MfaDevice, AuditEvent
from apps.accounts.security import issue_session, verify_mfa, limit_login
from apps.establishments.models import Establishment, EstablishmentType
from apps.inspections.models import Checklist, InspectionTarget, InspectionTask
from apps.integrations.models import FormDeployment, FormVersion, CollectionSubmission, CollectorGrant
from apps.integrations.collection import sync, deploy
from apps.integrations.reviews import update_synced_submission, review_submission
from config.api.collection import CollectionSubmissionSerializer


class ProductionReadinessTests(TestCase):
    def setUp(self):
        cache.clear()
        self.admin = get_user_model().objects.create_superuser(username="readiness", email="ready@example.test", password="StrongPassword-2026!")
        self.client = APIClient(); self.client.force_authenticate(self.admin)
        self.site = Establishment.objects.create(name="Original site", kind=EstablishmentType.objects.get(pk="pharmacy"))
        self.checklist = Checklist.objects.create(name="Readiness", code="readiness")
        self.deployment = FormDeployment.objects.create(checklist=self.checklist, project_id="1", form_id="ready", status="deployed", deployed_at=timezone.now(), schema={"labels": {"answer": "New label"}, "order": ["answer"]})

    def submission(self, identity="one", **values):
        return CollectionSubmission.objects.create(deployment=self.deployment, submission_id=identity, establishment=self.site, submitted_at=timezone.now(), data={"answer": "yes"}, **values)

    def test_failed_republish_continues_importing_last_published_form(self):
        self.checklist.xlsform.save("invalid.xlsx", ContentFile(b"invalid"))
        from rest_framework.exceptions import ValidationError
        with self.assertRaises(ValidationError):
            deploy(self.admin, self.checklist.pk)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "failed")
        with patch("apps.integrations.collection.provider") as provider:
            provider.return_value.submissions.return_value = [SimpleNamespace(submission_id="remote", establishment_id="", data={"answer": "yes"}, submitted_at=timezone.now(), form_version="")]
            self.assertEqual(sync(self.admin)["created"], 1)

    def test_historical_schema_uses_exact_version_and_never_latest_labels(self):
        old = FormVersion.objects.create(deployment=self.deployment, version="old", schema={"labels": {"answer": "Old label"}, "types": {"answer": "text"}, "order": ["answer"]})
        row = self.submission(form_version="old")
        self.assertEqual(CollectionSubmissionSerializer(row).data["answers"][0]["label"], "Old label")
        row.form_version = "unknown"
        output = CollectionSubmissionSerializer(row).data
        self.assertFalse(output["historical_schema_available"])
        self.assertNotIn("New label", str(output["answers"]))

    def test_snapshot_is_preserved_on_retry_and_replaced_on_identity_correction(self):
        row = self.submission(establishment_snapshot={"name": "Historical site"})
        values = {"establishment": self.site, "establishment_snapshot": {"name": "Changed site"}, "data": row.data, "form_version": "", "submitted_at": row.submitted_at}
        update_synced_submission(self.deployment, row.submission_id, values)
        row.refresh_from_db(); self.assertEqual(row.establishment_snapshot["name"], "Historical site")
        other = Establishment.objects.create(name="Other", kind=self.site.kind)
        values.update(establishment=other, establishment_snapshot={"name": "Other"})
        update_synced_submission(self.deployment, row.submission_id, values)
        row.refresh_from_db(); self.assertEqual(row.establishment_snapshot["name"], "Other")

    def test_native_odk_identity_and_revoked_credentials_preserve_attribution(self):
        collector = get_user_model().objects.create_user(username="collector")
        CollectorGrant.objects.create(user=collector, deployment=self.deployment, remote_id="42", active=False)
        row = self.submission(); row.data = {"__system": {"submitterId": 42}}; row.save()
        response = self.client.get("/api/v1/dashboard/employee-activity/")
        self.assertEqual(next(row["submission_count"] for row in response.data if row["id"] == collector.pk), 1)

    def test_published_project_with_submissions_cannot_be_reassigned(self):
        self.submission()
        self.checklist.xlsform.save("placeholder.xlsx", ContentFile(b"placeholder"))
        response = self.client.post(f"/api/v1/checklists/{self.checklist.pk}/deploy/", {"project_id": 9})
        self.assertEqual(response.status_code, 400)
        self.deployment.refresh_from_db(); self.assertEqual(self.deployment.project_id, "1")

    def test_unmatched_submissions_remain_in_review_queue(self):
        with patch("apps.integrations.collection.provider") as provider:
            provider.return_value.submissions.return_value = [SimpleNamespace(submission_id="unknown", establishment_id="00000000-0000-0000-0000-000000000001", data={"answer": "yes"}, submitted_at=timezone.now(), form_version="")]
            self.assertEqual(sync(self.admin)["created"], 1)
        response = self.client.get("/api/v1/unmatched-submissions/")
        self.assertEqual(response.status_code, 200); self.assertEqual(response.data["count"], 1)
        row = CollectionSubmission.objects.get(submission_id="unknown")
        self.assertEqual(self.client.post(f"/api/v1/unmatched-submissions/{row.pk}/", {"establishment_id": str(self.site.pk)}).status_code, 204)
        row.refresh_from_db(); self.assertEqual(row.establishment_id, self.site.pk)

    def test_incremental_query_includes_new_and_edited_submissions(self):
        from apps.integrations.odk import OdkProvider
        self.deployment.last_synced_at = timezone.now()
        response = Mock(); response.json.return_value = {"value": []}
        with patch("apps.integrations.odk.request", return_value=response) as request:
            list(OdkProvider().submissions(self.deployment))
        from urllib.parse import parse_qs, urlsplit
        condition = parse_qs(urlsplit(request.call_args.args[1]).query)["$filter"][0]
        self.assertIn("submissionDate ge", condition); self.assertIn("updatedAt ge", condition)

    def test_coverage_separates_approved_and_excludes_rejected(self):
        row = self.submission()
        other = self.submission("two")
        review_submission(self.admin, row.pk, "approved", "", 0)
        review_submission(self.admin, other.pk, "rejected", "Invalid evidence", 0)
        InspectionTarget.objects.create(year=timezone.localdate().year, kind=self.site.kind, visits_per_year=3)
        response = self.client.get("/api/v1/reports/coverage/")
        self.assertEqual(response.status_code, 200, response.data)
        record = next(row for row in response.data["results"] if row["id"] == str(self.site.pk))
        self.assertEqual((record["submitted"], record["approved"], record["remaining"]), (1, 1, 2))

    def test_export_neutralizes_formulas_and_produces_valid_workbook(self):
        self.site.name = "=HYPERLINK(1)"; self.site.save()
        response = self.client.get("/api/v1/reports/coverage/", {"export": "csv"})
        self.assertEqual(response.status_code, 200); self.assertIn(b"'=HYPERLINK", response.content)
        from openpyxl import load_workbook
        response = self.client.get("/api/v1/reports/coverage/", {"export": "xlsx"})
        self.assertEqual(response.status_code, 200)
        book = load_workbook(io.BytesIO(response.content)); self.assertEqual(book.active.cell(2, 2).data_type, "s")

    def test_evidence_requirement_blocks_approval(self):
        self.checklist.require_photo = True; self.checklist.save()
        row = self.submission()
        response = self.client.post(f"/api/v1/collection-submissions/{row.pk}/reviews/", {"status": "approved", "notes": "", "expected_revision": 0}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(CollectionSubmission.objects.get(pk=row.pk).review_status, "pending")

    def test_task_resolution_requires_notes_and_inspectors_only_see_own_work(self):
        actor = get_user_model().objects.create_user(username="assigned")
        actor.groups.add(Group.objects.get(name="Mandi inspectors"))
        task = InspectionTask.objects.create(kind="inspection", title="Visit", establishment=self.site, assignee=actor, due_date=timezone.localdate())
        self.client.force_authenticate(actor)
        self.assertEqual(self.client.get("/api/v1/tasks/").data["count"], 1)
        self.assertEqual(self.client.patch(f"/api/v1/tasks/{task.pk}/", {"status": "resolved"}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(f"/api/v1/tasks/{task.pk}/", {"status": "resolved", "resolution": "Visited and verified"}, format="json").status_code, 200)
        self.assertEqual(self.client.patch(f"/api/v1/tasks/{task.pk}/", {"assignee": self.admin.pk}, format="json").status_code, 403)

    def test_merge_retains_snapshot_and_hides_duplicate_from_registry(self):
        duplicate = Establishment.objects.create(name="Duplicate", kind=self.site.kind)
        row = self.submission(establishment_snapshot={"name": "Duplicate"}); row.establishment = duplicate; row.save()
        response = self.client.post(f"/api/v1/establishments/{self.site.pk}/merge/", {"duplicate_id": str(duplicate.pk)})
        self.assertEqual(response.status_code, 200, response.data)
        row.refresh_from_db(); self.assertEqual(row.establishment_id, self.site.pk); self.assertEqual(row.establishment_snapshot["name"], "Duplicate")
        self.assertEqual(self.client.get("/api/v1/establishments/", {"search": "Duplicate"}).data["count"], 0)


class SessionSecurityTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_superuser(username="secure", email="secure@example.test", password="StrongPassword-2026!")
        self.client = APIClient()

    def login(self, **extra):
        return self.client.post("/api/v1/auth/login/", {"email": self.user.email, "password": "StrongPassword-2026!", **extra}, format="json")

    def test_device_tokens_are_distinct_hashed_and_independently_revocable(self):
        first, second = self.login(), self.login()
        self.assertEqual(first.status_code, 200); self.assertNotEqual(first.data["token"], second.data["token"])
        self.assertFalse(ApiSession.objects.filter(digest=first.data["token"]).exists())
        self.client.credentials(HTTP_AUTHORIZATION="Token " + first.data["token"])
        self.assertEqual(self.client.post("/api/v1/auth/logout/").status_code, 204)
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 401)
        self.client.credentials(HTTP_AUTHORIZATION="Token " + second.data["token"])
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 200)

    def test_expiry_and_password_reset_revoke_sessions(self):
        token, row = issue_session(self.user)
        ApiSession.objects.filter(pk=row.pk).update(expires_at=timezone.now() - timedelta(seconds=1))
        self.client.credentials(HTTP_AUTHORIZATION="Token " + token)
        self.assertEqual(self.client.get("/api/v1/auth/me/").status_code, 401)
        issue_session(self.user)
        self.user.set_password("NewStrongPassword-2026!"); self.user.save()
        self.assertEqual(ApiSession.objects.filter(user=self.user).count(), 0)

    @override_settings(REQUIRE_ADMIN_MFA=True)
    def test_admin_enrollment_is_restricted_and_recovery_codes_are_single_use(self):
        import pyotp
        response = self.login(); self.assertEqual(response.status_code, 200)
        self.client.credentials(HTTP_AUTHORIZATION="Token " + response.data["token"])
        self.assertEqual(self.client.get("/api/v1/establishments/").status_code, 403)
        response = self.client.post("/api/v1/auth/security/", {"action": "enroll", "password": "StrongPassword-2026!"}, format="json")
        self.assertEqual(response.status_code, 200)
        secret = response.data["secret"]
        response = self.client.post("/api/v1/auth/security/", {"action": "confirm", "password": "StrongPassword-2026!", "otp": pyotp.TOTP(secret).now()}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(verify_mfa(self.user, pyotp.TOTP(secret).now()))
        recovery = response.data["recovery_codes"][0]
        self.assertTrue(verify_mfa(self.user, recovery)); self.assertFalse(verify_mfa(self.user, recovery))
        self.assertEqual(self.client.get("/api/v1/establishments/").status_code, 200)

    def test_login_limit_is_shared_in_database(self):
        from rest_framework.exceptions import Throttled
        for _ in range(10): limit_login("same-account")
        with self.assertRaises(Throttled): limit_login("same-account")

    def test_audit_has_no_password_or_session_token(self):
        response = self.login()
        serialized = str(list(AuditEvent.objects.values()))
        self.assertNotIn("StrongPassword", serialized); self.assertNotIn(response.data["token"], serialized)
