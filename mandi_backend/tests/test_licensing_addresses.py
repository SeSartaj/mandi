from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase

from apps.establishments.models import Establishment, SourceLink
from apps.integrations.addresses import readable_address
from apps.integrations.licensing import candidate


class LicensingAddressTests(SimpleTestCase):
    def test_description_is_preferred_over_repeated_translations_and_metadata(self):
        raw = {
            "id": 1234, "is_active": True, "floor": "دوم", "house_number": "۳۶",
            "market_fa": "مارکیت", "market": "Market", "land_mark_fa": "مارکیت",
            "land_mark": "Market", "not_precise_address": "کوچه ۱۱، نزدیک مکتب",
            "created_at": "2026-01-01", "owner_id": 55,
        }
        self.assertEqual(readable_address(raw), "کوچه ۱۱، نزدیک مکتب")
        details = candidate("pharmacy", {"application_id": 42, "address": {"address": raw}})["details"]
        self.assertEqual(details["address"], "کوچه ۱۱، نزدیک مکتب")
        self.assertEqual(details["market"], "مارکیت")
        self.assertEqual(details["floor"], "دوم")
        self.assertEqual(details["house_number"], "۳۶")
        self.assertEqual(details["address_format_version"], 2)

    def test_components_are_in_semantic_order_and_deduplicated(self):
        self.assertEqual(readable_address({
            "id": 7, "house_number": 0, "floor": 2,
            "land_mark": "Market", "market": {"id": 999, "name_en": "Market"},
            "village_name_fa": "قریه", "village_name_en": "Village", "street_name": "Road",
            "is_rented": False,
        }), "قریه · Road · Market · 2 · 0")

    def test_scalar_addresses_keep_content_and_drop_duplicate_fragments(self):
        self.assertEqual(readable_address("  Near   school · Near school · House 36  "), "Near school · House 36")
        self.assertEqual(readable_address(None), "")
        self.assertEqual(readable_address({"id": 7, "active": True}), "")


class StoredAddressCleanupTests(TestCase):
    def test_cleanup_is_idempotent_and_preserves_original_and_local_ownership(self):
        actor = get_user_model().objects.create_user(username="address-reviewer")
        old = "Market · Market · Street 11 · Street 11"
        native = Establishment.objects.create(name="Native", kind_id="pharmacy", address=old)
        imported = Establishment.objects.create(name="Imported", kind_id="pharmacy", address=old)
        for obj, primary in [(native, False), (imported, True)]:
            SourceLink.objects.create(establishment=obj, source="licensing", external_id=str(obj.pk), linked_by=actor, is_primary=primary, details={"address": old})
        call_command("clean_licensing_addresses", stdout=StringIO())
        native.refresh_from_db()
        imported.refresh_from_db()
        self.assertEqual(native.address, old)
        self.assertEqual(imported.address, "Market · Street 11")
        details = imported.source_links.get().details
        self.assertEqual(details["original_address"], old)
        self.assertEqual(details["address"], imported.address)
        out = StringIO()
        call_command("clean_licensing_addresses", stdout=out)
        self.assertIn("Cleaned 0", out.getvalue())
