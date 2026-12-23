from django.contrib import admin
from apps.establishments.admin import ReadOnlyAdmin

from .models import CollectionSubmission, CollectorCredential, CollectorGrant, FormDeployment
from .models import ProvinceMapping, DistrictMapping
from apps.core.admin import AuditFieldsAdminMixin


class MappingReviewFilter(admin.SimpleListFilter):
    title = "review status"
    parameter_name = "review"

    def lookups(self, request, model_admin):
        return [("pending", "Needs review"), ("mapped", "Mapped")]

    def queryset(self, request, queryset):
        field = "province" if queryset.model is ProvinceMapping else "district"
        if self.value() in {"pending", "mapped"}:
            return queryset.filter(**{field + "__isnull": self.value() == "pending"})
        return queryset


class LocationMappingAdmin(AuditFieldsAdminMixin, admin.ModelAdmin):
    readonly_fields = ("source", "external_id", "external_name", "external_key", "suggested_locations", "created_at", "updated_at", "created_by", "updated_by")
    search_fields = ("external_id", "external_name")
    list_filter = ("source", MappingReviewFilter)

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    @admin.display(description="Suggested catalog locations (verify before selecting)")
    def suggested_locations(self, obj):
        from .locations import suggestions
        return "; ".join(f"{row.pk}: {row.name} ({row.code})" for row in suggestions(obj)) or "No exact match; review the catalog."


@admin.register(ProvinceMapping)
class ProvinceMappingAdmin(LocationMappingAdmin):
    list_display = ("source", "external_id", "external_name", "province", "updated_by")
    list_select_related = ("source", "province", "updated_by")
    autocomplete_fields = ("province",)


@admin.register(DistrictMapping)
class DistrictMappingAdmin(LocationMappingAdmin):
    list_display = ("source", "external_id", "external_name", "external_province", "district", "updated_by")
    list_select_related = ("source", "external_province__province", "district", "updated_by")
    readonly_fields = LocationMappingAdmin.readonly_fields + ("external_province",)
    autocomplete_fields = ("district",)


@admin.register(FormDeployment)
class FormDeploymentAdmin(ReadOnlyAdmin):
    list_display = ("checklist", "provider", "project_id", "form_id", "status", "deployed_at")
    list_filter = ("provider", "status")
    search_fields = ("checklist__name", "form_id", "project_id")
    list_select_related = ("checklist",)


@admin.register(CollectionSubmission)
class CollectionSubmissionAdmin(ReadOnlyAdmin):
    def get_queryset(self, request):
        from .collection import submissions
        return submissions(request.user)

    list_display = ("establishment", "deployment", "submitted_at", "submission_id")
    list_filter = ("deployment__provider", "deployment__checklist")
    search_fields = ("establishment__name", "submission_id")
    date_hierarchy = "submitted_at"
    list_select_related = ("establishment", "deployment")


@admin.register(CollectorGrant)
class CollectorGrantAdmin(ReadOnlyAdmin):
    list_display = ("user", "deployment", "active", "created_at")
    list_filter = ("active",)
    search_fields = ("user__username", "remote_id")
    list_select_related = ("user", "deployment")


@admin.register(CollectorCredential)
class CollectorCredentialAdmin(ReadOnlyAdmin):
    list_display = ("user", "project_id", "remote_id", "active", "created_at")
    list_filter = ("provider", "active")
    search_fields = ("user__username", "remote_id", "project_id")
    list_select_related = ("user",)
