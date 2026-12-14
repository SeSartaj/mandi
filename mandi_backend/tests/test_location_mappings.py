from copy import deepcopy
from io import StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.db import IntegrityError, transaction
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Province, District
from apps.establishments.models import Establishment, SourceLink
from apps.establishments.services import sync_registry_record, refresh_identity
from apps.integrations import licensing, survey
from apps.integrations.locations import apply_locations, resolve_locations, suggestions
from apps.integrations.models import ProvinceMapping, DistrictMapping


class LocationMappingTests(TestCase):
    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(username="location-reviewer", password="password")
        self.province = Province.objects.get(name="Hirat")
        self.district = District.objects.get(name="Injil", province=self.province)
        self.details = {"province": "Herat", "province_external_id": "900", "district": "Injil", "district_external_id": "901"}

    def approve(self, source="survey"):
        resolve_locations(source, self.details)
        province = ProvinceMapping.objects.get(source_id=source)
        province.province = self.province
        province.full_clean()
        province.save()
        district = DistrictMapping.objects.get(source_id=source)
        district.district = self.district
        district.full_clean()
        district.save()
        return province, district

    def record(self):
        return {"id": "42", "name": "Mapped pharmacy", "details": deepcopy(self.details)}

    def test_adapters_preserve_remote_ids_separately_from_names(self):
        survey_record = survey.candidate("pharmacy", {"application_id": 42, "address": {
            "province_name": {"id": 900, "name": "Herat"}, "district_name": {"id": 901, "name": "Injil"},
        }})
        licensing_record = licensing.candidate("pharmacy", {"application_id": 42, "address": {
            "province": {"id": 800, "name_en": "Herat"}, "district": {"id": 801, "name_en": "Injil"},
        }})
        self.assertEqual(survey_record["details"]["province_external_id"], "900")
        self.assertEqual(survey_record["details"]["district_external_id"], "901")
        self.assertEqual(licensing_record["details"]["province_external_id"], "800")
        self.assertEqual(licensing_record["details"]["district_external_id"], "801")

    def test_unknown_ids_create_review_items_without_catalog_rows(self):
        before = (Province.objects.count(), District.objects.count())
        province, district, review = resolve_locations("survey", self.details)
        self.assertIsNone(province)
        self.assertIsNone(district)
        self.assertEqual(set(review), {"province", "district"})
        self.assertEqual(before, (Province.objects.count(), District.objects.count()))
        # A matching canonical name is safe to map even when the external ID
        # happens to equal a local PK; external IDs are never used as local IDs.
        resolve_locations("licensing", {"province_external_id": str(self.province.pk), "province": self.province.name})
        self.assertEqual(ProvinceMapping.objects.get(source_id="licensing").province, self.province)

    def test_mappings_are_source_scoped_and_survive_renames(self):
        self.approve()
        renamed = dict(self.details, province="Renamed province", district="Renamed district")
        province, district, review = resolve_locations("survey", renamed)
        self.assertEqual((province, district, review), (self.province, self.district, {}))
        self.assertEqual(resolve_locations("licensing", self.details)[:2], (None, None))
        self.assertEqual(ProvinceMapping.objects.count(), 2)
        with self.assertRaises(IntegrityError), transaction.atomic():
            ProvinceMapping.objects.create(source_id="survey", external_key="id:900")

    def test_district_must_belong_to_reviewed_province(self):
        parent, district = self.approve()
        district.district = District.objects.filter(province__name="Kabul").first()
        with self.assertRaises(ValidationError):
            district.full_clean()
        parent.province = Province.objects.get(name="Kabul")
        with self.assertRaises(ValidationError):
            parent.full_clean()

    def test_changed_upstream_parent_invalidates_district_mapping(self):
        self.approve()
        moved = dict(self.details, province_external_id="902", province="Kabul")
        _, district, review = resolve_locations("survey", moved)
        self.assertIsNone(district)
        self.assertIn("district", review)
        self.assertIsNone(DistrictMapping.objects.get(source_id="survey").district)

    def test_name_only_mapping_is_pending_and_scoped_by_parent(self):
        resolve_locations("survey", {"province": "  hIRAT   ", "district": "Injil"})
        parent = ProvinceMapping.objects.get()
        self.assertEqual(parent.province, self.province)
        self.assertEqual(list(suggestions(parent)), [self.province])
        resolve_locations("survey", {"province": "Kabul", "district": "Injil"})
        self.assertEqual(DistrictMapping.objects.count(), 2)

    def test_local_spelling_variants_are_auto_mapped(self):
        cases = (
            ("میدان وردگ", "Maidan Wardak"),
            ("کنړ", "Kunar"),
            ("پنجشیر", "Panjsher"),
        )
        for index, (spelling, english) in enumerate(cases):
            province, _, review = resolve_locations(
                "survey", {"province": spelling, "province_external_id": str(810 + index)}
            )
            self.assertEqual(province, Province.objects.get(name=english))
            self.assertEqual(review, {})

    def test_structured_source_names_match_english_and_keep_local_display(self):
        province, _, review = resolve_locations("licensing", {
            "province_external_id": "820",
            "province": {"name_en": "Kunar", "name_fa": "کنړ", "name_ps": "کنړ"},
        })
        self.assertEqual(province, Province.objects.get(name="Kunar"))
        self.assertEqual(review, {})
        mapping = ProvinceMapping.objects.get(source_id="licensing", external_id="820")
        self.assertEqual(mapping.external_name, "کنړ")

    def test_reviewed_province_applies_while_district_is_pending(self):
        details = dict(self.details, province="Kabul", province_external_id="1")
        resolve_locations("survey", details)
        mapping = ProvinceMapping.objects.get(source_id="survey", external_id="1")
        mapping.province = Province.objects.get(name="Kabul")
        mapping.full_clean()
        mapping.save()
        establishment = Establishment.objects.create(name="Kabul pharmacy", kind_id="pharmacy")

        locations, review = apply_locations("survey", details, establishment)

        self.assertEqual(locations["province"], mapping.province)
        self.assertIsNone(locations["district"])
        self.assertIn("district", review)

    def test_import_flags_review_and_next_sync_applies_approved_mapping(self):
        sync_registry_record(self.actor, "survey", "pharmacy", self.record())
        obj = Establishment.objects.get()
        self.assertIsNone(obj.province)
        self.assertIn("location_review", obj.source_links.get().details)
        self.approve()
        self.assertEqual(sync_registry_record(self.actor, "survey", "pharmacy", self.record()), "updated")
        obj.refresh_from_db()
        self.assertEqual(obj.province, self.province)
        self.assertEqual(obj.district, self.district)
        self.assertNotIn("location_review", obj.source_links.get().details)
        self.assertEqual(sync_registry_record(self.actor, "survey", "pharmacy", self.record()), "unchanged")

    def test_unknown_replacement_preserves_existing_location_and_refresh_flags_it(self):
        self.approve()
        sync_registry_record(self.actor, "survey", "pharmacy", self.record())
        obj = Establishment.objects.get()
        changed = self.record()
        changed["details"].update(province_external_id="999", province="Unknown")
        with patch("apps.integrations.services.source_record", return_value=changed):
            obj = refresh_identity(self.actor, obj.pk)
        self.assertEqual(obj.province, self.province)
        self.assertEqual(obj.district, self.district)
        self.assertIn("location_review", obj.source_links.get().details)

    def test_reconcile_backfills_review_and_applies_mapping_without_upstream(self):
        obj = Establishment.objects.create(name="Existing", kind_id="pharmacy")
        link = SourceLink.objects.create(establishment=obj, source="survey", external_id="42", is_primary=True, linked_by=self.actor, details=self.details)
        call_command("reconcile_registry_locations", source=["survey"], stdout=StringIO())
        link.refresh_from_db()
        self.assertIn("location_review", link.details)
        self.approve()
        call_command("reconcile_registry_locations", source=["survey"], stdout=StringIO())
        obj.refresh_from_db()
        link.refresh_from_db()
        self.assertEqual((obj.province, obj.district), (self.province, self.district))
        self.assertNotIn("location_review", link.details)

    def test_review_admin_is_permission_gated_and_shows_suggestions(self):
        resolve_locations("survey", dict(self.details, province="Hirat"))
        client = APIClient()
        client.force_login(self.actor)
        parent = ProvinceMapping.objects.get()
        response = client.get(f"/admin/integrations/provincemapping/{parent.pk}/change/")
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Hirat")
        user = get_user_model().objects.create_user(username="ordinary", is_staff=True)
        client.force_login(user)
        self.assertEqual(client.get("/admin/integrations/provincemapping/").status_code, 403)
