from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import District, Province
from apps.establishments.models import Establishment, SourceLink
from config.api.serializers import EstablishmentSerializer


class EstablishmentLocationDisplayTests(TestCase):
    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(username="location-display")
        self.client = APIClient()
        self.client.force_authenticate(self.actor)
        self.province = Province.objects.get(name="Kabul")
        self.district = District.objects.filter(province=self.province).first()

    def record(self, *, details=None, primary=True, source="licensing", **fields):
        obj = Establishment.objects.create(name="Example", kind_id="pharmacy", **fields)
        if details is not None:
            SourceLink.objects.create(
                establishment=obj, source=source, external_id=str(obj.pk),
                linked_by=self.actor, is_primary=primary, details=details,
            )
        return obj

    def test_survey_primary_names_are_shown_ahead_of_a_secondary_licensing_link(self):
        obj = self.record(source="survey", details={"province": "هرات", "district": "Injil"})
        SourceLink.objects.create(
            establishment=obj, source="licensing", external_id="secondary",
            linked_by=self.actor, details={"province": "کابل", "district": "11"},
        )
        response = self.client.get("/api/v1/establishments/")
        self.assertEqual(response.status_code, 200)
        data = response.data["results"][0]
        self.assertEqual(data["primary_source"], "survey")
        self.assertEqual(data["province_name"], "هرات")
        self.assertEqual(data["district_name"], "Injil")
        self.assertIsNone(data["province"])
        self.assertIsNone(data["district"])

    def test_list_and_detail_display_primary_source_names_without_changing_catalog_ids(self):
        obj = self.record(details={"province": "کابل", "district": "ناحیه 11", "location_review": {"province": 1, "district": 2}})
        for url in ("/api/v1/establishments/", f"/api/v1/establishments/{obj.pk}/"):
            with self.subTest(url=url):
                response = self.client.get(url)
                self.assertEqual(response.status_code, 200)
                data = response.data["results"][0] if "results" in response.data else response.data
                self.assertEqual(data["province_name"], "کابل")
                self.assertEqual(data["province_name_local"], "کابل")
                self.assertEqual(data["district_name"], "ناحیه 11")
                self.assertIsNone(data["province"])
                self.assertIsNone(data["district"])
        obj.refresh_from_db()
        self.assertIsNone(obj.province_id)
        self.assertIsNone(obj.district_id)
        self.assertEqual(obj.source_links.get().details["location_review"], {"province": 1, "district": 2})

    def test_multilingual_names_and_numeric_districts_are_plain_display_text(self):
        obj = self.record(details={
            "province": {"id": 999, "name_en": "Kabul", "name_fa": "کابل", "name_ps": "کابل"},
            "district": {"id": 123, "name_en": "11", "name_ps": "۱۱"},
        })
        data = EstablishmentSerializer(obj).data
        self.assertEqual(data["province_name"], "Kabul")
        self.assertEqual(data["province_name_local"], "کابل")
        self.assertEqual(data["district_name"], "11")
        self.assertEqual(data["district_name_local"], "۱۱")

    def test_reviewed_catalog_locations_override_conflicting_source_text(self):
        obj = self.record(province=self.province, district=self.district, details={"province": "هرات", "district": "Injil"})
        data = EstablishmentSerializer(obj).data
        self.assertEqual(data["province_name"], self.province.name)
        self.assertEqual(data["district_name"], self.district.name)
        self.assertEqual(data["province"], self.province.pk)
        self.assertEqual(data["district"], self.district.pk)

    def test_missing_district_uses_source_only_when_parent_province_agrees(self):
        obj = self.record(province=self.province, details={"province": "کابل", "district": "ناحیه 11"})
        self.assertEqual(EstablishmentSerializer(obj).data["district_name"], "ناحیه 11")
        link = obj.source_links.get()
        link.details["province"] = "هرات"
        link.save()
        self.assertEqual(EstablishmentSerializer(obj).data["district_name"], "")

    def test_missing_and_secondary_names_do_not_invent_locations(self):
        for details, primary in (
            ({"province": "Kabul", "district": "11"}, False),
            ({"province": {"id": 1}, "district": {"id": 2}}, True),
            ({"province": [], "district": True}, True),
            ({"province_external_id": "1", "district_external_id": "2"}, True),
            (None, True),
        ):
            with self.subTest(details=details, primary=primary):
                obj = self.record(details=details, primary=primary)
                data = EstablishmentSerializer(obj).data
                self.assertEqual(data["province_name"], "")
                self.assertEqual(data["district_name"], "")

    def test_prefetched_page_does_not_query_locations_per_record(self):
        for _ in range(3):
            self.record(details={"province": "کابل", "district": "ناحیه 11"})
        rows = list(Establishment.objects.select_related("province", "district").prefetch_related("source_links"))
        with self.assertNumQueries(0):
            data = EstablishmentSerializer(rows, many=True).data
        self.assertEqual(len(data), 3)
        self.assertTrue(all(row["province_name"] == "کابل" for row in data))
