from django.contrib.auth import get_user_model
from django.test import TestCase

from apps.establishments.models import Establishment, EstablishmentType, SourceLink
from apps.establishments.services import sync_registry_record


class RegistryConflictTests(TestCase):
    """Licensing is authoritative and must attach to Survey-only facilities."""

    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(
            username="registry-sync-admin", password="password"
        )
        self.kind = EstablishmentType.objects.get(pk="pharmacy")
        self.survey_owner = Establishment.objects.create(name="From Survey", kind=self.kind)
        SourceLink.objects.create(
            establishment=self.survey_owner,
            source="survey",
            external_id="S-1",
            is_primary=True,
            linked_by=self.actor,
        )

    def record(self, external_id="pharmacy:P-1", related="S-1"):
        return {
            "id": external_id,
            "name": "Licensing record",
            "details": {"name": "Licensing record"},
            "external_mappings": {"survey": related},
        }

    def test_licensing_attaches_to_survey_establishment_as_primary(self):
        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "pharmacy", self.record()),
            "updated",
        )
        self.assertEqual(Establishment.objects.count(), 1)
        self.survey_owner.refresh_from_db()
        self.assertEqual(self.survey_owner.name, "Licensing record")
        survey = self.survey_owner.source_links.get(source="survey")
        licensing = self.survey_owner.source_links.get(source="licensing")
        self.assertFalse(survey.is_primary)
        self.assertTrue(licensing.is_primary)
        self.assertEqual(licensing.external_id, "pharmacy:P-1")

    def test_repeat_pass_is_unchanged(self):
        sync_registry_record(self.actor, "licensing", "pharmacy", self.record())
        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "pharmacy", self.record()),
            "unchanged",
        )

    def test_second_licensing_identity_is_skipped(self):
        SourceLink.objects.create(
            establishment=self.survey_owner,
            source="licensing",
            external_id="pharmacy:P-2",
            is_primary=False,
            linked_by=self.actor,
        )
        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "pharmacy", self.record()),
            "skipped",
        )
        self.assertEqual(Establishment.objects.count(), 1)

    def test_kind_mismatch_is_skipped(self):
        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "factory", self.record("factory:F-1")),
            "skipped",
        )
        self.assertEqual(Establishment.objects.count(), 1)

    def test_existing_licensing_link_with_conflicting_related_link_is_skipped(self):
        licensing_owner = Establishment.objects.create(name="From Licensing", kind=self.kind)
        SourceLink.objects.create(
            establishment=licensing_owner,
            source="licensing",
            external_id="pharmacy:P-1",
            is_primary=True,
            linked_by=self.actor,
        )
        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "pharmacy", self.record()),
            "skipped",
        )
