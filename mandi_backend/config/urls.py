from django.contrib import admin
from django.conf import settings
from django.conf.urls.static import static
from django.urls import path
from django.http import JsonResponse
from . import api
from .api.establishments import EstablishmentDistrictOptions, EstablishmentsMap, NearbyEstablishments, RegistryCatalog, RegistryImport, RegistryRefresh, RegistryOwnership, RegistrySyncStatus, RegistrySystems, RegistrySystemSync, RegistrySystemFullSync
from .schema import Schema
from .api.checklists import ChecklistDownload
from .api.accounts import EmployeeDetail, AccessOptions, GroupManagement
from .api.dashboard import DashboardEmployeeActivity, DashboardSummary
from .api.collection import CollectionSubmissionReview, CollectionSubmissionCorrection, CollectionSync, CollectionSubmissions, CollectionSubmissionDetail, CollectionSubmissionActivity, CollectorAccess, CollectorCredentialQr, EmployeeWebFormLinks, EmployeeWebFormPortal, WebFormManifest, WebFormPortalDetail, CollectionAttachment, CollectionCorrectionAttachment, CollectionProjects, EntitySync, ChecklistQuestions, EstablishmentSubmissionGroups, SubmissionUsers


def health(request):
    from django.db import connection
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception:
        return JsonResponse({"status": "unavailable"}, status=503)
    return JsonResponse({"status": "ok", "service": "mandi"})


from .api.security import Security, AuditLog
from .api.operations import Coverage, Targets, Tasks, Unmatched, OperatingStatus, MergeEstablishment

