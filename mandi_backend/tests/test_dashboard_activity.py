from apps.inspections.models import Checklist
from apps.integrations.models import (
    CollectionSubmission,
    CollectorGrant,
    FormDeployment,
)
from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient


class DashboardActivityTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.actor = get_user_model().objects.create_superuser(username="activity-admin")
        cls.collector = get_user_model().objects.create_user(username="activity-collector")
        cls.other = get_user_model().objects.create_user(username="activity-other")
        cls.checklist = Checklist.objects.create(code="activity", name="Activity")
        cls.deployment = FormDeployment.objects.create(
            checklist=cls.checklist, project_id="1", form_id="activity",
        )
        CollectorGrant.objects.create(user=cls.collector, deployment=cls.deployment, remote_id="42")
        CollectorGrant.objects.create(
            user=cls.other, deployment=cls.deployment, remote_id="old", active=False,
        )
        CollectionSubmission.objects.bulk_create([
            CollectionSubmission(
                deployment=cls.deployment, submission_id=str(index), submitted_at=None, data=data,
            )
            for index, data in enumerate([
                {"_submitted_by": "42", "answers": "x" * 10000},
                {"_submitted_by": "42"}, {"_submitted_by": 42},
                {"_submitted_by": "unknown"}, {"_submitted_by": "old"},
                {"_submitted_by": None}, {}, [],
            ])
        ])

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.actor)

    def test_database_counts_collectors_without_selecting_complete_submission_json(self):
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/v1/dashboard/employee-activity/")
        self.assertEqual(response.status_code, 200)
        counts = {row["id"]: row["submission_count"] for row in response.data}
        self.assertEqual(counts[self.collector.pk], 3)
        self.assertEqual(counts[self.other.pk], 1)
        activity_query = next(
            query["sql"] for query in queries if '"integrations_collectionsubmission"' in query["sql"]
        )
        self.assertIn("GROUP BY", activity_query)
        self.assertIn("_submitted_by", activity_query)
        self.assertNotIn('"integrations_collectionsubmission"."data",', activity_query)

    def test_checklist_restrictions_still_apply(self):
        self.actor.is_superuser = False
        self.actor.restrict_checklist_access = True
        self.actor.save()
        from django.contrib.auth.models import Permission
        self.actor.user_permissions.add(
            Permission.objects.get(codename="view_user", content_type__app_label="accounts"),
            Permission.objects.get(codename="view_establishment", content_type__app_label="establishments"),
            Permission.objects.get(
                codename="view_collectionsubmission",
                content_type__app_label="integrations",
            ),
        )
        response = self.client.get("/api/v1/dashboard/employee-activity/")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(all(row["submission_count"] == 0 for row in response.data))
