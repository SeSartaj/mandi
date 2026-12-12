from apps.accounts import services as accounts
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .common import paginated, session, validated
from .serializers import EmployeeDetailSerializer, EmployeeInput, LoginInput, UserSerializer


class PermissionGroups(APIView):
    def get(self, request):
        return Response(
            [
                {
                    "id": group.pk,
                    "name": group.name,
                    "permissions": [
                        f"{p.content_type.app_label}.{p.codename}"
                        for p in group.permissions.all()
                    ],
                }
                for group in accounts.permission_groups(request.user)
            ]
        )


class Login(APIView):
    permission_classes = (AllowAny,)
    authentication_classes = ()
    throttle_classes = (ScopedRateThrottle,)
    throttle_scope = "login"

    def post(self, request):
        from apps.accounts.security import limit_login
        identity = request.META.get("HTTP_X_FORWARDED_FOR", request.META.get("REMOTE_ADDR", "unknown")).split(",")[0].strip()
        limit_login("address:" + identity, maximum=50)
        values = validated(LoginInput, request.data)
        values.setdefault("device", request.META.get("HTTP_USER_AGENT", "")[:200])
        token, user = accounts.login(**values)
        return Response({"token": token, **session(user)})


class Me(APIView):
    def get(self, request):
        return Response(session(request.user))


class Logout(APIView):
    def post(self, request):
        from apps.accounts.models import ApiSession
        if isinstance(request.auth, ApiSession):
            request.auth.delete()
        return Response(status=204)


class Employees(APIView):
    def get(self, request):
        return paginated(request, accounts.employees(request.user), UserSerializer)

    def post(self, request):
        return Response(
            UserSerializer(
                accounts.create_employee(
                    request.user, validated(EmployeeInput, request.data)
                )
            ).data,
            status=201,
        )


class EmployeeDetail(APIView):
    def get(self, request, pk):
        employee = accounts.get_employee(request.user, pk)
        return Response(EmployeeDetailSerializer(employee).data)

    def patch(self, request, pk):
        from .serializers import EmployeeUpdate

        employee = accounts.update_employee(
            request.user, pk, validated(EmployeeUpdate, request.data)
        )
        return Response(EmployeeDetailSerializer(employee).data)


class AccessOptions(APIView):
    def get(self, request):
        accounts.require(request.user, "accounts.view_user")
        from apps.accounts.services import allowed_establishment_type_ids, allowed_province_ids
        from apps.core.models import Province
        from apps.establishments.models import EstablishmentType
        provinces = Province.objects.filter(is_active=True)
        types = EstablishmentType.objects.filter(is_active=True)
        # A restricted manager may only hand out access they hold themselves.
        allowed_provinces = allowed_province_ids(request.user)
        if allowed_provinces is not None:
            provinces = provinces.filter(pk__in=allowed_provinces)
        allowed_types = allowed_establishment_type_ids(request.user)
        if allowed_types is not None:
            types = types.filter(pk__in=allowed_types)
        return Response({
            "provinces": list(provinces.values("id", "name", "name_local")),
            "types": list(types.values("code", "name")),
        })


class GroupManagement(APIView):
    def get(self, request):
        from django.contrib.auth.models import Permission
        accounts.require(request.user, "auth.view_group")
        groups = accounts.permission_groups(request.user).prefetch_related("permissions")
        permissions = (
            Permission.objects.select_related("content_type")
            .order_by("content_type__app_label", "content_type__model", "codename")
        )
        return Response(
            {
                "groups": [
                    {
                        "id": group.pk,
                        "name": group.name,
                        "permission_ids": sorted(
                            permission.pk for permission in group.permissions.all()
                        ),
                        "member_count": group.user_set.count(),
                    }
                    for group in groups
                ],
                "permissions": [
                    {
                        "id": permission.pk,
                        "name": permission.name,
                        "code": f"{permission.content_type.app_label}.{permission.codename}",
                        "app_label": permission.content_type.app_label,
                        "model": permission.content_type.model,
                        "codename": permission.codename,
                    }
                    for permission in permissions
                ],
            }
        )

    def post(self, request):
        return self.save(request)

    def patch(self, request, pk):
        return self.save(request, pk)

    def save(self, request, pk=None):
        from django.contrib.auth.models import Group, Permission
        from django.shortcuts import get_object_or_404
        from rest_framework import serializers
        from rest_framework.exceptions import PermissionDenied
        from django.db import transaction
        if not request.user.is_superuser:
            raise PermissionDenied("Only a superuser can manage groups.")
        class Input(serializers.Serializer):
            name = serializers.CharField(max_length=150)
            permission_ids = serializers.ListField(child=serializers.IntegerField(min_value=1))
        data = validated(Input, request.data)
        permissions = list(Permission.objects.filter(pk__in=data["permission_ids"]))
        if len(permissions) != len(set(data["permission_ids"])):
            raise serializers.ValidationError({"permission_ids": "Select known permissions."})
        if Group.objects.filter(name=data["name"]).exclude(pk=pk).exists():
            raise serializers.ValidationError({"name": "A group with this name already exists."})
        with transaction.atomic():
            group = get_object_or_404(Group, pk=pk) if pk else Group()
            group.name = data["name"]
            group.save()
            group.permissions.set(permissions)
        return Response({"id": group.pk, "name": group.name}, status=200 if pk else 201)

    def delete(self, request, pk):
        from django.contrib.auth.models import Group
        from django.shortcuts import get_object_or_404
        from rest_framework.exceptions import PermissionDenied
        if not request.user.is_superuser:
            raise PermissionDenied("Only a superuser can manage groups.")
        get_object_or_404(Group, pk=pk).delete()
        return Response(status=204)
