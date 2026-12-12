from rest_framework.pagination import PageNumberPagination

from .serializers import Filters, UserSerializer


class MandiPagination(PageNumberPagination):
    """Shared page size contract for the copied CMS table/pagination controls."""

    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


def validated(cls, data, **kwargs):
    s = cls(data=data, **kwargs)
    s.is_valid(raise_exception=True)
    return s.validated_data


def filters(request):
    return validated(
        Filters, {k: v for k, v in request.query_params.items() if v != ""}
    )


def paginated(request, qs, serializer):
    p = MandiPagination()
    return p.get_paginated_response(
        serializer(p.paginate_queryset(qs, request), many=True).data
    )


def session(user):
    from apps.accounts.models import MfaDevice
    from apps.accounts.security import needs_mfa
    return {
        "user": UserSerializer(user).data,
        "permissions": sorted(user.get_all_permissions()),
        "mfa_required": needs_mfa(user),
        "mfa_enabled": MfaDevice.objects.filter(user=user, enabled=True).exists(),
        "scope": scope(user),
    }


def scope(user):
    """The viewer's own access scope, so managers can prefill delegated access."""
    return {
        "restrict_province_access": user.restrict_province_access
        and not user.is_superuser,
        "province_ids": list(user.allowed_provinces.values_list("pk", flat=True)),
        "restrict_establishment_type_access": user.restrict_establishment_type_access
        and not user.is_superuser,
        "establishment_type_ids": list(
            user.allowed_establishment_types.values_list("pk", flat=True)
        ),
        "restrict_checklist_access": user.restrict_checklist_access
        and not user.is_superuser,
        "checklist_ids": list(user.allowed_checklists.values_list("pk", flat=True)),
    }
