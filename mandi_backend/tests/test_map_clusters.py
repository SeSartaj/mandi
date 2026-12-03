from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.gis.geos import Point
from django.test import TestCase
from rest_framework.test import APIClient

from apps.establishments.map_clusters import MAX_CLUSTER_RESULTS
from apps.establishments.models import Establishment


def point(name, longitude, latitude, kind="pharmacy"):
    # bulk_create bypasses save(), so set both coordinate representations.
    return Establishment(
        name=name, kind_id=kind, longitude=longitude, latitude=latitude,
        location=Point(longitude, latitude, srid=4326),
    )


class MapClusterTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.actor = get_user_model().objects.create_superuser(username="cluster-manager")
        Establishment.objects.bulk_create([
            point(f"Pharmacy {i}", 69.1 + (i // 51) * .001, 34.4 + (i % 51) * .001)
            for i in range(2503)
        ] + [point(f"Clinic {i}", 69.15, 34.45, "clinic") for i in range(7)] + [
            point("Hirat", 62.2, 34.3), point("Remote", 70, 35),
            point("Outside", 80, 50), Establishment(name="No coordinates", kind_id="pharmacy"),
        ])

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.actor)

    def request(self, **overrides):
        params = {"west": 60, "south": 29, "east": 76, "north": 39, "zoom": 5, **overrides}
        response = self.client.get("/api/v1/establishments/map/", params)
        self.assertEqual(response.status_code, 200)
        data = response.data
        self.assertFalse(data["truncated"])
        self.assertEqual(data["count"], len(data["results"]) + sum(c["count"] for c in data["clusters"]))
        self.assertLessEqual(len(data["clusters"]), MAX_CLUSTER_RESULTS)
        return data

    @patch("config.api.establishments.linked_map_details")
    def test_wide_view_counts_all_records_without_fetching_individual_details(self, details):
        data = self.request()
        self.assertEqual(data["results"], [])
        self.assertEqual(data["count"], 2512)
        self.assertLess(len(data["clusters"]), 100)
        self.assertEqual(data["kind_counts"], {"pharmacy": 2505, "clinic": 7})
        self.assertEqual(len({c["id"] for c in data["clusters"]}), len(data["clusters"]))
        self.assertNotIn("name", data["clusters"][0])
        details.assert_not_called()

    def test_street_view_returns_individual_establishments_for_a_small_area(self):
        data = self.request(west=69.9, south=34.9, east=70.1, north=35.1, zoom=13)
        self.assertEqual(data["clusters"], [])
        self.assertEqual([row["name"] for row in data["results"]], ["Remote"])
        self.assertEqual(data["count"], 1)

    @patch("config.api.establishments.linked_map_details")
    def test_dense_street_view_coarsens_instead_of_truncating(self, details):
        data = self.request(west=69, south=34.3, east=69.3, north=34.6, zoom=22)
        self.assertEqual(data["results"], [])
        self.assertEqual(data["count"], 2510)
        details.assert_not_called()

    def test_types_are_filtered_before_aggregation_and_menu_counts_remain_complete(self):
        data = self.request(kinds="clinic")
        self.assertEqual(data["count"], 7)
        self.assertEqual(data["kind_counts"], {"pharmacy": 2505, "clinic": 7})
        for kinds in ("", "unknown"):
            with self.subTest(kinds=kinds):
                data = self.request(kinds=kinds)
                self.assertEqual(data["count"], 0)
                self.assertEqual(data["results"], [])
                self.assertEqual(data["clusters"], [])
        data = self.request(kinds="clinic,pharmacy")
        self.assertEqual(data["count"], 2512)

    def test_type_filter_can_use_points_even_when_other_types_exceed_the_limit(self):
        data = self.request(kinds="clinic", zoom=13)
        self.assertEqual(len(data["results"]), 7)
        self.assertEqual(data["clusters"], [])

    def test_world_bounds_at_street_zoom_still_have_a_bounded_complete_response(self):
        Establishment.objects.bulk_create([
            point(f"World {i}", -179 + (i % 40) * 9, -80 + (i // 40) * 4)
            for i in range(1600)
        ])
        data = self.request(west=-180, south=-90, east=180, north=90, zoom=18)
        self.assertEqual(data["count"], 4113)
        self.assertEqual(data["results"], [])

    def test_clustering_also_works_below_the_old_minimum_zoom(self):
        data = self.request(zoom=2)
        self.assertEqual(data["count"], 2512)
        self.assertTrue(data["clusters"])


class MapClusterBoundaryTests(TestCase):
    def setUp(self):
        self.actor = get_user_model().objects.create_superuser(username="boundary-manager")
        self.client = APIClient()
        self.client.force_authenticate(self.actor)
        Establishment.objects.bulk_create([
            point("West", -179, 0), point("East", 179, 0),
            point("Middle", 0, 0), point("North pole", 0, 90), point("South pole", 0, -90),
        ])

    def test_wrapped_viewport_counts_both_sides_of_the_antimeridian_once(self):
        response = self.client.get("/api/v1/establishments/map/", {
            "west": 170, "south": -10, "east": -170, "north": 10, "zoom": 2,
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 2)
        self.assertEqual(sum(c["count"] for c in response.data["clusters"]), 2)

    def test_world_view_includes_poles_without_projection_errors(self):
        response = self.client.get("/api/v1/establishments/map/", {
            "west": -180, "south": -90, "east": 180, "north": 90, "zoom": 2,
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 5)

    def test_permission_and_invalid_bounds_are_still_enforced(self):
        params = {"west": 60, "south": 39, "east": 76, "north": 29, "zoom": 2}
        self.assertEqual(self.client.get("/api/v1/establishments/map/", params).status_code, 400)
        self.client.force_authenticate(get_user_model().objects.create_user(username="no-map-access"))
        self.assertEqual(self.client.get("/api/v1/establishments/map/", params).status_code, 403)
