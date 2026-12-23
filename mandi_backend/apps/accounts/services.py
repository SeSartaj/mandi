from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.models import Group
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from rest_framework.authtoken.models import Token
from rest_framework.exceptions import (
    AuthenticationFailed,
    PermissionDenied,
    ValidationError,
)


def require(actor, permission):
    if (
        not actor
        or not actor.is_authenticated
        or not actor.is_active
        or not actor.has_perm(permission)
    ):
        raise PermissionDenied("You do not have permission to perform this action.")


def login(email, password, otp="", device=""):
    from .security import issue_session, limit_login, verify_mfa, audit
    from .models import MfaDevice
    email = (email or "").strip().lower()
    limit_login(email)
    matches = list(get_user_model().objects.filter(email__iexact=email)) if email else []
    if len(matches) != 1:
        raise AuthenticationFailed("Invalid email or password.")
    user = authenticate(username=matches[0].username, password=password)
    if user is None:
        raise AuthenticationFailed("Invalid email or password.")
    if MfaDevice.objects.filter(user=user, enabled=True).exists() and not verify_mfa(user, otp):
        raise AuthenticationFailed("Enter a valid authentication or recovery code.")
    token, _ = issue_session(user, device)
    audit(user, "login")
    return token, user


def logout(actor):
    from .models import ApiSession
    ApiSession.objects.filter(user=actor).delete()
    Token.objects.filter(user=actor).delete()


def employees(actor):
    require(actor, "accounts.view_user")
    return scope_employees(
        actor, get_user_model().objects.order_by("display_name", "username")
    )


def get_employee(actor, pk):
    require(actor, "accounts.view_user")
    from django.shortcuts import get_object_or_404

    queryset = scope_employees(
        actor,
        get_user_model().objects.prefetch_related(
            "groups__permissions__content_type", "allowed_checklists"
        ),
    )
    return get_object_or_404(queryset, pk=pk)


def scope_values(actor, *, restrict_province, restrict_types, province_ids, type_ids):
    """Validate a requested access scope against the actor's own and fill defaults.

    A restricted manager must never hand out access they do not hold, so the
    dimension they are restricted in is forced on the employee and the chosen
    values must be a subset of their own.
    """
    from apps.core.models import Province
    from apps.establishments.models import EstablishmentType

    actor_provinces = allowed_province_ids(actor)
    actor_types = allowed_establishment_type_ids(actor)

    if actor_provinces is not None:
        if restrict_province is False:
            raise ValidationError(
                {"restrict_province_access": "You cannot grant provinces outside your own access."}
            )
        restrict_province = True
    else:
        restrict_province = bool(restrict_province)

    if actor_types is not None:
        if restrict_types is False:
            raise ValidationError(
                {
                    "restrict_establishment_type_access": "You cannot grant types outside your own access."
                }
            )
        restrict_types = True
    else:
        restrict_types = bool(restrict_types)

    provinces = list(Province.objects.filter(pk__in=province_ids))
    if len(provinces) != len(set(province_ids)):
        raise ValidationError({"province_ids": "Select known provinces."})
    types = list(EstablishmentType.objects.filter(pk__in=type_ids))
    if len(types) != len(set(type_ids)):
        raise ValidationError({"establishment_type_ids": "Select known types."})

    if actor_provinces is not None:
        if not provinces:
            raise ValidationError({"province_ids": "Select at least one province."})
        if {province.pk for province in provinces} - actor_provinces:
            raise ValidationError({"province_ids": "You can only grant provinces within your own access."})
    if actor_types is not None:
        if not types:
            raise ValidationError({"establishment_type_ids": "Select at least one type."})
        if {item.pk for item in types} - actor_types:
            raise ValidationError(
                {"establishment_type_ids": "You can only grant types within your own access."}
            )
    return {
        "restrict_province_access": restrict_province,
        "restrict_establishment_type_access": restrict_types,
        "provinces": provinces,
        "types": types,
    }


