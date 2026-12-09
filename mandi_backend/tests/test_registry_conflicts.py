from django.contrib.auth import get_user_model
from django.test import TestCase

from apps.establishments.models import Establishment, EstablishmentType, SourceLink
from apps.establishments.services import sync_registry_record


class RegistryConflictTests(TestCase):
    """Upstream duplicates must be skipped, not retried as failures forever."""

    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(
            username="registry-sync-admin", password="password"
        )
        self.kind = EstablishmentType.objects.get(pk="pharmacy")

    def record(self):
        return {
            "id": "pharmacy:P-1",
            "name": "Licensing record",
            "external_mappings": {"survey": "S-1"},
        }

    def test_related_identity_connected_elsewhere_is_skipped(self):
        survey_owner = Establishment.objects.create(name="From Survey", kind=self.kind)
        SourceLink.objects.create(
            establishment=survey_owner,
            source="survey",
            external_id="S-1",
            is_primary=True,
            linked_by=self.actor,
        )

        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "pharmacy", self.record()),
            "skipped",
        )
        self.assertEqual(Establishment.objects.count(), 1)
        self.assertFalse(SourceLink.objects.filter(source="licensing").exists())

    def test_existing_licensing_link_with_conflicting_related_link_is_skipped(self):
        licensing_owner = Establishment.objects.create(name="From Licensing", kind=self.kind)
        SourceLink.objects.create(
            establishment=licensing_owner,
            source="licensing",
            external_id="pharmacy:P-1",
            is_primary=True,
            linked_by=self.actor,
        )
        survey_owner = Establishment.objects.create(name="From Survey", kind=self.kind)
        SourceLink.objects.create(
            establishment=survey_owner,
            source="survey",
            external_id="S-1",
            is_primary=True,
            linked_by=self.actor,
        )

        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "pharmacy", self.record()),
            "skipped",
        )
        # A second pass stays skipped instead of raising every sync interval.
        self.assertEqual(
            sync_registry_record(self.actor, "licensing", "pharmacy", self.record()),
            "skipped",
        )
