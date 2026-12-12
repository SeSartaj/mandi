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
        self.user = get_user_model().objects.create_user(username="scoped", restrict_province_access=True)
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
        self.user.restrict_establishment_type_access = True
        self.user.save(update_fields=["restrict_establishment_type_access"])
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
        # A manager cannot widen their own access; another manager must do it.
        response = self.client.patch(
            f"/api/v1/employees/{self.user.pk}/",
            {"restrict_province_access": False},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.restrict_province_access)

    def test_restricted_registry_search_is_denied(self):
        self.user.user_permissions.add(Permission.objects.get(codename="view_sourcelink"))
        response = self.client.get("/api/v1/sources/licensing/", {"kind": "pharmacy"})
        self.assertEqual(response.status_code, 403)

    def test_province_and_type_restrictions_are_independent(self):
        self.user.restrict_province_access = False
        self.user.restrict_establishment_type_access = True
        self.user.save()
        self.assertFalse(list_establishments(self.user, {}).exists())
        self.user.allowed_establishment_types.add(self.types[0])
        self.assertSetEqual(set(list_establishments(self.user, {}).values_list("pk", flat=True)), {self.a.pk, self.b.pk})
        self.user.allowed_provinces.add(self.provinces[0])
        # A saved selection does not restrict a disabled dimension.
        self.assertSetEqual(set(list_establishments(self.user, {}).values_list("pk", flat=True)), {self.a.pk, self.b.pk})
        self.user.restrict_establishment_type_access = False
        self.user.save()
        self.assertSetEqual(set(list_establishments(self.user, {}).values_list("pk", flat=True)), {self.a.pk, self.b.pk, self.c.pk})

    def test_api_persists_independent_switches(self):
        self.client.force_authenticate(self.admin)
        response = self.client.patch(f"/api/v1/employees/{self.user.pk}/", {"restrict_province_access": False, "restrict_establishment_type_access": True, "establishment_type_ids": [self.types[0].pk]}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.user.refresh_from_db()
        self.assertFalse(self.user.restrict_province_access)
        self.assertTrue(self.user.restrict_establishment_type_access)
        self.assertEqual(list_establishments(self.user, {}).count(), 2)

    def test_legacy_access_migration_preserves_effective_access(self):
        from importlib import import_module
        from django.apps import apps
        from django.db import connection
        self.user.allowed_provinces.add(self.provinces[0])
        self.user.allowed_establishment_types.add(self.types[0])
        province_only = get_user_model().objects.create_user(username="province-only", restrict_province_access=True)
        unrestricted = get_user_model().objects.create_user(username="unrestricted")
        unrestricted.allowed_establishment_types.add(self.types[0])
        migration = import_module("apps.accounts.migrations.0008_independent_access_scopes")
        with connection.schema_editor() as schema_editor:
            migration.preserve_access(apps, schema_editor)
        self.user.refresh_from_db()
        province_only.refresh_from_db()
        unrestricted.refresh_from_db()
        self.assertTrue(self.user.restrict_establishment_type_access)
        self.assertFalse(province_only.restrict_establishment_type_access)
        self.assertFalse(unrestricted.restrict_establishment_type_access)
        self.assertEqual(list(list_establishments(self.user, {}).values_list("pk", flat=True)), [self.a.pk])
