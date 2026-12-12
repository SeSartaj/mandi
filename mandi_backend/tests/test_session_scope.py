from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Province
from apps.establishments.models import EstablishmentType


class SessionScopeTests(TestCase):
    def setUp(self):
        self.province = Province.objects.filter(country__code="AF").first()
        self.type = EstablishmentType.objects.first()

    def test_restricted_user_session_exposes_scope(self):
        user = get_user_model().objects.create_user(
            username="scoped@example.com",
            email="scoped@example.com",
            restrict_province_access=True,
            restrict_establishment_type_access=True,
        )
        user.allowed_provinces.add(self.province)
        user.allowed_establishment_types.add(self.type)
        client = APIClient()
        client.force_authenticate(user)
        response = client.get("/api/v1/auth/me/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data["scope"]["province_ids"], [self.province.pk]
        )
        self.assertTrue(response.data["scope"]["restrict_province_access"])
        self.assertEqual(response.data["scope"]["establishment_type_ids"], [self.type.pk])

    def test_superuser_session_is_unrestricted(self):
        admin = get_user_model().objects.create_superuser(
            username="root@example.com", email="root@example.com", password="password"
        )
        client = APIClient()
        client.force_authenticate(admin)
        scope = client.get("/api/v1/auth/me/").data["scope"]
        self.assertFalse(scope["restrict_province_access"])
        self.assertFalse(scope["restrict_establishment_type_access"])
        self.assertFalse(scope["restrict_checklist_access"])
