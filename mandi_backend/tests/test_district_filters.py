from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import District, Province
from apps.establishments.models import Establishment, SourceLink


class DistrictFilterTests(TestCase):
    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(username="district-filter")
        self.client = APIClient()
        self.client.force_authenticate(self.actor)
        self.kabul = Province.objects.get(name="Kabul")
        self.hirat = Province.objects.get(name="Hirat")
        self.injil = District.objects.get(name="Injil", province=self.hirat)

    def record(self, name, details=None, primary=True, **fields):
        obj = Establishment.objects.create(name=name, kind_id="pharmacy", **fields)
        if details is not None:
            SourceLink.objects.create(
                establishment=obj, source="survey", external_id=str(obj.pk),
                details=details, is_primary=primary, linked_by=self.actor,
            )
        return obj

    def names(self, **params):
        response = self.client.get("/api/v1/establishments/", params)
        self.assertEqual(response.status_code, 200)
        return {row["name"] for row in response.data["results"]}

    def options(self, **params):
        response = self.client.get("/api/v1/establishments/district-options/", params)
        self.assertEqual(response.status_code, 200)
        return response.data

    def test_catalog_district_filter_includes_unmapped_survey_names_with_matching_parent(self):
        self.record("Catalog", province=self.hirat, district=self.injil)
        pending = self.record("Survey", {"province": self.hirat.name_local, "district": self.injil.name_local})
        self.record("Multilingual", {"province": {"name_en": "Hirat"}, "district": {"name": "Injil"}})
        self.record("Wrong province", {"province": "کابل", "district": "Injil"})
        self.record("Secondary", {"province": "هرات", "district": "Injil"}, primary=False)
        expected = {"Catalog", "Survey", "Multilingual"}
        for district in (str(self.injil.pk), "Injil", self.injil.name_local):
            with self.subTest(district=district):
                self.assertEqual(self.names(province=str(self.hirat.pk), district=district), expected)
        self.assertEqual(self.names(district=str(self.injil.pk)), expected)
        self.assertEqual(self.names(province=str(self.kabul.pk), district=str(self.injil.pk)), set())
        pending.refresh_from_db()
        self.assertIsNone(pending.district_id)

    def test_survey_city_district_choices_filter_by_their_own_province(self):
        self.record("Kabul urban", {"province": "کابل", "district": "ناحیه 11"})
        self.record("Hirat urban", {"province": "هرات", "district": "ناحیه 11"})
        self.record("Other district", {"province": "کابل", "district": "ناحیه 1"})
        options = self.options(province=str(self.kabul.pk))
        city = next(option for option in options if option["name_local"] == "ناحیه 11")
        self.assertEqual(city["value"], f"name:{self.kabul.pk}:ناحیه 11")
        self.assertEqual(self.names(province=str(self.kabul.pk), district=city["value"]), {"Kabul urban"})
        self.assertEqual(self.names(district=city["value"]), {"Kabul urban"})
        self.assertEqual(self.names(province=str(self.hirat.pk), district=city["value"]), set())
        # Province labels let the UI distinguish identically named city districts.
        options = [option for option in self.options() if option["name_local"] == "ناحیه 11"]
        self.assertEqual({option["province_name"] for option in options}, {"Kabul", "Hirat"})
        self.assertEqual(len({option["value"] for option in options}), 2)

    def test_options_deduplicate_names_and_keep_catalog_locations_authoritative(self):
        self.record("Survey 1", {"province": "هرات", "district": self.injil.name_local})
        self.record("Survey 2", {"province": "هرات", "district": self.injil.name_local})
        self.record("Secondary urban", {"province": "هرات", "district": "Secondary area"}, primary=False)
        self.record("Conflicting province", {"province": "کابل", "district": "Wrong area"}, province=self.hirat)
        self.record("Reviewed district", {"province": "هرات", "district": "Old area"}, province=self.hirat, district=self.injil)
        options = self.options(province=str(self.hirat.pk))
        self.assertEqual(len([option for option in options if option["value"] == str(self.injil.pk)]), 1)
        self.assertFalse(any(option["value"].startswith("name:") for option in options))
        self.assertEqual(self.names(district=f"name:{self.kabul.pk}:Wrong area"), set())
        self.assertEqual(self.names(district=f"name:{self.hirat.pk}:Old area"), set())

    def test_city_names_combine_with_search_type_and_pagination(self):
        for index in range(3):
            self.record(f"Match {index}", {"province": "کابل", "district": {"name_en": "City area", "name_fa": "ناحیه 11"}})
        self.record("Unrelated", {"province": "کابل", "district": "ناحیه 1"})
        response = self.client.get("/api/v1/establishments/", {
            "province": str(self.kabul.pk), "district": f"name:{self.kabul.pk}:ناحیه 11",
            "kind": "pharmacy", "search": "Match", "page": 2, "page_size": 2,
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 3)
        self.assertEqual(len(response.data["results"]), 1)
        self.assertEqual(response.data["results"][0]["name"], "Match 2")

    def test_invalid_names_and_unavailable_options_do_not_match_everything(self):
        self.record("Survey", {"province": "کابل", "district": "ناحیه 11"})
        for district in ("name:", "name:x:ناحیه 11", "name:²:ناحیه 11", "name:1:", "name:999999:ناحیه 11", "unknown"):
            with self.subTest(district=district):
                self.assertEqual(self.names(district=district), set())
        self.assertEqual(self.options(province="Unknown province"), [])
        self.assertEqual(self.names(), {"Survey"})

    def test_options_require_establishment_view_permission(self):
        self.client.force_authenticate(get_user_model().objects.create_user(username="no-district-access"))
        self.assertEqual(self.client.get("/api/v1/establishments/district-options/").status_code, 403)