urlpatterns = [
    path("api/v1/establishments/<uuid:pk>/merge/", MergeEstablishment.as_view()),
    path("api/v1/reports/coverage/", Coverage.as_view()),
    path("api/v1/inspection-targets/", Targets.as_view()),
    path("api/v1/tasks/", Tasks.as_view()),
    path("api/v1/tasks/<int:pk>/", Tasks.as_view()),
    path("api/v1/unmatched-submissions/", Unmatched.as_view()),
    path("api/v1/unmatched-submissions/<int:pk>/", Unmatched.as_view()),
    path("api/v1/operations/status/", OperatingStatus.as_view()),
    path("api/v1/auth/security/", Security.as_view()),
    path("api/v1/audit/", AuditLog.as_view()),
    path("api/v1/access-options/", AccessOptions.as_view()),
    path("api/v1/group-management/", GroupManagement.as_view()),
    path("api/v1/group-management/<int:pk>/", GroupManagement.as_view()),
    path("api/v1/dashboard/summary/", DashboardSummary.as_view()),
    path("api/v1/dashboard/employee-activity/", DashboardEmployeeActivity.as_view()),
    path("api/v1/establishments/nearby/", NearbyEstablishments.as_view()),
    path("api/v1/establishments/map/", EstablishmentsMap.as_view()),
    path("api/v1/establishments/district-options/", EstablishmentDistrictOptions.as_view()),
    path("api/v1/registry/sync/", RegistrySyncStatus.as_view()),
    path("api/v1/registry/systems/", RegistrySystems.as_view()),
    path("api/v1/registry/systems/<str:code>/sync/", RegistrySystemSync.as_view()),
    path("api/v1/registry/systems/<str:code>/full-sync/", RegistrySystemFullSync.as_view()),
    path("api/v1/registry/", RegistryCatalog.as_view()),
    path("api/v1/registry/import/", RegistryImport.as_view()),
    path("api/v1/establishments/<uuid:pk>/refresh/", RegistryRefresh.as_view()),
    path("api/v1/establishments/<uuid:pk>/ownership/", RegistryOwnership.as_view()),
    path("admin/", admin.site.urls),
    path("api/v1/checklists/<int:pk>/download/", ChecklistDownload.as_view()),
    path("api/v1/employees/<int:pk>/", EmployeeDetail.as_view()),
    path("api/v1/employees/<int:pk>/collection-access/", CollectorAccess.as_view()),
    path("api/v1/employees/<int:pk>/collection-access/<int:credential_id>/qr/", CollectorCredentialQr.as_view()),
    path("api/v1/employees/<int:pk>/web-form-links/", EmployeeWebFormLinks.as_view()),
    path("api/v1/employees/<int:pk>/web-form-portal/", EmployeeWebFormPortal.as_view()),
    path("api/v1/web-form-portal/<str:token>/", WebFormPortalDetail.as_view()),
    path("api/v1/web-form-manifest/", WebFormManifest.as_view()),
    path("api/v1/collection/projects/", CollectionProjects.as_view()),
    path("api/v1/integrations/collection/sync/", CollectionSync.as_view()),
    path("api/v1/integrations/entities/sync/", EntitySync.as_view()),
    path("api/v1/odk/projects/", api.OdkProjects.as_view()),
    path("api/v1/odk/projects/<int:project_id>/", api.OdkProjectDetail.as_view()),
    path("api/v1/integrations/establishments.csv", api.EstablishmentsCsv.as_view()),
    path("api/v1/checklists/<int:pk>/collection-submissions/", CollectionSubmissions.as_view()),
    path("api/v1/checklists/<int:pk>/questions/", ChecklistQuestions.as_view()),
    path("api/v1/submissions/", CollectionSubmissions.as_view()),
    path("api/v1/submissions/users/", SubmissionUsers.as_view()),
    path("api/v1/checklists/<int:pk>/versions/", api.ChecklistVersions.as_view()),
    path("api/v1/establishments/<uuid:establishment_pk>/collection-submissions/", CollectionSubmissions.as_view()),
    path("api/v1/establishments/<uuid:establishment_pk>/collection-groups/", EstablishmentSubmissionGroups.as_view()),
    path("api/v1/collection-submissions/<int:pk>/attachments/<int:index>/", CollectionAttachment.as_view()),
    path("api/v1/collection-submissions/<int:pk>/", CollectionSubmissionDetail.as_view()),
    path("api/v1/collection-submissions/<int:pk>/reviews/", CollectionSubmissionReview.as_view()),
    path(
        "api/v1/collection-submissions/<int:pk>/corrections/",
        CollectionSubmissionCorrection.as_view(),
    ),
    path(
        "api/v1/collection-submissions/<int:pk>/corrections/<int:correction_pk>/attachments/<str:filename>/",
        CollectionCorrectionAttachment.as_view(),
    ),
    path("api/v1/collection-submissions/<int:pk>/activity/", CollectionSubmissionActivity.as_view()),
    path("api/health/", health),
    path("api/v1/schema/", Schema.as_view()),
]
for route, view in [
    ("auth/login/", api.Login),
    ("auth/me/", api.Me),
    ("auth/logout/", api.Logout),
    ("employees/", api.Employees),
    ("permission-groups/", api.PermissionGroups),
    ("establishments/", api.Establishments),
    ("establishments/<uuid:pk>/", api.EstablishmentDetail),
    ("establishment-types/", api.EstablishmentTypes),
    ("establishment-types/<slug:code>/", api.EstablishmentTypeDetail),
    ("establishments/<uuid:pk>/sources/<str:source>/", api.SourceConnection),
    ("sources/<str:source>/", api.SourceSearch),
    ("sources/<str:source>/document/", api.SourceDocument),
    ("integrations/establishment-choices/", api.Choices),
    ("checklists/", api.Checklists),
    ("checklists/metadata/", api.ChecklistMetadata),
    ("checklists/<int:pk>/", api.ChecklistDetail),
    ("checklists/<int:pk>/deploy/", api.ChecklistDeploy),
    ("checklists/<int:pk>/undo-deployment/", api.ChecklistUndoDeployment),
]:
    urlpatterns.append(path("api/v1/" + route, view.as_view()))

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
