from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import User
from .admin_auth import MfaAdminAuthenticationForm

admin.site.login_form = MfaAdminAuthenticationForm


@admin.register(User)
class AccountAdmin(UserAdmin):
    fieldsets = UserAdmin.fieldsets + (
        ("Employee", {"fields": ("display_name", "position")}),
        (
            "Checklist access",
            {"fields": ("restrict_checklist_access", "allowed_checklists")},
        ),
    )

    def get_readonly_fields(self, request, obj=None):
        fields = super().get_readonly_fields(request, obj)
        if not request.user.is_superuser:
            fields += (
                "restrict_province_access",
                "allowed_provinces",
                "restrict_establishment_type_access",
                "allowed_establishment_types",
            )
        return fields

    def has_change_permission(self, request, obj=None):
        if (
            not request.user.is_superuser
            and request.user.has_establishment_restrictions
        ):
            return False
        return super().has_change_permission(request, obj)

    def has_add_permission(self, request):
        if (
            not request.user.is_superuser
            and request.user.has_establishment_restrictions
        ):
            return False
        return super().has_add_permission(request)

    add_fieldsets = UserAdmin.add_fieldsets + (
        ("Roles", {"fields": ("groups",)}),
        ("Employee", {"fields": ("display_name", "position")}),
        (
            "Checklist access",
            {"fields": ("restrict_checklist_access", "allowed_checklists")},
        ),
    )
    fieldsets += (
        (
            "Establishment access",
            {
                "fields": (
                    "restrict_province_access",
                    "allowed_provinces",
                    "restrict_establishment_type_access",
                    "allowed_establishment_types",
                )
            },
        ),
    )
    add_fieldsets += (
        (
            "Establishment access",
            {
                "fields": (
                    "restrict_province_access",
                    "allowed_provinces",
                    "restrict_establishment_type_access",
                    "allowed_establishment_types",
                )
            },
        ),
    )
    filter_horizontal = UserAdmin.filter_horizontal + (
        "allowed_checklists",
        "allowed_provinces",
        "allowed_establishment_types",
    )
    list_display = (
        "username",
        "display_name",
        "position",
        "is_staff",
        "is_active",
        "restrict_checklist_access",
        "is_superuser",
    )
    list_filter = UserAdmin.list_filter + ("groups",)
    search_fields = ("username", "display_name", "position", "email")


# Local admin changes cannot synchronize remote ODK permissions. Direct access
# changes must go through Mandi's employee service while a credential is active.
from django.contrib.auth.forms import UserChangeForm
from django.core.exceptions import ValidationError


class ManagedUserChangeForm(UserChangeForm):
    def clean(self):
        values = super().clean()
        access_fields = {
            "is_active",
            "groups",
            "restrict_checklist_access",
            "allowed_checklists",
            "restrict_province_access",
            "restrict_establishment_type_access",
            "allowed_provinces",
            "allowed_establishment_types",
        }
        if self.instance.pk and access_fields.intersection(self.changed_data):
            from apps.integrations.models import CollectorCredential, CollectorGrant

            if CollectorCredential.objects.filter(user=self.instance, active=True).exists() or CollectorGrant.objects.filter(user=self.instance, active=True).exists():
                raise ValidationError(
                    "Use the Mandi employee access page to synchronize changes with ODK Collect."
                )
        return values


AccountAdmin.form = ManagedUserChangeForm
