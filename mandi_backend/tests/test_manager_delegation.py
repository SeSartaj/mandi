"""A scope-restricted database manager can run their own team without a superuser."""

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import TestCase
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.accounts.services import employee_within_scope
from apps.core.models import Province
from apps.establishments.models import EstablishmentType
from apps.integrations.collection import provision


class ManagerDelegationTests(TestCase):
    def setUp(self):
        self.provinces = list(Province.objects.filter(country__code="AF")[:2])
        self.types = list(EstablishmentType.objects.all()[:2])
        self.province, self.other_province = self.provinces
        self.type, self.other_type = self.types

        self.manager = self.make_manager("manager")
        self.outsider = get_user_model().objects.create_user(
            username="outsider@example.com",
            email="outsider@example.com",
            restrict_province_access=True,
            restrict_establishment_type_access=True,
        )
        self.outsider.allowed_provinces.add(self.other_province)
        self.outsider.allowed_establishment_types.add(self.other_type)

        self.client = APIClient()
        self.client.force_authenticate(self.manager)

    def make_manager(self, username):
        manager = get_user_model().objects.create_user(
            username=f"{username}@example.com",
            email=f"{username}@example.com",
            restrict_province_access=True,
            restrict_establishment_type_access=True,
        )
        manager.allowed_provinces.add(self.province)
        manager.allowed_establishment_types.add(self.type)
        manager.user_permissions.add(
            *Permission.objects.filter(
                codename__in=[
                    "add_user",
                    "change_user",
                    "view_user",
                    "view_checklist",
                ]
            )
        )
        return manager

    def payload(self, **overrides):
        data = {
            "email": "inspector@example.com",
            "display_name": "Inspector",
            "position": "Inspector",
            "password": "Str0ng-Passw0rd!42",
            "province_ids": [self.province.pk],
            "establishment_type_ids": [self.type.pk],
        }
        data.update(overrides)
        return data

    def test_manager_creates_employee_with_subset_scope(self):
        response = self.client.post("/api/v1/employees/", self.payload(), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        employee = get_user_model().objects.get(email="inspector@example.com")
        self.assertTrue(employee.restrict_province_access)
        self.assertTrue(employee.restrict_establishment_type_access)
        self.assertSetEqual(
            set(employee.allowed_provinces.values_list("pk", flat=True)), {self.province.pk}
        )
        self.assertEqual(employee.allowed_establishment_types.count(), 1)
        self.assertTrue(employee_within_scope(self.manager, employee))

    def test_manager_cannot_grant_scope_outside_their_own(self):
        response = self.client.post(
            "/api/v1/employees/",
            self.payload(province_ids=[self.other_province.pk]),
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("province_ids", response.data)
        response = self.client.post(
            "/api/v1/employees/",
            self.payload(establishment_type_ids=[self.other_type.pk]),
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("establishment_type_ids", response.data)

    def test_manager_must_choose_a_scope(self):
        response = self.client.post(
            "/api/v1/employees/",
            self.payload(province_ids=[], establishment_type_ids=[]),
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(
            get_user_model().objects.filter(email="inspector@example.com").exists()
        )

    def test_manager_sees_only_employees_inside_their_scope(self):
        response = self.client.get("/api/v1/employees/")
        self.assertEqual(response.status_code, 200)
        emails = {row["email"] for row in response.data["results"]}
        self.assertIn("manager@example.com", emails)
        self.assertNotIn("outsider@example.com", emails)

    def test_manager_cannot_read_or_edit_outsider(self):
        self.assertEqual(
            self.client.get(f"/api/v1/employees/{self.outsider.pk}/").status_code, 404
        )
        response = self.client.patch(
            f"/api/v1/employees/{self.outsider.pk}/",
            {"display_name": "Hijacked"},
            format="json",
        )
        self.assertEqual(response.status_code, 404)

    def test_manager_can_change_scope_of_own_employee(self):
        created = self.client.post("/api/v1/employees/", self.payload(), format="json")
        self.assertEqual(created.status_code, 201, created.data)
        employee_id = created.data["id"]
        response = self.client.patch(
            f"/api/v1/employees/{employee_id}/",
            {"province_ids": [self.province.pk], "establishment_type_ids": [self.type.pk]},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)

    def test_collection_access_requires_employee_within_scope(self):
        with self.assertRaises(ValidationError):
            provision(self.manager, self.outsider, [1])
