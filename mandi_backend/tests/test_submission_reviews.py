from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

from apps.core.models import Province
from apps.establishments.models import Establishment, EstablishmentType
from apps.inspections.models import Checklist
from apps.integrations.collection import sync
from apps.integrations.models import (
    CollectionSubmission,
    CollectorGrant,
    FormDeployment,
)
from apps.integrations.reviews import update_synced_submission
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient


class SubmissionReviewTests(TestCase):
    def setUp(self):
        self.reviewer = get_user_model().objects.create_user(
            username="reviewer", display_name="Quality reviewer"
        )
        self.reviewer.groups.add(Group.objects.get(name="Mandi inspection reviewers"))
        self.client = APIClient()
        self.client.force_authenticate(self.reviewer)
        self.checklist = Checklist.objects.create(code="review", name="Quality review")
        self.deployment = FormDeployment.objects.create(
            checklist=self.checklist,
            provider="odk",
            project_id="1",
            form_id="review",
            status="deployed",
        )
        self.province = Province.objects.first()
        self.establishment = Establishment.objects.create(
            name="Review site",
            kind=EstablishmentType.objects.first(),
            province=self.province,
        )
        self.submission = CollectionSubmission.objects.create(
            deployment=self.deployment,
            submission_id="s1",
            establishment=self.establishment,
            submitted_at=timezone.now(),
            data={"answer": "yes", "__system": {"submitterId": 123}},
        )
        self.url = f"/api/v1/collection-submissions/{self.submission.pk}/reviews/"

    def decide(self, status="approved", notes="", revision=0):
        return self.client.post(
            self.url,
            {"status": status, "notes": notes, "expected_revision": revision},
            format="json",
        )

    def synced_defaults(self):
        self.submission.refresh_from_db()
        return {
            "establishment": self.establishment,
            "establishment_snapshot": {},
            "data": deepcopy(self.submission.data),
            "submitted_at": self.submission.submitted_at,
            "form_version": self.submission.form_version,
        }

    def test_decision_records_reviewer_time_and_history(self):
        response = self.decide(notes="Evidence checked")
        self.assertEqual(response.status_code, 200, response.data)
        review = response.data["review"]
        self.assertEqual(review["status"], "approved")
        self.assertEqual(review["reviewed_by"], self.reviewer.pk)
        self.assertEqual(review["reviewer_name"], "Quality reviewer")
        self.assertIsNotNone(review["reviewed_at"])
        self.assertEqual(review["notes"], "Evidence checked")
        self.assertEqual(review["revision"], 1)
        events = self.client.get(self.url).data
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["reviewer_name"], "Quality reviewer")

    def test_viewer_can_read_but_cannot_review(self):
        self.reviewer.groups.set([Group.objects.get(name="Mandi viewers")])
        self.client.force_authenticate(
            get_user_model().objects.get(pk=self.reviewer.pk)
        )
        self.assertEqual(self.client.get(self.url).status_code, 200)
        self.assertEqual(self.decide().status_code, 403)
        self.assertFalse(self.submission.reviews.exists())

    def test_required_notes_and_input_validation(self):
        for status in ["rejected", "needs_correction"]:
            self.assertEqual(self.decide(status, "  ").status_code, 400)
        self.assertEqual(self.decide("invented").status_code, 400)
        self.assertEqual(
            self.client.post(
                self.url, {"status": "approved"}, format="json"
            ).status_code,
            400,
        )
        self.assertEqual(
            self.decide("needs_correction", "Missing evidence").status_code, 200
        )

    def test_reopening_keeps_history_and_clears_current_decision(self):
        self.assertEqual(
            self.decide("rejected", "Unreliable evidence").status_code, 200
        )
        response = self.decide("pending", "Second review requested", 1)
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data["review"]["reviewed_by"])
        self.assertIsNone(response.data["review"]["reviewed_at"])
        self.assertEqual(response.data["review"]["notes"], "")
        self.assertEqual(self.submission.reviews.count(), 2)
        self.assertEqual(
            self.submission.reviews.first().notes, "Second review requested"
        )

    def test_stale_review_is_conflict_and_cannot_overwrite(self):
        self.assertEqual(self.decide().status_code, 200)
        self.assertEqual(self.decide("rejected", "Other opinion").status_code, 409)
        self.submission.refresh_from_db()
        self.assertEqual(self.submission.review_status, "approved")
        self.assertEqual(self.submission.reviews.count(), 1)

    def test_cannot_review_own_submission_even_after_grant_revocation(self):
        CollectorGrant.objects.create(
            user=self.reviewer,
            deployment=self.deployment,
            remote_id="123",
            active=False,
        )
        self.assertEqual(self.decide().status_code, 403)
        self.assertFalse(self.submission.reviews.exists())

    def test_remote_identity_is_scoped_to_provider_and_project(self):
        other = FormDeployment.objects.create(
            checklist=self.checklist, provider="other", project_id="1", form_id="other"
        )
        CollectorGrant.objects.create(
            user=self.reviewer, deployment=other, remote_id="123"
        )
        self.assertEqual(self.decide().status_code, 200)

    def test_checklist_and_establishment_scope_apply_to_reviews(self):
        self.reviewer.restrict_checklist_access = True
        self.reviewer.save()
        self.assertEqual(self.decide().status_code, 404)
        self.assertEqual(self.client.get(self.url).status_code, 404)
        self.reviewer.allowed_checklists.add(self.checklist)
        self.reviewer.restrict_province_access = True
        self.reviewer.save()
        self.assertEqual(self.decide().status_code, 404)
        self.reviewer.allowed_provinces.add(self.province)
        self.reviewer.restrict_establishment_type_access = True
        self.reviewer.save()
        self.assertEqual(self.decide().status_code, 404)
        self.reviewer.allowed_establishment_types.add(self.establishment.kind)
        self.assertEqual(self.decide().status_code, 200)

    def test_filter_status_in_all_list_endpoints(self):
        self.assertEqual(self.decide().status_code, 200)
        for url in [
            "/api/v1/submissions/",
            f"/api/v1/checklists/{self.checklist.pk}/collection-submissions/",
            f"/api/v1/establishments/{self.establishment.pk}/collection-submissions/",
        ]:
            self.assertEqual(
                self.client.get(url, {"review_status": "approved"}).data["count"], 1
            )
            self.assertEqual(
                self.client.get(url, {"review_status": "pending"}).data["count"], 0
            )
            self.assertEqual(
                self.client.get(url, {"review_status": "invented"}).status_code, 400
            )

    def test_unchanged_sync_and_provider_metadata_preserve_approval(self):
        self.decide()
        values = self.synced_defaults()
        values["data"]["__system"]["reviewState"] = "rejected"
        values["data"]["__system"]["updatedAt"] = "2026-12-07"
        values["establishment_snapshot"] = {"name": "Updated registry name"}
        obj, created = update_synced_submission(self.deployment, "s1", values)
        self.assertFalse(created)
        self.assertEqual(obj.review_status, "approved")
        self.assertEqual(obj.review_revision, 1)
        self.assertEqual(obj.reviews.count(), 1)

    def test_changed_answers_invalidate_approval_and_preserve_audit(self):
        self.decide()
        values = self.synced_defaults()
        values["data"]["answer"] = "no"
        obj, _ = update_synced_submission(self.deployment, "s1", values)
        self.assertEqual(obj.review_status, "pending")
        self.assertIsNone(obj.reviewed_by)
        self.assertIsNone(obj.reviewed_at)
        self.assertEqual(obj.review_revision, 2)
        self.assertEqual(obj.reviews.count(), 2)
        self.assertIsNone(obj.reviews.first().reviewer)
        self.assertEqual(self.decide(revision=1).status_code, 409)
        self.assertEqual(self.decide(revision=2).status_code, 200)

    def test_changed_unreviewed_submission_invalidates_open_page(self):
        values = self.synced_defaults()
        values["form_version"] = "new-version"
        update_synced_submission(self.deployment, "s1", values)
        self.assertEqual(self.decide().status_code, 409)

    def test_actual_sync_uses_review_invalidation(self):
        self.decide()
        admin = get_user_model().objects.create_superuser(username="sync-admin")
        remote = SimpleNamespace(
            submission_id="s1",
            establishment_id=None,
            data={"answer": "changed"},
            submitted_at=self.submission.submitted_at,
            form_version="",
        )
        with patch("apps.integrations.collection.provider") as provider:
            provider.return_value.submissions.return_value = [remote]
            counts = sync(admin)
        self.assertEqual(counts["updated"], 1)
        self.submission.refresh_from_db()
        self.assertEqual(self.submission.review_status, "pending")

    def test_db_prevents_approval_without_reviewer_metadata(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            CollectionSubmission.objects.filter(pk=self.submission.pk).update(
                review_status="approved"
            )

    def test_inspectors_do_not_receive_review_permission(self):
        self.assertFalse(
            Group.objects.get(name="Mandi inspectors")
            .permissions.filter(codename="review_collectionsubmission")
            .exists()
        )
        self.assertTrue(
            Group.objects.get(name="Mandi administrators")
            .permissions.filter(codename="review_collectionsubmission")
            .exists()
        )