@transaction.atomic
def create_employee(actor, data):
    require(actor, "accounts.add_user")
    from apps.inspections.models import Checklist

    values = dict(data)
    password = values.pop("password")
    group_ids = values.pop("group_ids", [])
    province_ids = values.pop("province_ids", [])
    type_ids = values.pop("establishment_type_ids", [])
    checklist_ids = values.pop("checklist_ids", [])
    restrict_checklists = values.pop("restrict_checklist_access", None)
    if group_ids:
        require(actor, "accounts.change_user")
    groups = list(Group.objects.filter(pk__in=group_ids))
    if len(groups) != len(set(group_ids)):
        raise ValidationError({"group_ids": "Select known Mandi permission groups."})
    scope = scope_values(
        actor,
        restrict_province=values.pop("restrict_province_access", None),
        restrict_types=values.pop("restrict_establishment_type_access", None),
        province_ids=province_ids,
        type_ids=type_ids,
    )
    checklists = list(scope_checklists(actor, Checklist.objects.filter(pk__in=checklist_ids)))
    if len(checklists) != len(set(checklist_ids)):
        raise ValidationError({"checklist_ids": "Select checklists you have access to."})
    if actor.restrict_checklist_access and not actor.is_superuser:
        if restrict_checklists is False:
            raise ValidationError(
                {"restrict_checklist_access": "You cannot grant checklists outside your own access."}
            )
        restrict_checklists = True
    restrict_checklists = bool(restrict_checklists)
    email = values.pop("email").strip().lower()
    if get_user_model().objects.filter(email__iexact=email).exists():
        raise ValidationError({"email": "This email address is already in use."})
    user = get_user_model()(
        username=email,
        email=email,
        restrict_province_access=scope["restrict_province_access"],
        restrict_establishment_type_access=scope["restrict_establishment_type_access"],
        restrict_checklist_access=restrict_checklists,
        **values,
    )
    try:
        validate_password(password, user)
    except DjangoValidationError as exc:
        raise ValidationError({"password": exc.messages}) from exc
    user.set_password(password)
    user.save()
    user.allowed_provinces.set(scope["provinces"])
    user.allowed_establishment_types.set(scope["types"])
    user.allowed_checklists.set(checklists)
    validate_group_assignment(actor, groups)
    user.groups.set(groups)
    return user


def permission_groups(actor):
    require(actor, "auth.view_group")
    return (
        Group.objects.all()
        .prefetch_related("permissions__content_type")
        .order_by("name")
    )


def scope_checklists(actor, queryset, field="pk"):
    """Apply the user's checklist allowlist after normal model permissions."""
    if actor.is_superuser or not actor.restrict_checklist_access:
        return queryset
    return queryset.filter(**{f"{field}__in": actor.allowed_checklists.values("pk")})


def allowed_establishment_type_ids(actor):
    """Establishment types the actor may work with; ``None`` means all of them."""
    if actor.is_superuser or not actor.restrict_establishment_type_access:
        return None
    return set(actor.allowed_establishment_types.values_list("pk", flat=True))


def allowed_province_ids(actor):
    """Provinces the actor may work with; ``None`` means all of them."""
    if actor.is_superuser or not actor.restrict_province_access:
        return None
    return set(actor.allowed_provinces.values_list("pk", flat=True))


def employee_within_scope(actor, employee):
    """Whether ``employee``'s access sits inside ``actor``'s own access."""
    if employee.is_superuser:
        return False
    if actor.is_superuser or not actor.has_establishment_restrictions:
        return True
    types = allowed_establishment_type_ids(actor)
    if types is not None:
        if not employee.restrict_establishment_type_access:
            return False
        if set(employee.allowed_establishment_types.values_list("pk", flat=True)) - types:
            return False
    provinces = allowed_province_ids(actor)
    if provinces is not None:
        if not employee.restrict_province_access:
            return False
        if set(employee.allowed_provinces.values_list("pk", flat=True)) - provinces:
            return False
    return True


