import io
import json
import uuid
import zlib
from base64 import b64decode
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit
from unittest.mock import Mock, patch

import requests
from apps.accounts.services import update_employee
from apps.establishments.models import Establishment, EstablishmentType
from apps.inspections.models import Checklist
from apps.inspections.services import deploy_checklist
from apps.integrations.collection import StructureConflict, provision, reissue_credential, revoke, sync, undo_deployment
from apps.integrations.models import (
    CollectionSubmission,
    CollectorCredential,
    CollectorGrant,
    EntityBinding,
    FormDeployment,
    FormVersion,
    WebFormLink,
    WebFormPortal,
)
from apps.integrations.odk import CollectionError, OdkProvider
from apps.integrations.odk import request as odk_request
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient


def workbook():
    book = Workbook()
    survey = book.active
    survey.title = "survey"
    survey.append(["type", "name", "label"])
    survey.append(["integer", "score_total", "Score"])
    settings = book.create_sheet("settings")
    settings.append(["form_id", "version", "form_title"])
    settings.append(["original", "1", "Original"])
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


@override_settings(
    COLLECTION_PROVIDER="odk",
    ODK_PROJECT_ID="1",
    ODK_PUBLIC_URL="https://collect.test",
)
class CollectionWorkflowTests(TestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_superuser(
            username="admin", password="TestPassword-2026!"
        )
        self.collector = get_user_model().objects.create_user(
            username="collector", display_name="Collector"
        )
        self.establishment = Establishment.objects.create(
            name="Pharmacy", kind=EstablishmentType.objects.get(pk="pharmacy")
        )
        self.checklist = Checklist.objects.create(
            code="test",
            name="Checklist",
            xlsform=SimpleUploadedFile("test.xlsx", workbook()),
        )
        self.deployment = FormDeployment.objects.create(
            checklist=self.checklist,
            provider="odk",
            project_id="1",
            form_id="mandi_1",
            status="deployed",
        )
        self.grant = CollectorGrant.objects.create(
            user=self.collector, deployment=self.deployment, remote_id=123
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def tearDown(self):
        for version in FormVersion.objects.filter(deployment=self.deployment):
            if version.xlsform:
                version.xlsform.delete(save=False)
        self.checklist.xlsform.delete(save=False)

    def test_establishment_detail_reports_inspection_counters(self):
        older = timezone.now() - timedelta(days=800)
        for index, submitted_at in enumerate(
            [timezone.now(), timezone.now(), older], start=1
        ):
            CollectionSubmission.objects.create(
                deployment=self.deployment,
                submission_id=f"submission-{index}",
                establishment=self.establishment,
                submitted_at=submitted_at,
                data={},
            )
        response = self.client.get(f"/api/v1/establishments/{self.establishment.pk}/")
        self.assertEqual(response.status_code, 200)
        stats = response.data["inspection_stats"]
        self.assertEqual(stats["total"], 3)
        self.assertEqual(stats["this_year"], 2)
        self.assertIsNotNone(stats["last_submitted_at"])

    def test_establishment_detail_reports_empty_counters_without_submissions(self):
        response = self.client.get(f"/api/v1/establishments/{self.establishment.pk}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data["inspection_stats"],
            {"total": 0, "this_year": 0, "last_submitted_at": None},
        )

    @patch("apps.integrations.collection.sync_entities", return_value={"failed": 0})
    @patch("apps.integrations.collection.ensure_dataset", return_value="establishments")
    @patch("apps.integrations.collection.provider")
    def test_deployment_preserves_original_and_links_entity_list(
        self, provider, ensure, sync_entities
    ):
        Establishment.objects.create(
            name="Factory", kind=EstablishmentType.objects.get(pk="factory")
        )
        original = self.checklist.xlsform.read()
        self.checklist.xlsform.close()
        deploy_checklist(self.admin, self.checklist.pk)
        args = provider.return_value.deploy.call_args.args
        kwargs = provider.return_value.deploy.call_args.kwargs
        prepared = load_workbook(io.BytesIO(args[1]))
        self.assertEqual(prepared["survey"].cell(2, 2).value, "establishment_id")
        self.assertEqual(
            prepared["settings"].cell(2, 1).value, "mandi_1"
        )
        self.assertEqual(kwargs["dataset"], "establishments")
        ensure.assert_called_once()
        sync_entities.assert_called_once_with("1", "establishments")
        with self.checklist.xlsform.open() as source:
            self.assertEqual(source.read(), original)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "deployed")
        self.assertEqual(self.deployment.entity_list, "establishments")

    def test_corrupt_workbook_returns_validation_error_and_retryable_status(self):
        self.checklist.xlsform.save(
            "corrupt.xlsx", SimpleUploadedFile("corrupt.xlsx", b"not a workbook")
        )
        with self.assertRaises(ValidationError):
            deploy_checklist(self.admin, self.checklist.pk)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "failed")

    @patch("apps.integrations.odk.list_projects")
    def test_projects_are_listed_through_mandi(self, list_projects):
        list_projects.return_value = [
            {"id": 1, "name": "Default", "description": "", "archived": False}
        ]
        response = self.client.get("/api/v1/odk/projects/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data[0]["name"], "Default")

    @patch("apps.integrations.odk.create_project")
    def test_projects_can_be_created(self, create_project):
        create_project.return_value = {
            "id": 2,
            "name": "New project",
            "archived": False,
        }
        response = self.client.post(
            "/api/v1/odk/projects/", {"name": "New project"}, format="json"
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["id"], 2)

    @patch("apps.integrations.odk.create_project")
    def test_project_create_reports_missing_central_role(self, create_project):
        forbidden = Mock(status_code=403)
        error = CollectionError("refused")
        error.__cause__ = requests.HTTPError(response=forbidden)
        create_project.side_effect = error
        response = self.client.post(
            "/api/v1/odk/projects/", {"name": "Blocked"}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("Administrator", str(response.data["collection"]))

    @patch("apps.integrations.odk.update_project")
    def test_projects_can_be_renamed_and_archived(self, update_project):
        update_project.return_value = {
            "id": 2,
            "name": "Renamed",
            "archived": True,
        }
        response = self.client.patch(
            "/api/v1/odk/projects/2/",
            {"name": "Renamed", "archived": True},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["archived"])

    @patch("apps.integrations.collection.sync_entities", return_value={"failed": 0})
    @patch("apps.integrations.collection.ensure_dataset", return_value="establishments")
    @patch("apps.integrations.collection.provider")
    def test_deploy_uses_the_selected_project(self, provider, ensure, sync_entities):
        self.grant.active = False
        self.grant.save()
        self.deployment.entity_list = "establishments"
        self.deployment.deployed_at = timezone.now()
        self.deployment.save(update_fields=["entity_list", "deployed_at"])
        deploy_checklist(self.admin, self.checklist.pk, project_id=5)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.project_id, "5")
        sync_entities.assert_called_once_with("5", "establishments")

    @patch("apps.integrations.collection.sync_entities", return_value={"failed": 0})
    @patch("apps.integrations.collection.ensure_dataset", return_value="establishments")
    @patch("apps.integrations.collection.provider")
    def test_failure_is_retryable_and_concurrent_publish_is_rejected(
        self, provider, ensure, sync_entities
    ):
        provider.return_value.deploy.side_effect = CollectionError("offline")
        with self.assertRaises(ValidationError):
            deploy_checklist(self.admin, self.checklist.pk)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "failed")
        self.deployment.status = "deploying"
        from django.utils import timezone

        self.deployment.started_at = timezone.now()
        self.deployment.save()
        with self.assertRaises(ValidationError):
            deploy_checklist(self.admin, self.checklist.pk)
        self.assertEqual(provider.return_value.deploy.call_count, 1)

    @patch("apps.integrations.collection.deploy")
    @patch("apps.integrations.collection.provider")
    def test_undo_of_published_deployment_restores_previous_version(
        self, provider, deploy
    ):
        provider.return_value.form_versions.return_value = [
            {"version": "v2", "published_at": "2026-12-22T10:00:00Z"},
            {"version": "v1", "published_at": "2026-12-21T10:00:00Z"},
        ]
        undo_deployment(self.admin, self.checklist.pk)
        deploy.assert_called_once_with(
            self.admin, self.checklist.pk, force=False, source_version="v1"
        )

    @patch("apps.integrations.collection.provider")
    def test_undo_of_failed_unpublished_attempt_discards_draft_and_clears_error(
        self, provider
    ):
        FormVersion.objects.create(
            deployment=self.deployment,
            version="v1",
            schema={},
            xlsform=ContentFile(b"previous form", name="v1.xlsx"),
        )
        self.deployment.status = "failed"
        self.deployment.error = "Draft validation failed"
        self.deployment.deployed_at = timezone.now()
        self.deployment.save(update_fields=["status", "error", "deployed_at"])
        provider.return_value.form_versions.return_value = [
            {"version": "v1", "published_at": "2026-12-21T10:00:00Z"}
        ]
        provider.return_value.form_version_xlsform.return_value = b"previous form"

        undo_deployment(self.admin, self.checklist.pk)

        provider.return_value.discard_draft.assert_called_once_with(self.deployment)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "deployed")
        self.assertEqual(self.deployment.error, "")

    @patch("apps.integrations.collection.deploy")
    @patch("apps.integrations.collection.provider")
    def test_undo_recovers_previous_version_if_central_published_before_mandi_failed(
        self, provider, deploy
    ):
        FormVersion.objects.create(
            deployment=self.deployment,
            version="v1",
            schema={},
            xlsform=ContentFile(b"previous form", name="v1.xlsx"),
        )
        self.deployment.status = "failed"
        self.deployment.error = "Deployment interrupted"
        self.deployment.deployed_at = timezone.now()
        self.deployment.started_at = timezone.now()
        self.deployment.save(update_fields=["status", "error", "deployed_at", "started_at"])
        provider.return_value.form_versions.return_value = [
            {"version": self.deployment.started_at.strftime("%Y%m%d%H%M%S%f"), "published_at": "2026-12-22T10:00:00Z"},
            {"version": "v1", "published_at": "2026-12-21T10:00:00Z"},
        ]

        undo_deployment(self.admin, self.checklist.pk)

        deploy.assert_called_once_with(
            self.admin, self.checklist.pk, force=False, source_version="v1"
        )

    @patch("apps.integrations.collection.provider")
    def test_undo_failed_draft_preserves_untracked_live_version(self, provider):
        self.deployment.status = "failed"
        self.deployment.error = "Structure changed"
        self.deployment.started_at = timezone.now()
        self.deployment.save(update_fields=["status", "error", "started_at"])
        provider.return_value.form_versions.return_value = [
            {"version": "external-v2", "published_at": "2026-12-21T10:00:00Z"},
            {"version": "external-v1", "published_at": "2026-12-20T10:00:00Z"},
        ]
        provider.return_value.form_version_xlsform.return_value = workbook()
        provider.return_value.form_url.return_value = "https://collect.test/form"

        response = self.client.post(f"/api/v1/checklists/{self.checklist.pk}/undo-deployment/", {}, format="json", secure=True)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["collection"]["status"], "deployed")

        provider.return_value.discard_draft.assert_called_once()
        provider.return_value.form_version_xlsform.assert_called_once_with(self.deployment, "external-v2")
        provider.return_value.deploy.assert_not_called()
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "deployed")
        self.assertEqual(self.deployment.error, "")

    @patch("apps.integrations.collection.sync_entities", return_value={"failed": 0})
    @patch("apps.integrations.collection.ensure_dataset", return_value="establishments")
    @patch("apps.integrations.collection.provider")
    def test_force_undo_retries_the_same_published_version(self, provider, ensure, sync_entities):
        self.deployment.project_id = "9"
        self.deployment.save(update_fields=["project_id"])
        provider.return_value.form_versions.return_value = [
            {"version": "v2", "published_at": "2026-12-22T10:00:00Z"},
            {"version": "v1", "published_at": "2026-12-21T10:00:00Z"},
        ]
        provider.return_value.form_version_xlsform.return_value = workbook()
        error = CollectionError("Structure changed")
        error.structure_conflict = True
        provider.return_value.deploy.side_effect = [error, None]
        with self.assertRaises(StructureConflict):
            undo_deployment(self.admin, self.checklist.pk)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "deployed")
        undo_deployment(self.admin, self.checklist.pk, force=True)
        self.assertEqual(provider.return_value.form_version_xlsform.call_count, 2)
        self.assertEqual(provider.return_value.form_version_xlsform.call_args.args[1], "v1")
        self.assertEqual(provider.return_value.deploy.call_args.args[0].project_id, "9")
        self.assertTrue(provider.return_value.deploy.call_args.kwargs["force"])

    @patch("apps.integrations.collection.provider")
    def test_undo_of_first_failed_deployment_removes_unpublished_form(self, provider):
        self.deployment.status = "failed"
        self.deployment.error = "Invalid form"
        self.deployment.save(update_fields=["status", "error"])
        self.grant.active = False
        self.grant.save(update_fields=["active"])
        provider.return_value.form_versions.return_value = []

        undo_deployment(self.admin, self.checklist.pk)

        provider.return_value.delete_form.assert_called_once_with(self.deployment)
        self.deployment.refresh_from_db()
        self.assertEqual(self.deployment.status, "not_deployed")
        self.assertEqual(self.deployment.error, "")

    @patch("apps.integrations.odk.request")
    @patch("apps.integrations.collection.provider")
    def test_sync_stores_submissions_with_form_version_idempotently(
        self, provider, request
    ):
        request.return_value.json.return_value = []
        binding = EntityBinding.objects.create(
            establishment=self.establishment,
            project_id=self.deployment.project_id,
            entity_uuid=uuid.uuid4(),
        )
        row = {
            "__id": "uuid:one",
            "establishment_id": str(binding.entity_uuid),
            "result_pct": 80,
            "__system": {
                "submissionDate": "2026-11-15T10:00:00Z",
                "submitterId": 123,
                "formVersion": "20261115120000",
            },
            "section": {"answer": "yes"},
        }
        provider.return_value.submissions.return_value = [OdkProvider.normalize(row)]
        counts = sync(self.admin)
        self.assertEqual(counts["created"], 1)
        submission = CollectionSubmission.objects.get()
        self.assertEqual(submission.establishment, self.establishment)
        self.assertEqual(submission.establishment_snapshot["name"], "Pharmacy")
        self.assertEqual(submission.form_version, "20261115120000")
        self.assertEqual(submission.data["section"]["answer"], "yes")
        sync(self.admin)
        self.assertEqual(CollectionSubmission.objects.count(), 1)
        self.assertEqual(sync(self.admin)["updated"], 1)

    @patch("apps.integrations.odk.request")
    @patch("apps.integrations.collection.provider")
    def test_submission_without_establishment_is_accepted(self, provider, request):
        request.return_value.json.return_value = []
        row = {
            "__id": "uuid:no-establishment",
            "__system": {
                "submissionDate": "2026-11-15T10:00:00Z",
                "formVersion": "1",
            },
            "question": "answer",
        }
        provider.return_value.submissions.return_value = [OdkProvider.normalize(row)]
        counts = sync(self.admin)
        self.assertEqual(counts["created"], 1)
        submission = CollectionSubmission.objects.get()
        self.assertIsNone(submission.establishment)

    @patch("apps.integrations.odk.request")
    @patch("apps.integrations.collection.provider")
    def test_invalid_establishment_is_skipped_without_inventing_records(
        self, provider, request
    ):
        request.return_value.json.return_value = []
        provider.return_value.submissions.return_value = [
            OdkProvider.normalize(item)
            for item in [
                {"__id": "bad", "establishment_id": "not-a-uuid"},
                {
                    "__id": "unknown",
                    "establishment_id": str(uuid.uuid4()),
                    "__system": {"submissionDate": "2026-11-15T10:00:00Z"},
                },
            ]
        ]
        counts = sync(self.admin)
        self.assertEqual(counts["skipped"], 2)
        self.assertEqual(CollectionSubmission.objects.count(), 2)
        self.assertEqual(CollectionSubmission.objects.exclude(unresolved_entity_id="").count(), 2)

    @patch("apps.integrations.collection.provider")
    def test_scope_change_updates_the_existing_credential_and_web_link(self, provider):
        from apps.core.models import Province
        province = Province.objects.filter(country__code="AF").first()
        self.assertIsNotNone(province)
        link = WebFormLink.objects.create(
            user=self.collector, deployment=self.deployment, remote_id="77",
            display_name="Collector", token="web-token", enketo_id="web-123",
        )
        url = f"/api/v1/employees/{self.collector.pk}/"
        payload = {"restrict_province_access": True, "province_ids": [province.pk],
                   "restrict_establishment_type_access": True, "establishment_type_ids": ["pharmacy"]}

        response = self.client.patch(url, payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        expected = [f"{province.pk}:pharmacy"]
        provider.return_value.assign_scope_keys.assert_called_once_with(self.deployment, "123", expected)
        provider.return_value.assign_public_link_scope_keys.assert_called_once_with(self.deployment, "77", expected)
        self.grant.refresh_from_db()
        link.refresh_from_db()
        self.assertTrue(self.grant.active)
        self.assertEqual(link.token, "web-token")
        self.assertTrue(link.active)
        provider.return_value.delete_collector.assert_not_called()
        self.assertTrue(response.data["has_collection_access"])

        response = self.client.patch(url, {"province_ids": [], "revoke_collection_access": True}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        provider.return_value.assign_scope_keys.assert_called_with(self.deployment, "123", [])
        provider.return_value.delete_collector.assert_not_called()
        self.collector.refresh_from_db()
        self.assertTrue(self.collector.restrict_province_access)
        self.assertTrue(response.data["has_collection_access"])

    @patch("apps.integrations.collection.provider")
    def test_scope_change_failure_restores_remote_and_local_scope(self, provider):
        provider.return_value.assign_scope_keys.side_effect = [CollectionError("offline"), None]
        response = self.client.patch(f"/api/v1/employees/{self.collector.pk}/", {
            "restrict_province_access": True, "province_ids": [],
        }, format="json")
        self.assertEqual(response.status_code, 400)
        self.collector.refresh_from_db()
        self.assertFalse(self.collector.restrict_province_access)
        self.assertEqual(provider.return_value.assign_scope_keys.call_count, 2)
        provider.return_value.assign_scope_keys.assert_called_with(self.deployment, "123", None)
        provider.return_value.delete_collector.assert_not_called()

    @patch("apps.integrations.collection.provider")
    def test_revoke_before_deactivation_and_token_not_persisted(self, provider):
        with self.assertRaises(ValidationError):
            update_employee(self.admin, self.collector.pk, {"is_active": False})
        provider.return_value.unassign_collector.side_effect = CollectionError("offline")
        with self.assertRaises(CollectionError):
            revoke(self.admin, self.grant)
        self.grant.refresh_from_db()
        self.assertTrue(self.grant.active)
        provider.return_value.unassign_collector.side_effect = None
        revoke(self.admin, self.grant)
        credential = CollectorCredential.objects.get(user=self.collector, active=True)
        listing = self.client.get(f"/api/v1/employees/{self.collector.pk}/collection-access/")
        self.assertEqual(listing.data[0]["credential_id"], credential.pk)
        self.assertEqual(listing.data[0]["checklists"], [])
        result = provision(self.admin, self.collector, [self.checklist.pk])
        self.assertEqual(result["credentials"], [])
        self.assertEqual(len(result["added"]), 1)
        self.assertNotIn("token", [field.name for field in CollectorGrant._meta.fields])
        self.assertNotIn("token", [field.name for field in CollectorCredential._meta.fields])
        provider.return_value.create_collector.assert_not_called()
        provider.return_value.assign_collector.assert_called_once()
        with self.assertRaises(ValidationError):
            update_employee(self.admin, self.collector.pk, {"is_active": False})
        response = self.client.delete(f"/api/v1/employees/{self.collector.pk}/collection-access/", {"credential_id": credential.pk}, format="json")
        self.assertEqual(response.status_code, 204)
        provider.return_value.delete_collector.assert_called_once_with("1", "123")
        self.assertFalse(CollectorGrant.objects.filter(user=self.collector, active=True).exists())
        update_employee(self.admin, self.collector.pk, {"is_active": False})
        self.collector.refresh_from_db()
        self.assertFalse(self.collector.is_active)

    @patch("apps.integrations.collection.provider")
    def test_scope_failure_revokes_new_credential_before_form_assignment(self, provider):
        self.grant.active = False
        self.grant.save(update_fields=["active"])
        self.collector.restrict_province_access = True
        self.collector.save(update_fields=["restrict_province_access"])
        provider.return_value.create_collector.return_value = {"id": "124", "token": "secret"}
        provider.return_value.assign_scope.side_effect = CollectionError("scope unavailable")
        with self.assertRaises(CollectionError):
            provision(self.admin, self.collector, [self.checklist.pk])
        provider.return_value.assign_collector.assert_not_called()
        provider.return_value.delete_collector.assert_called_once_with("1", "124")
        self.assertFalse(CollectorGrant.objects.filter(user=self.collector, active=True).exists())

    @patch("apps.integrations.collection.provider")
    def test_reissue_credential_rotates_collector_and_returns_qr(self, provider):
        credential = CollectorCredential.objects.create(
            user=self.collector, provider="odk", project_id="1", remote_id="123"
        )
        provider.return_value.create_collector.return_value = {
            "id": "124",
            "token": "fresh-token",
        }
        provider.return_value.collector_configuration.return_value = {
            "server_url": "https://collect.test/v1/key/fresh-token/projects/1",
            "qr": "data:image/png;base64,qr",
            "message": "Scan this QR.",
        }

        result = reissue_credential(
            self.admin, credential, autosend="wifi_only", platform="ios"
        )

        provider.return_value.assign_scope.assert_called_once_with(
            self.deployment, "124", self.collector
        )
        provider.return_value.assign_collector.assert_called_once_with(
            self.deployment, "124"
        )
        provider.return_value.delete_collector.assert_called_once_with("1", "123")
        provider.return_value.collector_configuration.assert_called_once_with(
            "1", "fresh-token", autosend="wifi_only", platform="ios"
        )
        self.assertEqual(result["project_id"], 1)
        self.assertEqual(result["remote_id"], "124")
        self.assertEqual(result["qr"], "data:image/png;base64,qr")
        self.assertEqual(len(result["checklists"]), 1)
        credential.refresh_from_db()
        self.grant.refresh_from_db()
        self.assertEqual(credential.remote_id, "124")
        self.assertEqual(self.grant.remote_id, "124")

    @patch("apps.integrations.collection.provider")
    def test_failed_reissue_keeps_existing_credential(self, provider):
        credential = CollectorCredential.objects.create(
            user=self.collector, provider="odk", project_id="1", remote_id="123"
        )
        provider.return_value.create_collector.return_value = {
            "id": "124",
            "token": "fresh-token",
        }
        provider.return_value.assign_collector.side_effect = CollectionError("offline")

        with self.assertRaises(CollectionError):
            reissue_credential(self.admin, credential)

        provider.return_value.delete_collector.assert_called_once_with("1", "124")
        credential.refresh_from_db()
        self.grant.refresh_from_db()
        self.assertEqual(credential.remote_id, "123")
        self.assertEqual(self.grant.remote_id, "123")
        self.assertTrue(credential.active)
        self.assertTrue(self.grant.active)

    @patch("apps.integrations.collection.provider")
    def test_reissue_qr_api_returns_new_credential(self, provider):
        credential = CollectorCredential.objects.create(
            user=self.collector, provider="odk", project_id="1", remote_id="123"
        )
        provider.return_value.create_collector.return_value = {
            "id": "124",
            "token": "fresh-token",
        }
        provider.return_value.collector_configuration.return_value = {
            "server_url": "https://collect.test/v1/key/fresh-token/projects/1",
            "qr": "data:image/png;base64,qr",
        }
        url = (
            f"/api/v1/employees/{self.collector.pk}/collection-access/"
            f"{credential.pk}/qr/"
        )

        response = self.client.post(
            url, {"platform": "ios", "autosend": "wifi_only"}, format="json"
        )

        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(response.data["remote_id"], "124")
        self.assertEqual(response.data["qr"], "data:image/png;base64,qr")

        invalid = self.client.post(url, {"platform": "desktop"}, format="json")
        self.assertEqual(invalid.status_code, 400)
        self.assertIn("platform", invalid.data)

    @patch("apps.integrations.collection.provider")
    def test_one_credential_can_cover_multiple_checklists_in_a_project(self, provider):
        other = Checklist.objects.create(
            code="test-2",
            name="Second checklist",
            xlsform=SimpleUploadedFile("test2.xlsx", workbook()),
        )
        self.addCleanup(other.xlsform.delete, save=False)
        FormDeployment.objects.create(
            checklist=other,
            provider="odk",
            project_id="1",
            form_id="mandi_2",
            status="deployed",
        )
        worker = get_user_model().objects.create_user(
            username="multi-collector", display_name="Multi Collector"
        )
        provider.return_value.create_collector.return_value = {
            "id": "200",
            "token": "shared-token",
        }
        provider.return_value.collector_configuration.return_value = {
            "server_url": "https://collect.test/v1/key/shared-token/projects/1"
        }

        result = provision(self.admin, worker, [self.checklist.pk, other.pk])

        self.assertEqual(provider.return_value.create_collector.call_count, 1)
        self.assertEqual(provider.return_value.assign_collector.call_count, 2)
        self.assertEqual(len(result["credentials"]), 1)
        self.assertEqual(len(result["credentials"][0]["checklists"]), 2)
        grants = list(CollectorGrant.objects.filter(user=worker, active=True))
        self.assertEqual(len(grants), 2)
        self.assertEqual({grant.remote_id for grant in grants}, {"200"})

        revoke(self.admin, grants[0])
        provider.return_value.unassign_collector.assert_called_once()
        provider.return_value.delete_collector.assert_not_called()
        self.assertEqual(
            CollectorGrant.objects.filter(user=worker, active=True).count(), 1
        )

        revoke(self.admin, grants[1])
        provider.return_value.delete_collector.assert_not_called()
        self.assertEqual(
            CollectorGrant.objects.filter(user=worker, active=True).count(), 0
        )
        self.assertEqual(CollectorCredential.objects.filter(user=worker, active=True).count(), 1)
        result = provision(self.admin, worker, [self.checklist.pk, other.pk])
        self.assertEqual(result["credentials"], [])
        self.assertEqual(len(result["added"]), 2)
        self.assertEqual(provider.return_value.create_collector.call_count, 1)

    @patch("apps.integrations.collection.provider")
    def test_checklist_scope_change_removes_only_excluded_assignments(self, provider):
        other = Checklist.objects.create(code="more", name="More", xlsform=SimpleUploadedFile("more.xlsx", workbook()))
        self.addCleanup(other.xlsform.delete, save=False)
        deployment = FormDeployment.objects.create(checklist=other, provider="odk", project_id="1", form_id="other", status="deployed")
        other_grant = CollectorGrant.objects.create(user=self.collector, deployment=deployment, remote_id="123")
        update_employee(self.admin, self.collector.pk, {"restrict_checklist_access": True, "checklist_ids": [other.pk]})
        self.grant.refresh_from_db()
        other_grant.refresh_from_db()
        self.assertFalse(self.grant.active)
        self.assertTrue(other_grant.active)
        provider.return_value.unassign_collector.assert_called_once_with(self.deployment, "123")
        provider.return_value.delete_collector.assert_not_called()
        update_employee(self.admin, self.collector.pk, {"checklist_ids": [self.checklist.pk, other.pk]})
        result = provision(self.admin, self.collector, [self.checklist.pk])
        self.assertEqual(result["credentials"], [])
        self.assertEqual(len(result["added"]), 1)
        provider.return_value.create_collector.assert_not_called()

    @patch("apps.integrations.collection.provider")
    def test_failed_multi_project_provision_keeps_existing_credential(self, provider):
        first = Checklist.objects.create(code="extra-one", name="Extra one", xlsform=SimpleUploadedFile("one.xlsx", workbook()))
        second = Checklist.objects.create(code="extra-two", name="Extra two", xlsform=SimpleUploadedFile("two.xlsx", workbook()))
        self.addCleanup(first.xlsform.delete, save=False)
        self.addCleanup(second.xlsform.delete, save=False)
        one = FormDeployment.objects.create(checklist=first, provider="odk", project_id="1", form_id="extra-one", status="deployed")
        FormDeployment.objects.create(checklist=second, provider="odk", project_id="2", form_id="extra-two", status="deployed")
        provider.return_value.create_collector.return_value = {"id": "300", "token": "secret"}
        provider.return_value.assign_scope.side_effect = [None, CollectionError("Project inaccessible")]
        with self.assertRaises(CollectionError):
            provision(self.admin, self.collector, [first.pk, second.pk])
        provider.return_value.unassign_collector.assert_called_once_with(one, "123")
        provider.return_value.delete_collector.assert_called_once_with("2", "300")
        self.assertEqual(list(CollectorGrant.objects.filter(user=self.collector, active=True).values_list("pk", flat=True)), [self.grant.pk])

    def test_migration_preserves_active_remote_credentials(self):
        from django.apps import apps
        from django.db import connection
        from importlib import import_module
        from types import SimpleNamespace

        migration = import_module("apps.integrations.migrations.0015_collectorcredential")
        migration.copy_active_credentials(apps, SimpleNamespace(connection=connection))
        migration.copy_active_credentials(apps, SimpleNamespace(connection=connection))
        credential = CollectorCredential.objects.get(user=self.collector, active=True)
        self.assertEqual((credential.project_id, credential.remote_id), ("1", "123"))

    @patch("apps.integrations.collection.provider")
    def test_checklists_in_different_projects_get_separate_credentials(self, provider):
        other = Checklist.objects.create(
            code="test-3",
            name="Other project checklist",
            xlsform=SimpleUploadedFile("test3.xlsx", workbook()),
        )
        self.addCleanup(other.xlsform.delete, save=False)
        FormDeployment.objects.create(
            checklist=other,
            provider="odk",
            project_id="2",
            form_id="mandi_3",
            status="deployed",
        )
        worker = get_user_model().objects.create_user(
            username="cross-project", display_name="Cross Project"
        )
        provider.return_value.create_collector.side_effect = [
            {"id": "301", "token": "token-1"},
            {"id": "302", "token": "token-2"},
        ]
        provider.return_value.collector_configuration.side_effect = (
            lambda project_id, token, *, autosend, platform: {
                "server_url": f"https://collect.test/v1/key/{token}/projects/{project_id}"
            }
        )

        result = provision(self.admin, worker, [self.checklist.pk, other.pk])

        self.assertEqual(provider.return_value.create_collector.call_count, 2)
        self.assertEqual(provider.return_value.assign_collector.call_count, 2)
        self.assertEqual(
            {credential["project_id"] for credential in result["credentials"]},
            {1, 2},
        )
        self.assertEqual(
            set(
                CollectorGrant.objects.filter(user=worker, active=True).values_list(
                    "remote_id", flat=True
                )
            ),
            {"301", "302"},
        )

    @patch("apps.integrations.collection.provider")
    def test_collection_access_api_accepts_multiple_checklists(self, provider):
        other = Checklist.objects.create(
            code="api-second",
            name="API second checklist",
            xlsform=SimpleUploadedFile("api-second.xlsx", workbook()),
        )
        self.addCleanup(other.xlsform.delete, save=False)
        FormDeployment.objects.create(
            checklist=other,
            provider="odk",
            project_id="1",
            form_id="mandi_api_second",
            status="deployed",
        )
        worker = get_user_model().objects.create_user(
            username="api-collector", display_name="API collector"
        )
        provider.return_value.create_collector.return_value = {
            "id": "700",
            "token": "api-token",
        }
        provider.return_value.collector_configuration.return_value = {
            "server_url": "https://collect.test/v1/key/api-token/projects/1"
        }
        for field, value in [("autosend", "always"), ("platform", "desktop")]:
            with self.subTest(field=field):
                invalid = self.client.post(
                    f"/api/v1/employees/{worker.pk}/collection-access/",
                    {"checklist_ids": [self.checklist.pk], field: value},
                    format="json",
                )
                self.assertEqual(invalid.status_code, 400)
                self.assertIn(field, invalid.data)
        provider.assert_not_called()

        response = self.client.post(
            f"/api/v1/employees/{worker.pk}/collection-access/",
            {
                "checklist_ids": [self.checklist.pk, other.pk],
                "autosend": "wifi_only",
                "platform": "ios",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        provider.return_value.collector_configuration.assert_called_once_with(
            "1", "api-token", autosend="wifi_only", platform="ios"
        )
        self.assertEqual(len(response.data["credentials"]), 1)
        self.assertEqual(len(response.data["credentials"][0]["checklists"]), 2)
        listing = self.client.get(
            f"/api/v1/employees/{worker.pk}/collection-access/"
        )
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(len(listing.data), 1)
        self.assertEqual(listing.data[0]["project_id"], 1)
        self.assertEqual(len(listing.data[0]["checklists"]), 2)

    def test_checklist_scope_protects_submissions_and_downloads(self):
        self.collector.restrict_checklist_access = True
        self.collector.save()
        from django.contrib.auth.models import Permission

        self.collector.user_permissions.set(
            Permission.objects.filter(codename__startswith="view_")
        )
        self.client.force_authenticate(self.collector)
        CollectionSubmission.objects.create(
            deployment=self.deployment,
            establishment=self.establishment,
            submission_id="s1",
        )
        response = self.client.get(
            f"/api/v1/checklists/{self.checklist.pk}/collection-submissions/"
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(
            self.client.get(
                f"/api/v1/checklists/{self.checklist.pk}/download/"
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.get("/api/v1/collection-submissions/1/").status_code, 404
        )

    def test_password_reset_revokes_login_token_and_cannot_escalate_to_superuser(self):
        from rest_framework.authtoken.models import Token

        Token.objects.create(user=self.collector)
        update_employee(
            self.admin, self.collector.pk, {"password": "NewPassword-2026!"}
        )
        self.assertFalse(Token.objects.filter(user=self.collector).exists())
        self.assertEqual(
            self.client.patch(
                f"/api/v1/employees/{self.collector.pk}/",
                {"is_superuser": True},
                format="json",
            ).status_code,
            200,
        )
        self.collector.refresh_from_db()
        self.assertFalse(self.collector.is_superuser)


@override_settings(
    COLLECTION_PROVIDER="odk",
    ODK_PROJECT_ID="1",
    ODK_PUBLIC_URL="https://inspection.test/",
)
class WebFormLinkTests(TestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_superuser(
            username="web-admin", password="TestPassword-2026!"
        )
        self.collector = get_user_model().objects.create_user(
            username="web-collector", display_name="Web Collector"
        )
        self.checklist = Checklist.objects.create(
            code="webcheck",
            name="Web checklist",
            xlsform=SimpleUploadedFile("web.xlsx", workbook()),
        )
        self.deployment = FormDeployment.objects.create(
            checklist=self.checklist,
            provider="odk",
            project_id="1",
            form_id="mandi_web",
            status="deployed",
        )
        self.grant = CollectorGrant.objects.create(
            user=self.collector, deployment=self.deployment, remote_id="123"
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.url = f"/api/v1/employees/{self.collector.pk}/web-form-links/"

    def tearDown(self):
        self.checklist.xlsform.delete(save=False)

    @patch("apps.integrations.web_forms.provider")
    def test_web_form_link_is_created_reused_and_returned_with_qr(self, provider):
        adapter = provider.return_value
        adapter.web_form_info.return_value = {"enketoId": "enketo123"}
        adapter.create_public_link.return_value = {"id": "55", "token": "tok$en"}
        adapter.get_public_link.return_value = {
            "id": "55",
            "token": "tok$en",
            "properties": {},
        }

        empty = self.client.get(self.url)
        self.assertEqual(empty.status_code, 200)
        self.assertEqual(
            empty.data,
            [
                {
                    "checklist_id": self.checklist.pk,
                    "checklist_name": "Web checklist",
                    "project_id": 1,
                    "link_id": None,
                    "url": None,
                    "qr": None,
                }
            ],
        )

        response = self.client.post(
            self.url, {"checklist_ids": [self.checklist.pk]}, format="json"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "no-store")
        entry = response.data[0]
        self.assertEqual(entry["checklist_id"], self.checklist.pk)
        self.assertEqual(entry["link_id"], "55")
        self.assertEqual(entry["project_id"], 1)
        self.assertEqual(
            entry["url"], "https://inspection.test/f/enketo123/offline?st=tok$en"
        )
        self.assertTrue(entry["qr"].startswith("data:image/png;base64,"))
        adapter.create_public_link.assert_called_once_with(
            self.deployment, "Web Collector", {}
        )
        link = WebFormLink.objects.get()
        self.assertEqual(link.remote_id, "55")
        self.assertEqual(link.token, "tok$en")
        self.assertEqual(link.enketo_id, "enketo123")
        self.assertTrue(link.active)

        again = self.client.post(
            self.url, {"checklist_id": self.checklist.pk}, format="json"
        )
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.data[0]["url"], entry["url"])
        self.assertEqual(adapter.create_public_link.call_count, 1)
        adapter.get_public_link.assert_called_once_with(self.deployment, "55")
        self.assertEqual(WebFormLink.objects.filter(active=True).count(), 1)

        listed = self.client.get(self.url)
        self.assertEqual(listed.data[0]["url"], entry["url"])
        self.assertEqual(WebFormLink.objects.count(), 1)

    @patch("apps.integrations.web_forms.provider")
    def test_web_form_link_respects_entity_scope(self, provider):
        self.deployment.entity_list = "establishments"
        self.deployment.save(update_fields=["entity_list"])
        adapter = provider.return_value
        adapter.web_form_info.return_value = {"enketoId": "enketo123"}
        adapter.create_public_link.return_value = {"id": "77", "token": "token"}
        adapter.get_public_link.return_value = {
            "id": "77",
            "token": "token",
            "properties": {"mandi_access_slot_1": "22:pharmacy"},
        }
        with patch(
            "apps.integrations.odk_access_scope.public_link_scope_properties",
            return_value={"mandi_access_slot_1": "22:pharmacy"},
        ) as scope:
            response = self.client.post(
                self.url, {"checklist_ids": [self.checklist.pk]}, format="json"
            )
        self.assertEqual(response.status_code, 200)
        scope.assert_called_once_with("1", "establishments", self.collector)
        adapter.create_public_link.assert_called_once_with(
            self.deployment,
            "Web Collector",
            {"mandi_access_slot_1": "22:pharmacy"},
        )
        adapter.get_public_link.assert_called_once_with(self.deployment, "77")

    @patch("apps.integrations.web_forms.provider")
    def test_web_form_link_scope_mismatch_removes_central_link(self, provider):
        self.deployment.entity_list = "establishments"
        self.deployment.save(update_fields=["entity_list"])
        adapter = provider.return_value
        adapter.web_form_info.return_value = {"enketoId": "enketo123"}
        adapter.create_public_link.return_value = {"id": "77", "token": "token"}
        adapter.get_public_link.return_value = {
            "id": "77",
            "token": "token",
            "properties": {},
        }
        with patch(
            "apps.integrations.odk_access_scope.public_link_scope_properties",
            return_value={"mandi_access_slot_1": "22:pharmacy"},
        ):
            response = self.client.post(
                self.url, {"checklist_ids": [self.checklist.pk]}, format="json"
            )
        self.assertEqual(response.status_code, 400)
        adapter.delete_public_link.assert_called_once_with(self.deployment, "77")
        self.assertFalse(WebFormLink.objects.exists())

    @patch("apps.integrations.web_forms.provider")
    def test_web_form_link_recreates_central_link_when_it_was_deleted(self, provider):
        WebFormLink.objects.create(
            user=self.collector,
            deployment=self.deployment,
            remote_id="55",
            display_name="Web Collector",
            token="old",
            enketo_id="enketo123",
        )
        adapter = provider.return_value
        adapter.web_form_info.return_value = {"enketoId": "enketo123"}
        adapter.get_public_link.return_value = None
        adapter.create_public_link.return_value = {"id": "56", "token": "new-token"}

        response = self.client.post(
            self.url, {"checklist_ids": [self.checklist.pk]}, format="json"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data[0]["link_id"], "56")
        self.assertEqual(
            response.data[0]["url"],
            "https://inspection.test/f/enketo123/offline?st=new-token",
        )
        self.assertFalse(WebFormLink.objects.get(remote_id="55").active)
        self.assertTrue(WebFormLink.objects.get(remote_id="56").active)

    @patch("apps.integrations.web_forms.provider")
    def test_web_form_link_scope_change_recreates_central_link(self, provider):
        self.deployment.entity_list = "establishments"
        self.deployment.save(update_fields=["entity_list"])
        old = WebFormLink.objects.create(
            user=self.collector,
            deployment=self.deployment,
            remote_id="55",
            display_name="Web Collector",
            token="old",
            enketo_id="enketo123",
        )
        adapter = provider.return_value
        adapter.web_form_info.return_value = {"enketoId": "enketo123"}
        adapter.get_public_link.side_effect = [
            {
                "id": "55",
                "token": "old",
                "properties": {"mandi_access_slot_1": "wrong"},
            },
            {
                "id": "56",
                "token": "new",
                "properties": {"mandi_access_slot_1": "22:pharmacy"},
            },
        ]
        adapter.create_public_link.return_value = {"id": "56", "token": "new"}
        with patch(
            "apps.integrations.odk_access_scope.public_link_scope_properties",
            return_value={"mandi_access_slot_1": "22:pharmacy"},
        ):
            response = self.client.post(
                self.url, {"checklist_ids": [self.checklist.pk]}, format="json"
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data[0]["link_id"], "56")
        adapter.delete_public_link.assert_called_once_with(self.deployment, "55")
        old.refresh_from_db()
        self.assertFalse(old.active)
        self.assertTrue(WebFormLink.objects.get(remote_id="56").active)

    @patch("apps.integrations.web_forms.provider")
    def test_web_form_link_requires_enketo_id_and_active_grant(self, provider):
        adapter = provider.return_value
        adapter.web_form_info.return_value = {"enketoId": None}
        response = self.client.post(
            self.url, {"checklist_ids": [self.checklist.pk]}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("preparing this checklist", str(response.data))
        adapter.create_public_link.assert_not_called()
        self.assertFalse(WebFormLink.objects.exists())

        other = Checklist.objects.create(
            code="webcheck2",
            name="Ungranted checklist",
            xlsform=SimpleUploadedFile("web2.xlsx", workbook()),
        )
        self.addCleanup(other.xlsform.delete, save=False)
        FormDeployment.objects.create(
            checklist=other,
            provider="odk",
            project_id="1",
            form_id="mandi_web2",
            status="deployed",
        )
        response = self.client.post(
            self.url, {"checklist_ids": [other.pk]}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("Grant ODK access", str(response.data))

    @patch("apps.integrations.collection.provider")
    def test_revoke_deletes_web_form_link_and_keeps_collector(self, provider):
        link = WebFormLink.objects.create(
            user=self.collector,
            deployment=self.deployment,
            remote_id="55",
            display_name="Web Collector",
            token="tok",
            enketo_id="enketo123",
        )
        revoke(self.admin, self.grant)
        provider.return_value.delete_public_link.assert_called_once_with(
            self.deployment, "55"
        )
        provider.return_value.unassign_collector.assert_called_once_with(self.deployment, "123")
        provider.return_value.delete_collector.assert_not_called()
        link.refresh_from_db()
        self.grant.refresh_from_db()
        self.assertFalse(link.active)
        self.assertFalse(self.grant.active)

    @patch("apps.integrations.collection.provider")
    def test_failed_web_form_link_cleanup_keeps_grant_active(self, provider):
        link = WebFormLink.objects.create(
            user=self.collector,
            deployment=self.deployment,
            remote_id="55",
            display_name="Web Collector",
            token="tok",
            enketo_id="enketo123",
        )
        provider.return_value.delete_public_link.side_effect = CollectionError("offline")
        with self.assertRaises(CollectionError):
            revoke(self.admin, self.grant)
        provider.return_value.delete_collector.assert_not_called()
        self.grant.refresh_from_db()
        link.refresh_from_db()
        self.assertTrue(self.grant.active)
        self.assertTrue(link.active)


@override_settings(
    COLLECTION_PROVIDER="odk",
    ODK_PROJECT_ID="1",
    ODK_PUBLIC_URL="https://inspection.test/",
)
class WebFormPortalTests(TestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_superuser(
            username="portal-admin", password="TestPassword-2026!"
        )
        self.collector = get_user_model().objects.create_user(
            username="portal-collector", display_name="Portal Collector"
        )
        self.checklist = Checklist.objects.create(
            code="portalcheck",
            name="Second checklist",
            xlsform=SimpleUploadedFile("portal.xlsx", workbook()),
        )
        self.checklist2 = Checklist.objects.create(
            code="portalcheck2",
            name="First checklist",
            xlsform=SimpleUploadedFile("portal2.xlsx", workbook()),
        )
        self.addCleanup(self.checklist.xlsform.delete, save=False)
        self.addCleanup(self.checklist2.xlsform.delete, save=False)
        self.deployment = FormDeployment.objects.create(
            checklist=self.checklist,
            provider="odk",
            project_id="1",
            form_id="portal_one",
            status="deployed",
        )
        self.deployment2 = FormDeployment.objects.create(
            checklist=self.checklist2,
            provider="odk",
            project_id="1",
            form_id="portal_two",
            status="deployed",
        )
        self.grant = CollectorGrant.objects.create(
            user=self.collector, deployment=self.deployment, remote_id="201"
        )
        self.grant2 = CollectorGrant.objects.create(
            user=self.collector, deployment=self.deployment2, remote_id="202"
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.admin_url = f"/api/v1/employees/{self.collector.pk}/web-form-portal/"

    @patch("apps.integrations.web_forms.provider")
    def test_portal_creates_one_link_and_lists_all_assigned_forms(self, provider):
        adapter = provider.return_value
        adapter.web_form_info.side_effect = lambda deployment: {
            "enketoId": "enketo_" + deployment.form_id
        }
        adapter.create_public_link.side_effect = [
            {"id": "55", "token": "tok1"},
            {"id": "56", "token": "tok2"},
        ]
        adapter.get_public_link.side_effect = lambda deployment, remote_id: {
            "id": remote_id,
            "token": "tok1" if remote_id == "55" else "tok2",
            "properties": {},
        }

        response = self.client.get(self.admin_url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(response.data["checklist_count"], 2)
        self.assertTrue(response.data["url"].startswith("https://inspection.test/f/collect/"))
        self.assertTrue(response.data["qr"].startswith("data:image/png;base64,"))
        portal = WebFormPortal.objects.get()
        self.assertEqual(portal.user, self.collector)
        self.assertIn(portal.token, response.data["url"])
        self.assertEqual(adapter.create_public_link.call_count, 0)
        self.assertFalse(WebFormLink.objects.exists())

        public_client = APIClient()
        listing = public_client.get(f"/api/v1/web-form-portal/{portal.token}/")
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(listing["Cache-Control"], "no-store")
        self.assertEqual(listing.data["employee"], "Portal Collector")
        forms = listing.data["forms"]
        self.assertEqual(
            [form["checklist_name"] for form in forms],
            ["First checklist", "Second checklist"],
        )
        for form in forms:
            self.assertTrue(
                form["url"].startswith("https://inspection.test/f/enketo_portal_")
            )
            self.assertIn("/offline?st=tok", form["url"])
            self.assertIsNone(form["error"])
            self.assertTrue(form["enketo_id"])
            self.assertTrue(form["token"])
            self.assertEqual(form["project_id"], 1)
        self.assertEqual(adapter.create_public_link.call_count, 2)
        self.assertEqual(WebFormLink.objects.filter(active=True).count(), 2)

        again = self.client.get(self.admin_url)
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.data["url"], response.data["url"])
        self.assertEqual(WebFormPortal.objects.count(), 1)
        self.assertEqual(adapter.create_public_link.call_count, 2)
        repeat = public_client.get(f"/api/v1/web-form-portal/{portal.token}/")
        self.assertEqual(repeat.status_code, 200)
        self.assertEqual(adapter.create_public_link.call_count, 2)

    @patch("apps.integrations.web_forms.provider")
    def test_portal_reports_one_form_error_and_keeps_other_forms(self, provider):
        adapter = provider.return_value

        def form_info(deployment):
            if deployment.form_id == "portal_one":
                return {"enketoId": None}
            return {"enketoId": "enketo_portal_two"}

        adapter.web_form_info.side_effect = form_info
        adapter.create_public_link.return_value = {"id": "56", "token": "tok2"}
        adapter.get_public_link.return_value = {
            "id": "56",
            "token": "tok2",
            "properties": {},
        }

        response = self.client.get(self.admin_url)
        self.assertEqual(response.status_code, 200)
        portal = WebFormPortal.objects.get()
        listing = APIClient().get(f"/api/v1/web-form-portal/{portal.token}/")
        self.assertEqual(listing.status_code, 200)
        forms = {form["checklist_name"]: form for form in listing.data["forms"]}
        failed = forms["Second checklist"]
        working = forms["First checklist"]
        self.assertIsNone(failed["url"])
        self.assertIn("preparing this checklist", failed["error"])
        self.assertIsNotNone(working["url"])
        self.assertIsNone(working["error"])

    def test_portal_admin_endpoint_requires_grants_and_permission(self):
        empty_user = get_user_model().objects.create_user(username="portal-empty")
        response = self.client.get(
            f"/api/v1/employees/{empty_user.pk}/web-form-portal/"
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data["url"])
        self.assertIsNone(response.data["qr"])
        self.assertEqual(response.data["checklist_count"], 0)
        self.assertFalse(WebFormPortal.objects.exists())

        other_client = APIClient()
        other_client.force_authenticate(self.collector)
        self.assertEqual(other_client.get(self.admin_url).status_code, 403)

    def test_portal_public_endpoint_returns_404_for_inactive_or_unknown_token(self):
        portal = WebFormPortal.objects.create(user=self.collector, token="portaltok")
        public_client = APIClient()
        self.assertEqual(
            public_client.get("/api/v1/web-form-portal/unknown/").status_code, 404
        )
        portal.active = False
        portal.save(update_fields=["active"])
        self.assertEqual(
            public_client.get("/api/v1/web-form-portal/portaltok/").status_code, 404
        )
        portal.active = True
        portal.save(update_fields=["active"])
        self.collector.is_active = False
        self.collector.save(update_fields=["is_active"])
        self.assertEqual(
            public_client.get("/api/v1/web-form-portal/portaltok/").status_code, 404
        )

    @patch("apps.integrations.web_forms.provider")
    def test_portal_reuses_existing_link_for_a_form(self, provider):
        WebFormLink.objects.create(
            user=self.collector,
            deployment=self.deployment,
            remote_id="55",
            display_name="Portal Collector",
            token="existing",
            enketo_id="enketo_portal_one",
        )
        adapter = provider.return_value
        adapter.web_form_info.return_value = {"enketoId": "enketo_portal_two"}
        adapter.create_public_link.return_value = {"id": "56", "token": "tok2"}
        adapter.get_public_link.side_effect = lambda deployment, remote_id: {
            "id": remote_id,
            "token": "existing" if remote_id == "55" else "tok2",
            "properties": {},
        }

        response = self.client.get(self.admin_url)
        self.assertEqual(response.status_code, 200)
        portal = WebFormPortal.objects.get()
        listing = APIClient().get(f"/api/v1/web-form-portal/{portal.token}/")
        forms = {form["checklist_name"]: form for form in listing.data["forms"]}
        self.assertIn("st=existing", forms["Second checklist"]["url"])
        self.assertIn("st=tok2", forms["First checklist"]["url"])
        self.assertEqual(adapter.create_public_link.call_count, 1)


@override_settings(
    COLLECTION_PROVIDER="odk",
    ODK_PROJECT_ID="1",
    ODK_PUBLIC_URL="https://collect.test",
)
class RevokeTransactionTests(TransactionTestCase):
    """Revocation must work outside an enclosing test/caller transaction."""

    serialized_rollback = True

    def setUp(self):
        self.admin = get_user_model().objects.create_superuser(
            username="revoke-admin", password="TestPassword-2026!"
        )
        self.collector = get_user_model().objects.create_user(
            username="revoke-collector", display_name="Revoke Collector"
        )
        self.checklist = Checklist.objects.create(
            code="revoke",
            name="Revoke checklist",
            xlsform=SimpleUploadedFile("revoke.xlsx", workbook()),
        )
        self.addCleanup(self.checklist.xlsform.delete, save=False)
        self.deployment = FormDeployment.objects.create(
            checklist=self.checklist,
            provider="odk",
            project_id="1",
            form_id="mandi_revoke",
            status="deployed",
        )
        self.grant = CollectorGrant.objects.create(
            user=self.collector, deployment=self.deployment, remote_id="900"
        )
        self.link = WebFormLink.objects.create(
            user=self.collector,
            deployment=self.deployment,
            remote_id="91",
            display_name="Revoke Collector",
            token="tok",
            enketo_id="enketo90",
        )

    @patch("apps.integrations.collection.provider")
    def test_revoke_grant_outside_transaction(self, provider):
        revoke(self.admin, self.grant)
        self.grant.refresh_from_db()
        self.link.refresh_from_db()
        self.assertFalse(self.grant.active)
        self.assertFalse(self.link.active)
        provider.return_value.delete_public_link.assert_called_once_with(
            self.deployment, "91"
        )

    @patch("apps.integrations.web_forms.provider")
    def test_revoke_links_helper_outside_transaction(self, provider):
        from apps.integrations.web_forms import revoke_links_for_grant

        self.assertEqual(revoke_links_for_grant(self.grant), 1)
        self.link.refresh_from_db()
        self.assertFalse(self.link.active)
        provider.return_value.delete_public_link.assert_called_once_with(
            self.deployment, "91"
        )


class WebFormManifestTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_manifest_is_installable_and_uses_requested_start(self):
        response = self.client.get(
            "/api/v1/web-form-manifest/",
            {"start": "/f/abc?st=tok$en", "name": "Pharmacy form"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(
            response["Content-Type"].startswith("application/manifest+json")
        )
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(response.data["start_url"], "/f/abc?st=tok$en")
        self.assertEqual(response.data["name"], "Pharmacy form")
        self.assertEqual(response.data["display"], "standalone")
        self.assertEqual(response.data["scope"], "/f/")
        self.assertEqual(
            [icon["src"] for icon in response.data["icons"]],
            ["/f/icon-192.png", "/f/icon-512.png"],
        )
        self.assertEqual(
            [icon["sizes"] for icon in response.data["icons"]],
            ["192x192", "512x512"],
        )

    def test_manifest_uses_referer_and_rejects_unsafe_start(self):
        response = self.client.get(
            "/api/v1/web-form-manifest/",
            HTTP_REFERER="https://testserver/f/abc?st=token",
        )
        self.assertEqual(response.data["start_url"], "/f/abc?st=token")
        for candidate in (
            "https://evil.test/f/x",
            "//evil.test/f/x",
            "/projects/1",
            "/f/../x",
        ):
            with self.subTest(candidate=candidate):
                response = self.client.get(
                    "/api/v1/web-form-manifest/", {"start": candidate}
                )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data["start_url"], "/f/")


class OdkAdapterTests(SimpleTestCase):
    @override_settings(ODK_PUBLIC_URL="https://collect.test/")
    @patch("apps.integrations.odk.segno.make")
    @patch("apps.integrations.odk.request")
    def test_collector_qr_uses_platform_url_and_selected_sending(self, request, make):
        request.return_value.json.return_value = {"name": "Pharmacy"}

        cases = [
            ({}, "test%21key%24example"),
            ({"platform": "android"}, "test%21key%24example"),
            ({"platform": "ios"}, "test!key$example"),
        ]
        for options, key in cases:
            with self.subTest(platform=options.get("platform")):
                config = OdkProvider().collector_configuration(
                    "1", "test!key$example", autosend="cellular_only", **options
                )
                server_url = f"https://collect.test/v1/key/{key}/projects/1"
                self.assertEqual(config["server_url"], server_url)
                payload = json.loads(zlib.decompress(b64decode(make.call_args.args[0])))
                self.assertEqual(payload["general"]["server_url"], server_url)
                self.assertEqual(payload["general"]["autosend"], "cellular_only")
                self.assertEqual(payload["general"]["constraint_behavior"], "on_finalize")
                self.assertEqual(payload["general"]["form_update_mode"], "match_exactly")

    def test_settings_qr_is_a_png_data_uri(self):
        from apps.integrations.odk import build_settings_qr

        qr = build_settings_qr("https://collect.test/v1/key/x/projects/1", "Pharmacy")
        self.assertTrue(qr.startswith("data:image/png;base64,"))

    def test_settings_qr_uses_manual_sending(self):
        from apps.integrations.odk import settings_payload

        general = settings_payload("https://collect.test/v1/key/x/projects/1")["general"]
        self.assertEqual(general["autosend"], "off")

    @override_settings(ODK_AUTOSEND_LOCKED=True)
    def test_settings_qr_can_lock_manual_sending(self):
        from apps.integrations.odk import settings_payload

        payload = settings_payload("https://collect.test/v1/key/x/projects/1")
        self.assertEqual(payload["general"]["autosend"], "off")
        self.assertFalse(payload["admin"]["change_autosend"])

    @override_settings(ODK_AUTOSEND="wifi_and_cellular")
    def test_legacy_autosend_setting_cannot_enable_automatic_sending(self):
        from apps.integrations.odk import settings_payload

        payload = settings_payload("https://collect.test/v1/key/x/projects/1")
        self.assertEqual(payload["general"]["autosend"], "off")

    def test_normalization_contract_is_independent_of_central_metadata(self):
        remote = OdkProvider.normalize(
            {
                "__id": "uuid:s1",
                "establishment_id": "est-1",
                "__system": {
                    "submitterId": 123,
                    "submissionDate": "2026-11-15T10:00:00Z",
                    "formVersion": "20261115120000",
                },
            }
        )
        self.assertEqual(remote.submission_id, "uuid:s1")
        self.assertEqual(remote.form_version, "20261115120000")
        self.assertIsNotNone(remote.submitted_at)

    @patch("apps.integrations.odk.request")
    def test_form_versions_accepts_list_and_paginated_responses(self, request):
        deployment = Mock(project_id="1", form_id="form")
        request.return_value.json.return_value = [
            {"version": "2", "publishedAt": "2026-11-16T10:00:00Z"},
            {"version": "1", "publishedAt": "2026-11-15T10:00:00Z"},
        ]
        self.assertEqual(
            [item["version"] for item in OdkProvider().form_versions(deployment)],
            ["2", "1"],
        )
        request.return_value.json.return_value = {
            "value": [{"version": "3", "publishedAt": None}]
        }
        self.assertEqual(
            [item["version"] for item in OdkProvider().form_versions(deployment)],
            ["3"],
        )
        request.return_value.json.return_value = [
            {"version": "", "publishedAt": "2026-11-16T10:00:00Z"}
        ]
        self.assertEqual(
            OdkProvider().form_versions(deployment),
            [{"version": "", "published_at": "2026-11-16T10:00:00Z"}],
        )

    @patch("apps.integrations.odk.request")
    def test_form_version_workbook_download_uses_quoted_version_path(self, request):
        deployment = Mock(project_id="1", form_id="form name")
        request.return_value.content = b"previous xlsform"
        content = OdkProvider().form_version_xlsform(deployment, "version 1")
        self.assertEqual(content, b"previous xlsform")
        request.assert_called_once_with(
            "GET", "projects/1/forms/form%20name/versions/version%201.xlsx"
        )

    @patch("apps.integrations.odk.request")
    def test_discard_draft_is_idempotent_when_central_has_no_draft(self, request):
        error = CollectionError("Missing")
        error.__cause__ = requests.HTTPError(response=Mock(status_code=404))
        request.side_effect = error
        OdkProvider().discard_draft(Mock(project_id="1", form_id="form"))

    @patch("apps.integrations.odk.request")
    def test_revocation_is_idempotent_after_external_deletion(self, request):
        cause = requests.HTTPError(response=Mock(status_code=404))
        error = CollectionError("Missing")
        error.__cause__ = cause
        request.side_effect = error
        OdkProvider().delete_collector("1", "123")

    @patch("apps.integrations.odk.request")
    def test_public_link_adapter_uses_form_scoped_central_endpoints(self, request):
        deployment = Mock(project_id="1", form_id="mandi form")
        request.return_value.json.return_value = {"id": "55", "token": "t"}
        adapter = OdkProvider()
        created = adapter.create_public_link(
            deployment, "Collector", {"mandi_access_all": "all"}
        )
        self.assertEqual(created, {"id": "55", "token": "t"})
        self.assertEqual(
            request.call_args.args,
            ("POST", "projects/1/forms/mandi%20form/public-links"),
        )
        self.assertEqual(
            request.call_args.kwargs["json"],
            {
                "displayName": "Collector",
                "once": False,
                "properties": {"mandi_access_all": "all"},
            },
        )

        adapter.get_public_link(deployment, "55")
        self.assertEqual(
            request.call_args.args,
            ("GET", "projects/1/forms/mandi%20form/public-links/55"),
        )
        self.assertEqual(
            request.call_args.kwargs["headers"], {"X-Extended-Metadata": "true"}
        )

        adapter.delete_public_link(deployment, "55")
        self.assertEqual(
            request.call_args.args,
            ("DELETE", "projects/1/forms/mandi%20form/public-links/55"),
        )

        cause = requests.HTTPError(response=Mock(status_code=404))
        missing = CollectionError("Missing")
        missing.__cause__ = cause
        request.side_effect = missing
        self.assertIsNone(adapter.get_public_link(deployment, "55"))
        adapter.delete_public_link(deployment, "55")

    @patch("apps.integrations.odk.request")
    def test_pagination_never_sends_credentials_to_another_host(self, request):
        request.return_value.json.return_value = {
            "value": [],
            "@odata.nextLink": "https://attacker.test/v1/stolen",
        }
        deployment = Mock(project_id="1", form_id="form")
        with (
            override_settings(ODK_BASE_URL="https://collect.test"),
            self.assertRaises(CollectionError),
        ):
            list(OdkProvider().submissions(deployment))
        self.assertEqual(request.call_count, 1)

    @patch("apps.integrations.odk.request")
    def test_findings_are_expanded_on_sync_and_after_edit(self, request):
        deployment = Mock(project_id="1", form_id="form", schema={"repeats": ["inspection_findings"]})
        row = {
            "__id": "uuid:visit",
            "inspection_findings": [{"finding_category": "outside_lml", "finding_photo": "evidence.jpg"}],
        }
        submissions = Mock(json=Mock(return_value={"value": [row]}))
        attachments = Mock(json=Mock(return_value=[{"name": "evidence.jpg"}]))
        request.side_effect = [submissions, attachments, submissions, attachments]

        synchronized = list(OdkProvider().submissions(deployment))[0]
        # The current schema can omit findings even when earlier published forms contain them.
        deployment.schema = {"repeats": []}
        deployment.versions.filter.return_value.exists.return_value = True
        refreshed = OdkProvider().submission(deployment, "uuid:visit")

        for index in (0, 2):
            path = request.call_args_list[index].args[1]
            self.assertEqual(parse_qs(urlsplit(path).query)["$expand"], ["*"])
        self.assertEqual(synchronized.data["inspection_findings"], row["inspection_findings"])
        self.assertEqual(refreshed.data["inspection_findings"], row["inspection_findings"])

    @patch("apps.integrations.odk.request")
    def test_adapter_does_not_create_form_after_auth_failure(self, request):
        response = Mock(status_code=401)
        cause = requests.HTTPError(response=response)
        error = CollectionError("Unauthorized")
        error.__cause__ = cause
        request.side_effect = error
        with self.assertRaises(CollectionError):
            OdkProvider().deploy(Mock(project_id="1", form_id="form"), b"file")
        self.assertEqual(request.call_count, 1)

    @patch("apps.integrations.odk.request")
    def test_new_form_draft_attachment_and_publish_contract(self, request):
        response = Mock(status_code=404)
        cause = requests.HTTPError(response=response)
        error = CollectionError("Missing")
        error.__cause__ = cause
        attachment_response = Mock()
        attachment_response.json.return_value = [{"name": "establishments.csv"}]
        request.side_effect = [error, Mock(), attachment_response, Mock(), Mock()]
        OdkProvider().deploy(
            Mock(project_id="1", form_id="my/form"),
            b"xls",
            dataset="establishments",
        )
        calls = request.call_args_list
        self.assertEqual(calls[1].args, ("POST", "projects/1/forms"))
        self.assertEqual(calls[1].kwargs["params"], {"publish": "false"})
        self.assertEqual(calls[-1].args[1], "projects/1/forms/my%2Fform/draft/publish")

    @patch("apps.integrations.odk.request")
    def test_redeploy_reports_structure_warnings_with_a_hint(self, request):
        warning = Mock(status_code=400)
        warning.json.return_value = {
            "code": 400.16,
            "details": {
                "warnings": {
                    "workflowWarnings": [
                        {"type": "structureChanged", "details": ["label"]}
                    ]
                }
            },
        }
        error = CollectionError("structure changed")
        error.__cause__ = requests.HTTPError(response=warning)
        request.side_effect = [Mock(), error]
        with self.assertRaises(CollectionError) as raised:
            OdkProvider().deploy(Mock(project_id="1", form_id="form"), b"xls")
        message = str(raised.exception)
        self.assertIn("label", message)
        self.assertIn("new checklist", message)
        self.assertFalse(
            any(
                call.kwargs.get("params", {}).get("ignoreWarnings") == "true"
                for call in request.call_args_list
            )
        )

    @patch("apps.integrations.odk.request")
    def test_force_redeploy_confirms_structure_warning(self, request):
        warning = Mock(status_code=400)
        warning.json.return_value = {
            "code": 400.16,
            "details": {
                "warnings": {
                    "workflowWarnings": [
                        {"type": "structureChanged", "details": ["label"]}
                    ]
                }
            },
        }
        error = CollectionError("structure changed")
        error.__cause__ = requests.HTTPError(response=warning)
        attachments = Mock()
        attachments.json.return_value = []
        request.side_effect = [Mock(), error, Mock(), attachments, Mock()]
        OdkProvider().deploy(
            Mock(project_id="1", form_id="form"), b"xls", force=True
        )
        retried = [
            call
            for call in request.call_args_list
            if call.args[0] == "POST" and call.args[1].endswith("/draft")
        ]
        self.assertEqual(retried[-1].kwargs["params"], {"ignoreWarnings": "true"})

    @patch("apps.integrations.odk.request")
    def test_form_id_in_trash_is_recreated_without_operator_confirmation(self, request):
        response = Mock(status_code=404)
        missing = CollectionError("Missing")
        missing.__cause__ = requests.HTTPError(response=response)
        warning = Mock(status_code=400)
        warning.json.return_value = {
            "code": 400.16,
            "details": {
                "warnings": {
                    "workflowWarnings": [
                        {
                            "type": "deletedFormExists",
                            "details": {"xmlFormId": "form"},
                        }
                    ]
                }
            },
        }
        trashed = CollectionError("deleted form exists")
        trashed.__cause__ = requests.HTTPError(response=warning)
        attachments = Mock()
        attachments.json.return_value = []
        request.side_effect = [missing, trashed, Mock(), attachments, Mock()]
        OdkProvider().deploy(Mock(project_id="1", form_id="form"), b"xls")
        creates = [
            call
            for call in request.call_args_list
            if call.args == ("POST", "projects/1/forms")
        ]
        self.assertEqual(len(creates), 2)
        self.assertNotIn("ignoreWarnings", creates[0].kwargs["params"])
        self.assertEqual(
            creates[1].kwargs["params"],
            {"publish": "false", "ignoreWarnings": "true"},
        )

    @patch("apps.integrations.odk.request")
    def test_xlsform_warnings_are_reported_as_warnings_not_structure(self, request):
        warning = Mock(status_code=400)
        warning.json.return_value = {
            "code": 400.16,
            "details": {
                "warnings": {
                    "xlsFormWarnings": [
                        {"code": "duplicate_name", "message": "Duplicate name"}
                    ]
                }
            },
        }
        error = CollectionError("warnings")
        error.__cause__ = requests.HTTPError(response=warning)
        request.side_effect = [Mock(), error]
        with self.assertRaises(CollectionError) as raised:
            OdkProvider().deploy(Mock(project_id="1", form_id="form"), b"xls")
        message = str(raised.exception)
        self.assertIn("Duplicate name", message)
        self.assertNotIn("structure differs", message)
        self.assertFalse(getattr(raised.exception, "structure_conflict", False))


@override_settings(
    ODK_BASE_URL="http://central-service:8383",
    ODK_EMAIL="service@example.org",
    ODK_PASSWORD="secret",
)
class OdkRequestTests(SimpleTestCase):
    @patch("apps.integrations.odk.requests.request")
    def test_internal_requests_look_like_https_for_basic_auth(self, send):
        send.return_value = Mock(is_redirect=False)
        odk_request("POST", "projects/1/forms", headers={"Content-Type": "text/csv"})
        kwargs = send.call_args.kwargs
        # Central rejects Basic auth unless the request claims HTTPS. The call
        # stays private inside the Compose network.
        self.assertEqual(kwargs["headers"]["X-Forwarded-Proto"], "https")
        self.assertEqual(kwargs["headers"]["Content-Type"], "text/csv")
        self.assertEqual(kwargs["auth"], ("service@example.org", "secret"))
