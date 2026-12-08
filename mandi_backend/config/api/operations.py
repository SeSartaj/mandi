"""Scoped coverage, work queues, exports and operating status."""
import csv
import io
from datetime import datetime

from django.db import transaction
from django.db.models import Count, Max, Q, Subquery
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.services import require
from apps.accounts.models import User
from apps.establishments.services import list_establishments, get_establishment
from apps.establishments.models import EstablishmentType
from apps.inspections.models import InspectionTarget, InspectionTask
from apps.integrations.collection import submissions
from apps.integrations.models import CollectionSubmission, WorkerStatus
from .common import paginated, validated


def year_value(request):
    class Input(serializers.Serializer):
        year = serializers.IntegerField(min_value=2000, max_value=2200, default=timezone.localdate().year)
    return validated(Input, request.query_params)["year"]


def coverage(request):
    year = year_value(request)
    qs = list_establishments(request.user, {key: request.query_params[key] for key in ("search", "kind", "province", "district") if request.query_params.get(key)})
    permitted = submissions(request.user).filter(submitted_at__gte=timezone.make_aware(datetime(year, 1, 1)), submitted_at__lt=timezone.make_aware(datetime(year + 1, 1, 1)))
    qs = qs.annotate(
        submitted=Count("collection_submissions", filter=Q(collection_submissions__pk__in=Subquery(permitted.exclude(review_status="rejected").values("pk"))), distinct=True),
        approved=Count("collection_submissions", filter=Q(collection_submissions__pk__in=Subquery(permitted.filter(review_status="approved").values("pk"))), distinct=True),
        last_visit=Max("collection_submissions__submitted_at", filter=Q(collection_submissions__pk__in=Subquery(permitted.values("pk")))),
    ).select_related("kind", "province", "district").order_by("name", "pk")
    if request.query_params.get("never_inspected") == "1":
        qs = qs.filter(submitted=0)
    return qs, year


class CoverageSerializer(serializers.Serializer):
    def to_representation(self, obj):
        target = self.context["targets"].get(obj.kind_id, 1)
        return {"id": str(obj.pk), "name": obj.name, "kind": obj.kind_id, "province": str(obj.province) if obj.province else "", "district": str(obj.district) if obj.district else "", "submitted": obj.submitted, "approved": obj.approved, "target": target, "remaining": max(0, target - obj.approved), "last_visit": obj.last_visit}


