from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.establishments.models import Establishment, SourceLink


class EstablishmentSourceFilterTests(TestCase):
    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(username="source-filter-manager")
        self.client = APIClient()
        self.client.force_authenticate(self.actor)

    def record(self, name, source, *, details=None, primary=True):
        obj = Establishment.objects.create(name=name, kind_id="pharmacy")
        SourceLink.objects.create(
            establishment=obj,
            source=source,
            external_id=f"{source}-{obj.pk}",
            is_primary=primary,
            details=details or {},
            linked_by=self.actor,
        )
        return obj

    def results(self, **params):
        response = self.client.get("/api/v1/establishments/", params)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], len(response.data["results"]))
        return {row["name"] for row in response.data["results"]}

    def test_source_filter_selects_matching_systems(self):
        self.record("Licensed", "licensing")
        self.record("Surveyed", "survey")
        self.record("Archived", "archive")
        Establishment.objects.create(name="Local only", kind_id="pharmacy")

        self.assertEqual(self.results(source="licensing"), {"Licensed"})
        self.assertEqual(self.results(source="survey"), {"Surveyed"})
        self.assertEqual(self.results(source="archive"), {"Archived"})
        self.assertEqual(self.results(source="none"), {"Local only"})

    def test_source_filter_includes_records_with_multiple_links(self):
        obj = self.record("Both", "licensing")
        SourceLink.objects.create(
            establishment=obj,
            source="survey",
            external_id="survey-both",
            details={"is_official": True},
            linked_by=self.actor,
        )
        self.assertEqual(self.results(source="licensing"), {"Both"})
        self.assertEqual(self.results(source="survey"), {"Both"})
        self.assertEqual(len(self.results(source="survey")), 1)

    def test_is_official_filter_matches_survey_details_only(self):
        self.record("Official", "survey", details={"is_official": True})
        self.record("Unofficial", "survey", details={"is_official": False})
        self.record("Unknown", "survey")
        self.record("Licensed official", "licensing", details={"is_official": True})

        self.assertEqual(self.results(is_official="true"), {"Official"})
        self.assertEqual(self.results(is_official="false"), {"Unofficial"})

    def test_is_official_combines_with_source_filter(self):
        self.record("Official", "survey", details={"is_official": True})
        self.record("Unofficial", "survey", details={"is_official": False})
        self.assertEqual(self.results(is_official="true", source="survey"), {"Official"})
        self.assertEqual(self.results(is_official="true", source="licensing"), set())

    def test_invalid_values_are_rejected(self):
        self.assertEqual(
            self.client.get("/api/v1/establishments/", {"source": "nope"}).status_code, 400
        )
        self.assertEqual(
            self.client.get("/api/v1/establishments/", {"is_official": "maybe"}).status_code, 400
        )
