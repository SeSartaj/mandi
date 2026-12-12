from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import District, Province
from apps.establishments.models import EstablishmentType


class ScopedCatalogTests(TestCase):
    """A restricted viewer only ever sees the types and provinces they hold."""

    def setUp(self):
        self.user = get_user_model().objects.create_user(username="scoped-manager")
        for codename in ("view_establishment", "view_user"):
            self.user.user_permissions.add(Permission.objects.get(codename=codename))
        self.user.user_permissions.add(
            Permission.objects.get(
                codename="view_collectionsubmission", content_type__app_label="integrations"
            )
        )
        self.provinces = list(Province.objects.filter(country__code="AF")[:2])
        self.types = list(EstablishmentType.objects.order_by("code")[:2])
        District.objects.get_or_create(province=self.provinces[0], name="Scope district")
        District.objects.get_or_create(province=self.provinces[1], name="Other district")
        self.user.restrict_province_access = True
        self.user.restrict_establishment_type_access = True
        self.user.save()
        self.user.allowed_provinces.add(self.provinces[0])
        self.user.allowed_establishment_types.add(self.types[0])
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_registry_catalog_is_limited_to_the_scope(self):
        data = self.client.get("/api/v1/registry/").data
        self.assertEqual([item["code"] for item in data["types"]], [self.types[0].pk])
        self.assertEqual([item["id"] for item in data["provinces"]], [self.provinces[0].pk])
        self.assertEqual(
            {item["province_id"] for item in data["districts"]},
            {self.provinces[0].pk},
        )

    def test_establishment_types_endpoint_is_limited_to_the_scope(self):
        data = self.client.get("/api/v1/establishment-types/").data
        self.assertEqual([item["code"] for item in data], [self.types[0].pk])

    def test_dashboard_summary_only_reports_the_scope(self):
        data = self.client.get("/api/v1/dashboard/summary/").data
        self.assertEqual(
            [item["code"] for item in data["establishment_types"]],
            [self.types[0].pk],
        )

    def test_dashboard_employee_count_ignores_employees_outside_the_scope(self):
        inside = get_user_model().objects.create_user(
            username="inside",
            restrict_province_access=True,
            restrict_establishment_type_access=True,
        )
        inside.allowed_provinces.add(self.provinces[0])
        inside.allowed_establishment_types.add(self.types[0])
        get_user_model().objects.create_user(username="outside-unrestricted")
        outside = get_user_model().objects.create_user(
            username="outside-other-type",
            restrict_establishment_type_access=True,
        )
        outside.allowed_establishment_types.add(self.types[1])

        data = self.client.get("/api/v1/dashboard/summary/").data
        # The manager is part of their own scope; the two other users are not.
        self.assertEqual(data["employee_count"], 2)
        activity = self.client.get("/api/v1/dashboard/employee-activity/").data
        self.assertEqual(
            {row["username"] for row in activity}, {"inside", "scoped-manager"}
        )

    def test_unrestricted_actor_still_sees_everything(self):
        admin = get_user_model().objects.create_superuser(username="scope-admin")
        self.client.force_authenticate(admin)
        data = self.client.get("/api/v1/registry/").data
        self.assertEqual(len(data["types"]), EstablishmentType.objects.filter(is_active=True).count())
        self.assertGreaterEqual(len(data["provinces"]), 2)
