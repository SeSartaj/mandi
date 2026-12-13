from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Province
from apps.establishments.models import Establishment, SourceLink
from apps.inspections.models import Checklist
from apps.integrations.models import CollectionSubmission, FormDeployment


class EstablishmentSearchTests(TestCase):
    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(username="search-manager")
        self.client = APIClient()
        self.client.force_authenticate(self.actor)
        self.kabul = Province.objects.get(name="Kabul")
        self.hirat = Province.objects.get(name="Hirat")

    def record(self, name, *, province=None, details=None, primary=True):
        obj = Establishment.objects.create(name=name, kind_id="pharmacy", province=province)
        if details is not None:
            SourceLink.objects.create(
                establishment=obj, source="survey", external_id=str(obj.pk),
                is_primary=primary, details=details, linked_by=self.actor,
            )
        return obj

    def results(self, **params):
        response = self.client.get("/api/v1/establishments/", params)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], len(response.data["results"]))
        return {row["name"] for row in response.data["results"]}

    def test_province_filter_includes_primary_source_names_without_catalog_mapping(self):
        self.record("Catalog", province=self.kabul)
        pending = self.record("Pending", details={"province": self.kabul.name_local})
        self.record("Multilingual", details={"province": {"name_en": "Kabul", "name_fa": "کابل"}})
        self.record("Other", details={"province": self.hirat.name_local})
        self.record("Secondary only", details={"province": "Kabul"}, primary=False)
        self.record("Reviewed elsewhere", province=self.hirat, details={"province": "Kabul"})
        self.record("Missing")

        for province in (str(self.kabul.pk), "kabul", self.kabul.name_local):
            with self.subTest(province=province):
                self.assertEqual(self.results(province=province), {"Catalog", "Pending", "Multilingual"})
        self.assertEqual(self.results(province="Unknown province"), set())
        pending.refresh_from_db()
        self.assertIsNone(pending.province_id)

    def test_search_finds_catalog_and_source_provinces_in_both_languages(self):
        self.record("Catalog", province=self.kabul)
        self.record("Pending", details={"province": self.kabul.name_local})
        self.record("Other", province=self.hirat)
        for search in ("kabul", self.kabul.name_local):
            with self.subTest(search=search):
                self.assertEqual(
                    self.results(search=search, search_fields="province"),
                    {"Catalog", "Pending"},
                )
        self.assertEqual(
            self.results(search="kabul", search_fields="province", province=str(self.hirat.pk)),
            set(),
        )

    def test_source_search_uses_only_primary_locations_and_preserves_inspection_counts(self):
        obj = self.record("Primary", details={"province": "کابل", "district": {"name_en": "Central district"}})
        SourceLink.objects.create(
            establishment=obj, source="licensing", external_id="secondary",
            details={"province": "کابل"}, linked_by=self.actor,
        )
        self.record("Secondary", details={"district": "Central district"}, primary=False)
        checklist = Checklist.objects.create(code="search", name="Search checklist")
        deployment = FormDeployment.objects.create(
            checklist=checklist, provider="odk", project_id="1", form_id="search",
        )
        CollectionSubmission.objects.create(deployment=deployment, submission_id="1", establishment=obj)
        self.assertEqual(
            self.results(search="Central district", search_fields="district"), {"Primary"}
        )
        response = self.client.get("/api/v1/establishments/", {"province": str(self.kabul.pk)})
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["inspection_count"], 1)

    def test_province_filter_still_combines_with_type_and_pagination(self):
        for index in range(3):
            self.record(f"Pharmacy {index}", details={"province": "کابل"})
        Establishment.objects.create(name="Clinic", kind_id="clinic", province=self.kabul)
        response = self.client.get("/api/v1/establishments/", {
            "province": str(self.kabul.pk), "kind": "pharmacy", "page_size": 2, "page": 2,
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 3)
        self.assertEqual(len(response.data["results"]), 1)
        self.assertEqual(response.data["results"][0]["name"], "Pharmacy 2")