class Coverage(APIView):
    def get(self, request):
        from .common import MandiPagination
        qs, year = coverage(request)
        targets = dict(InspectionTarget.objects.filter(year=year).values_list("kind_id", "visits_per_year"))
        if request.query_params.get("export") in {"csv", "xlsx"}:
            if qs.count() > 20000:
                raise ValidationError("Narrow the report to at most 20,000 establishments before exporting.")
            rows = CoverageSerializer(qs.iterator(chunk_size=500), many=True, context={"targets": targets}).data
            columns = ["id", "name", "kind", "province", "district", "submitted", "approved", "target", "remaining", "last_visit"]
            # Neutralize spreadsheet formulas in all exported strings.
            def safe(value):
                return "'" + value if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")) else value
            if request.query_params["export"] == "xlsx":
                from openpyxl import Workbook
                workbook = Workbook(write_only=True)
                sheet = workbook.create_sheet("Coverage")
                sheet.append(columns)
                for row in rows:
                    sheet.append([safe(str(row[key]) if row[key] is not None else "") for key in columns])
                out = io.BytesIO(); workbook.save(out)
                response = HttpResponse(out.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            else:
                out = io.StringIO(); writer = csv.writer(out); writer.writerow(columns)
                writer.writerows([safe(row[key]) for key in columns] for row in rows)
                response = HttpResponse(out.getvalue(), content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = f'attachment; filename="coverage-{year}.{request.query_params["export"]}"'
            response["Cache-Control"] = "private, no-store"
            return response
        paginator = MandiPagination()
        rows = paginator.paginate_queryset(qs, request)
        return paginator.get_paginated_response(CoverageSerializer(rows, many=True, context={"targets": targets}).data)


class Targets(APIView):
    def get(self, request):
        require(request.user, "establishments.view_establishment")
        return Response(list(InspectionTarget.objects.filter(year=year_value(request)).values("id", "year", "kind_id", "visits_per_year")))

    def post(self, request):
        require(request.user, "inspections.change_inspectiontarget")
        class Input(serializers.Serializer):
            year = serializers.IntegerField(min_value=2000, max_value=2200)
            kind = serializers.PrimaryKeyRelatedField(queryset=EstablishmentType.objects.filter(is_active=True))
            visits_per_year = serializers.IntegerField(min_value=1, max_value=365)
        values = validated(Input, request.data)
        InspectionTarget.objects.update_or_create(year=values["year"], kind=values["kind"], defaults={"visits_per_year": values["visits_per_year"]})
        return Response(status=204)


class TaskSerializer(serializers.ModelSerializer):
    establishment_name = serializers.CharField(source="establishment.name", read_only=True)
    assignee_name = serializers.CharField(source="assignee.display_name", read_only=True)
    class Meta:
        model = InspectionTask
        fields = ["id", "kind", "title", "description", "establishment", "establishment_name", "submission", "assignee", "assignee_name", "due_date", "status", "resolution", "created_at", "updated_at"]
        read_only_fields = ["created_at", "updated_at"]


class Tasks(APIView):
    def get(self, request):
        require(request.user, "inspections.view_inspectiontask")
        qs = InspectionTask.objects.filter(establishment_id__in=list_establishments(request.user, {}).values("pk")).select_related("establishment", "assignee").order_by("due_date", "pk")
        if not request.user.has_perm("inspections.change_inspectiontask"):
            qs = qs.filter(assignee=request.user)
        if request.query_params.get("status"):
            qs = qs.filter(status=request.query_params["status"])
        return paginated(request, qs, TaskSerializer)

    def post(self, request):
        require(request.user, "inspections.add_inspectiontask")
        return self.save(request)

    def patch(self, request, pk):
        task = get_object_or_404(InspectionTask, pk=pk)
        get_establishment(request.user, task.establishment_id)
        if not request.user.has_perm("inspections.change_inspectiontask"):
            require(request.user, "inspections.view_inspectiontask")
            if task.assignee_id != request.user.pk or set(request.data) - {"status", "resolution"}:
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied()
        return self.save(request, task)

    @transaction.atomic
    def save(self, request, task=None):
        data = validated(TaskSerializer, request.data, partial=task is not None)
        site = data.get("establishment") or task.establishment
        get_establishment(request.user, site.pk)
        submission = data.get("submission") or (task.submission if task else None)
        if submission and (submission.establishment_id != site.pk or not submissions(request.user).filter(pk=submission.pk).exists()):
            raise ValidationError("Select a visible submission for this establishment.")
        assignee = data.get("assignee") or (task.assignee if task else None)
        if assignee and not assignee.is_active:
            raise ValidationError("Select an active employee.")
        if data.get("status", task.status if task else "open") == "resolved" and not data.get("resolution", task.resolution if task else "").strip():
            raise ValidationError("Record the resolution before closing this task.")
        if task is None:
            task = InspectionTask(created_by=request.user)
        for key, value in data.items():
            setattr(task, key, value)
        task.updated_by = request.user; task.save()
        return Response(TaskSerializer(task).data)


class Unmatched(APIView):
    def get(self, request):
        require(request.user, "integrations.review_collectionsubmission")
        from .collection import CollectionSubmissionSerializer
        return paginated(request, submissions(request.user).exclude(unresolved_entity_id=""), CollectionSubmissionSerializer)

    def post(self, request, pk):
        require(request.user, "integrations.review_collectionsubmission")
        class Input(serializers.Serializer):
            establishment_id = serializers.UUIDField()
        values = validated(Input, request.data)
        site = get_establishment(request.user, values["establishment_id"])
        with transaction.atomic():
            submission = get_object_or_404(submissions(request.user), pk=pk)
            submission = CollectionSubmission.objects.select_for_update().get(pk=submission.pk)
            if not submission.unresolved_entity_id:
                raise ValidationError("This submission has already been resolved.")
            from apps.integrations.models import EntityBinding
            # Fix the binding too, so subsequent synchronization preserves the decision.
            import uuid
            try:
                identity = uuid.UUID(submission.unresolved_entity_id)
            except ValueError:
                raise ValidationError("The upstream entity identifier is invalid; correct the source form.")
            if EntityBinding.objects.filter(establishment=site, project_id=submission.deployment.project_id).exclude(entity_uuid=identity).exists():
                raise ValidationError("This establishment already has another entity in this project; correct the source selection.")
            EntityBinding.objects.update_or_create(entity_uuid=identity, defaults={"establishment": site, "project_id": submission.deployment.project_id})
            submission.establishment = site
            submission.unresolved_entity_id = ""
            submission.establishment_snapshot = {"id": str(site.pk), "name": site.name, "kind": site.kind_id}
            submission.save()
        return Response(status=204)


class OperatingStatus(APIView):
    def get(self, request):
        require(request.user, "inspections.deploy_checklist")
        return Response(list(WorkerStatus.objects.values("name", "attempted_at", "succeeded_at", "error", "counts")))


class MergeEstablishment(APIView):
    @transaction.atomic
    def post(self, request, pk):
        from apps.establishments.models import Establishment, SourceLink
        from apps.integrations.models import EntityBinding
        from apps.accounts.security import audit
        require(request.user, "establishments.change_establishment")
        require(request.user, "establishments.change_sourcelink")
        class Input(serializers.Serializer):
            duplicate_id = serializers.UUIDField()
        values = validated(Input, request.data)
        if str(pk) == str(values["duplicate_id"]):
            raise ValidationError("Select two different establishments.")
        target = get_establishment(request.user, pk)
        duplicate = get_establishment(request.user, values["duplicate_id"])
        locked = {row.pk: row for row in Establishment.objects.select_for_update().filter(pk__in=[target.pk, duplicate.pk]).order_by("pk")}
        target, duplicate = locked[target.pk], locked[duplicate.pk]
        if target.merged_into_id or duplicate.merged_into_id or target.kind_id != duplicate.kind_id:
            raise ValidationError("Select two unmerged establishments of the same type.")
        links = SourceLink.objects.filter(establishment=duplicate)
        if links.filter(source__in=target.source_links.values("source")).exists():
            raise ValidationError("Resolve conflicting source connections before merging.")
        target_projects = EntityBinding.objects.filter(establishment=target).values("project_id")
        if EntityBinding.objects.filter(establishment=duplicate, project_id__in=target_projects).exists():
            raise ValidationError("Both records have collection entities in the same project. Reconcile those identities before merging.")
        if target.source_links.filter(is_primary=True).exists():
            links.update(is_primary=False)
        links.update(establishment=target)
        EntityBinding.objects.filter(establishment=duplicate).update(establishment=target)
        CollectionSubmission.objects.filter(establishment=duplicate).update(establishment=target)
        InspectionTask.objects.filter(establishment=duplicate).update(establishment=target)
        duplicate.merged_into = target
        duplicate.updated_by = request.user
        duplicate.save(update_fields=["merged_into", "updated_by", "updated_at"])
        audit(request.user, "establishment.merge", f"{duplicate.pk} -> {target.pk}")
        return Response({"id": str(target.pk)})
