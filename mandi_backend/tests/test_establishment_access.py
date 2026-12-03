from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission, Group
from django.test import TestCase
from rest_framework.test import APIClient
from apps.core.models import Province
from apps.establishments.models import Establishment, EstablishmentType
from apps.establishments.services import list_establishments

class EstablishmentAccessTests(TestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_superuser(username="admin", password="password")
        self.user = get_user_model().objects.create_user(username="scoped", restrict_establishment_access=True)
        self.user.user_permissions.add(Permission.objects.get(codename="view_establishment"))
        self.provinces = list(Province.objects.filter(country__code="AF")[:2])
        self.types = list(EstablishmentType.objects.all()[:2])
        self.a = Establishment.objects.create(name="A", province=self.provinces[0], kind=self.types[0])
        self.b = Establishment.objects.create(name="B", province=self.provinces[1], kind=self.types[0])
        self.c = Establishment.objects.create(name="C", province=self.provinces[0], kind=self.types[1])
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_scope_filters_list_detail_and_types(self):
        self.assertFalse(list_establishments(self.user, {}).exists())
        self.user.allowed_provinces.add(self.provinces[0])
        self.assertSetEqual(set(list_establishments(self.user, {}).values_list("pk", flat=True)), {self.a.pk, self.c.pk})
        self.user.allowed_establishment_types.add(self.types[0])
        self.assertEqual(list(list_establishments(self.user, {}).values_list("pk", flat=True)), [self.a.pk])
        self.assertEqual(self.client.get(f"/api/v1/establishments/{self.b.pk}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/v1/establishments/{self.c.pk}/").status_code, 404)

    def test_group_management_requires_superuser(self):
        self.user.user_permissions.add(Permission.objects.get(codename="change_group"))
        self.assertEqual(self.client.post("/api/v1/group-management/", {"name": "Escalate", "permission_ids": []}, format="json").status_code, 403)
        self.client.force_authenticate(self.admin)
        response = self.client.post("/api/v1/group-management/", {"name": "Custom", "permission_ids": []}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertTrue(Group.objects.filter(name="Custom").exists())

    def test_superuser_can_configure_scope_and_non_superuser_cannot(self):
        self.client.force_authenticate(self.admin)
        response = self.client.patch(f"/api/v1/employees/{self.user.pk}/", {"province_ids": [self.provinces[0].pk], "establishment_type_ids": [self.types[0].pk]}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["allowed_provinces"], [self.provinces[0].pk])
        self.assertEqual(response.data["allowed_establishment_types"], [self.types[0].pk])
        self.client.force_authenticate(self.user)
        self.user.user_permissions.add(Permission.objects.get(codename="change_user"))
        self.assertEqual(self.client.patch(f"/api/v1/employees/{self.user.pk}/", {"restrict_establishment_access": False}, format="json").status_code, 403)

    def test_restricted_registry_search_is_denied(self):
        self.user.user_permissions.add(Permission.objects.get(codename="view_sourcelink"))
        response = self.client.get("/api/v1/sources/licensing/", {"kind": "pharmacy"})
        self.assertEqual(response.status_code, 403)
