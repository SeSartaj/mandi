from django.contrib import admin

from apps.core.admin import AuditFieldsAdminMixin

from .models import Checklist


@admin.register(Checklist)
class ChecklistAdmin(AuditFieldsAdminMixin, admin.ModelAdmin):
    list_display = ("code", "name", "is_test")
    search_fields = ("code", "name")

    def has_delete_permission(self, request, obj=None):
        # Checklist deletion must go through the guarded API, which also removes
        # ODK forms and linked test submissions.
        return False