def scope_employees(actor, queryset):
    """Employees whose access is inside the actor's own scope."""
    if actor.is_superuser or not actor.has_establishment_restrictions:
        return queryset
    employees = list(
        queryset.exclude(is_superuser=True).prefetch_related(
            "allowed_establishment_types", "allowed_provinces"
        )
    )
    keep = [employee.pk for employee in employees if employee_within_scope(actor, employee)]
    return queryset.filter(pk__in=keep)


def require_checklist_access(actor, checklist_id):
    if actor.is_superuser or not actor.restrict_checklist_access:
        return
    if not actor.allowed_checklists.filter(pk=checklist_id).exists():
        raise PermissionDenied("You do not have access to this checklist.")


@transaction.atomic
def update_employee(actor, pk, data):
    from django.shortcuts import get_object_or_404

    from apps.inspections.models import Checklist
    from apps.integrations.models import CollectorCredential, CollectorGrant
    from apps.integrations import collection
    from apps.integrations.odk_access_scope import permitted_scope_keys
    from apps.integrations.providers import CollectionError

    require(actor, "accounts.change_user")
    # Out-of-scope employees are invisible to a manager, not merely forbidden.
    user = get_object_or_404(
        scope_employees(actor, get_user_model().objects.select_for_update()), pk=pk
    )
    if user.is_superuser and not actor.is_superuser:
        raise PermissionDenied("Only a superuser can manage another superuser.")
    if user.pk == actor.pk and (
        data.get("is_active") is False
        or "group_ids" in data
        or "checklist_ids" in data
        or "restrict_checklist_access" in data
    ):
        raise ValidationError("Ask another administrator to change your own access.")
    if (
        actor.restrict_checklist_access
        and not actor.is_superuser
        and data.get("restrict_checklist_access") is False
    ):
        raise ValidationError(
            {
                "restrict_checklist_access": "You cannot grant checklist access beyond your own."
            }
        )
    if data.get("is_active") is False and (
        CollectorCredential.objects.filter(user=user, active=True).exists()
        or CollectorGrant.objects.filter(user=user, active=True).exists()
    ):
        raise ValidationError(
            "Revoke this employee's ODK credentials before deactivating their account."
        )
    scope_keys = (
        "restrict_province_access",
        "restrict_establishment_type_access",
        "province_ids",
        "establishment_type_ids",
    )
    # Older clients sent this flag with a scope change. Scope updates now keep
    # the credential; invalidating it requires the explicit revocation action.
    data.pop("revoke_collection_access", None)
    access_changed = any(key in data for key in (*scope_keys, "checklist_ids", "restrict_checklist_access"))
    previous_scope = permitted_scope_keys(user) if access_changed else None
    if any(key in data for key in scope_keys) and user.pk == actor.pk:
        raise ValidationError("Ask another administrator to change your own access.")
    if any(key in data for key in scope_keys) and not actor.is_superuser:
        # Managers may change a collector's scope, but only within their own.
        scope = scope_values(
            actor,
            restrict_province=data.get(
                "restrict_province_access", user.restrict_province_access
            ),
            restrict_types=data.get(
                "restrict_establishment_type_access",
                user.restrict_establishment_type_access,
            ),
            province_ids=data.get(
                "province_ids",
                list(user.allowed_provinces.values_list("pk", flat=True)),
            ),
            type_ids=data.get(
                "establishment_type_ids",
                list(user.allowed_establishment_types.values_list("pk", flat=True)),
            ),
        )
        data["restrict_province_access"] = scope["restrict_province_access"]
        data["restrict_establishment_type_access"] = scope[
            "restrict_establishment_type_access"
        ]
        data["province_ids"] = [province.pk for province in scope["provinces"]]
        data["establishment_type_ids"] = [item.pk for item in scope["types"]]
    from apps.core.models import Province
    from apps.establishments.models import EstablishmentType
    for key, model, relation in (("province_ids", Province, "allowed_provinces"), ("establishment_type_ids", EstablishmentType, "allowed_establishment_types")):
        if key in data:
            objects = list(model.objects.filter(pk__in=data[key]))
            if len(objects) != len(set(data[key])):
                raise ValidationError({key: "Select known values."})
            getattr(user, relation).set(objects)
    for key in ("display_name", "position", "is_active", "restrict_checklist_access", "restrict_province_access", "restrict_establishment_type_access"):
        if key in data:
            setattr(user, key, data[key])
    if "email" in data:
        email = data["email"].strip().lower()
        if (
            get_user_model()
            .objects.filter(email__iexact=email)
            .exclude(pk=user.pk)
            .exists()
        ):
            raise ValidationError({"email": "This email address is already in use."})
        user.email = email
        # New accounts use the email as their Django username; keep them in sync
        # so admin and CLI tools show the same sign-in identifier.
        user.username = email
    if "password" in data:
        try:
            validate_password(data["password"], user)
        except DjangoValidationError as exc:
            raise ValidationError({"password": exc.messages}) from exc
        user.set_password(data["password"])
    if "group_ids" in data:
        groups = list(
            Group.objects.filter(pk__in=data["group_ids"])
        )
        if len(groups) != len(set(data["group_ids"])):
            raise ValidationError(
                {"group_ids": "Select known Mandi permission groups."}
            )
        validate_group_assignment(actor, groups)
        user.groups.set(groups)
    if "checklist_ids" in data:
        requested_ids = set(data["checklist_ids"])
        known_ids = set(
            Checklist.objects.filter(pk__in=requested_ids).values_list("pk", flat=True)
        )
        if known_ids != requested_ids:
            raise ValidationError(
                {"checklist_ids": "Select accessible, known checklists."}
            )

        if actor.restrict_checklist_access and not actor.is_superuser:
            actor_visible_ids = set(
                scope_checklists(actor, Checklist.objects.filter(pk__in=requested_ids))
                .values_list("pk", flat=True)
            )
            existing_ids = set(user.allowed_checklists.values_list("pk", flat=True))
            existing_visible_ids = set(
                scope_checklists(actor, Checklist.objects.filter(pk__in=existing_ids))
                .values_list("pk", flat=True)
            )
            # Keep pre-existing out-of-scope grants unchanged. A restricted
            # manager can edit the checklists they can access without sending
            # or accidentally dropping the employee's other assignments.
            preserved_ids = (
                existing_ids - existing_visible_ids
                if user.restrict_checklist_access
                else set()
            )
            unauthorized_ids = requested_ids - actor_visible_ids - preserved_ids
            if unauthorized_ids:
                raise ValidationError(
                    {"checklist_ids": "You can only assign checklists within your own access."}
                )
            requested_ids = (requested_ids & actor_visible_ids) | preserved_ids

        user.allowed_checklists.set(requested_ids)
    user.save()
    if access_changed:
        try:
            collection.synchronize_employee_access(actor, user, previous_scope, permitted_scope_keys(user))
        except CollectionError as exc:
            raise ValidationError({"collection": str(exc)}) from exc
    if "password" in data or not user.is_active:
        from .models import ApiSession
        ApiSession.objects.filter(user=user).delete()
        Token.objects.filter(user=user).delete()
    return user


def validate_group_assignment(actor, groups):
    if actor.is_superuser:
        return
    held = actor.get_all_permissions()
    for group in groups:
        for permission in group.permissions.select_related("content_type"):
            if f"{permission.content_type.app_label}.{permission.codename}" not in held:
                raise PermissionDenied("You cannot assign permissions you do not have.")


def scope_establishments(actor, queryset):
    queryset = queryset.filter(merged_into__isnull=True)
    # Empty selections deliberately grant no access when restrictions are enabled.
    if actor.is_superuser or not actor.has_establishment_restrictions:
        return queryset
    if actor.restrict_province_access:
        queryset = queryset.filter(province_id__in=actor.allowed_provinces.values("pk"))
    if actor.restrict_establishment_type_access:
        queryset = queryset.filter(kind_id__in=actor.allowed_establishment_types.values("pk"))
    return queryset
