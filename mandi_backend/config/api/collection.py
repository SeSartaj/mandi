import math

from apps.accounts.services import require, scope_checklists
from apps.integrations import collection, odk
from apps.integrations.models import CollectionSubmission, CollectorGrant
from apps.integrations.providers import CollectionError, provider
from apps.integrations.submissions import extract_scores, point_accuracies, submission_answers
from apps.integrations.submissions import flatten_answers as flatten
from apps.integrations.submission_activity import entry_metadata, submission_activity
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .common import MandiPagination, paginated, validated
from .serializers import SubmissionFilters


def _attachment_chunks(response):
    """Close the upstream connection when streaming finishes or is interrupted."""
    try:
        yield from response.iter_content(chunk_size=8192)
    finally:
        response.close()


def _project_directory():
    """Best-effort project names for employee screens.

    Missing Central connectivity must not make the employee page unusable; the
    UI falls back to the project ID when names are unavailable.
    """
    try:
        return [
            {
                "id": int(project["id"]),
                "name": project.get("name") or f"Project {project['id']}",
                "archived": bool(project.get("archived")),
            }
            for project in odk.list_projects()
        ]
    except (CollectionError, KeyError, TypeError, ValueError):
        return None


class CollectionProjects(APIView):
    def get(self, request):
        require(request.user, "accounts.view_user")
        directory = _project_directory()
        if directory is None:
            return Response(
                {
                    "available": False,
                    "projects": [],
                    "error": "Project names are temporarily unavailable.",
                }
            )
        return Response({"available": True, "projects": directory, "error": ""})


class CollectionSubmissionSerializer(serializers.Serializer):
    def to_representation(self, obj):
        from apps.integrations.reviews import review_payload
        checklist = obj.deployment.checklist
        system = obj.data.get("__system") or {}
        system = system if isinstance(system, dict) else {}
        submitter_id = system.get("submitterId")
        if submitter_id is None:
            submitter_id = obj.data.get("_submitted_by")
        submitter_name = system.get("submitterName") or (str(submitter_id) if submitter_id is not None else None)
        data = flatten(obj.data)
        from apps.integrations.submissions import submission_attachments

        attachments = submission_attachments(obj.data)
        for item in attachments:
            item["url"] = (
                f"/collection-submissions/{obj.pk}/attachments/{item['index']}/"
            )
        display_data = {**data, "_attachments": obj.data.get("_attachments", [])}
        answers = submission_answers(display_data, obj.deployment.schema)
        accuracies = point_accuracies(obj.data)
        for answer in answers:
            accuracy = accuracies.get(answer["name"])
            if accuracy is not None:
                answer["accuracy"] = accuracy
            for media in answer.get("media", []):
                media["url"] = (
                    f"/collection-submissions/{obj.pk}/attachments/{media['index']}/"
                )
        return {
            "review": review_payload(obj),
            "id": obj.pk,
            "submission_id": obj.submission_id,
            "asset_uid": obj.deployment.form_id,
            "provider": obj.deployment.provider,
            "checklist_id": checklist.pk,
            "checklist_name": checklist.name,
            "submitted_by": submitter_name,
            "form_version": obj.form_version,
            "establishment_id": str(obj.establishment_id) if obj.establishment_id else None,
            "establishment_name": (
                obj.establishment_snapshot.get("name")
                or (obj.establishment.name if obj.establishment else None)
            ),
            "establishment_kind": (
                obj.establishment_snapshot.get("kind")
                or (obj.establishment.kind_id if obj.establishment else None)
            ),
            "submitted_at": obj.submitted_at,
            "entry": entry_metadata(obj.data),
            "scores": extract_scores(data),
            "answers": answers,
            "attachments": attachments,
            "form_url": collection.deployment_url(obj.deployment),
            "data": obj.data,
        }


class CollectionSync(APIView):
    def post(self, request):
        class Input(serializers.Serializer):
            checklist_id = serializers.IntegerField(min_value=1, required=False)
            establishment_id = serializers.UUIDField(required=False)

        values = validated(Input, request.data)
        return Response(collection.sync(request.user, values.get("checklist_id")))


class EntitySync(APIView):
    def post(self, request):
        require(request.user, "inspections.deploy_checklist")
        from apps.integrations.entities import sync_entities

        class Input(serializers.Serializer):
            project_id = serializers.IntegerField(min_value=1, required=False)
            dataset = serializers.CharField(max_length=100, required=False)

        values = validated(Input, request.data)
        try:
            return Response(
                sync_entities(
                    project_id=values.get("project_id"),
                    name=values.get("dataset"),
                )
            )
        except CollectionError as exc:
            raise ValidationError({"collection": str(exc)}) from exc


class CollectionSubmissions(APIView):
    def get(self, request, pk=None, establishment_pk=None):
        filters = validated(
            SubmissionFilters,
            {k: v for k, v in request.query_params.items() if v != ""},
        )
        answer_filters = {
            key[len("answer.") :]: value
            for key, value in request.query_params.items()
            if key.startswith("answer.") and value != ""
        }
        qs = collection.submissions(
            request.user,
            pk or filters.get("checklist_id"),
            establishment_pk or filters.get("establishment_id"),
            filters.get("establishment_kind"),
            filters.get("search"),
            filters.get("date_from"),
            filters.get("date_to"),
            answer_filters=answer_filters,
            submitter=filters.get("submitter"),
            review_status=filters.get("review_status"),
        )
        ordering = filters.get("ordering")
        if ordering:
            scored = []
            missing = []
            for submission_id, data in qs.values_list("pk", "data").iterator():
                value = (
                    entry_metadata(data)["duration_seconds"]
                    if ordering.lstrip("-") == "duration"
                    else extract_scores(flatten(data))["percent"]
                )
                if value is None or not math.isfinite(value):
                    missing.append(submission_id)
                else:
                    scored.append((submission_id, value))
            scored.sort(key=lambda item: item[1], reverse=ordering.startswith("-"))
            ordered_ids = [item[0] for item in scored] + missing
            paginator = MandiPagination()
            page_ids = paginator.paginate_queryset(ordered_ids, request)
            objects = qs.filter(pk__in=page_ids).in_bulk()
            return paginator.get_paginated_response(
                CollectionSubmissionSerializer([objects[pk] for pk in page_ids if pk in objects], many=True).data
            )
        return paginated(request, qs, CollectionSubmissionSerializer)


class SubmissionUsers(APIView):
    def get(self, request):
        from django.db.models.fields.json import KeyTextTransform, KeyTransform

        identities = collection.submissions(request.user).order_by().annotate(
            odk_id=KeyTextTransform("submitterId", KeyTransform("__system", "data")),
            odk_name=KeyTextTransform("submitterName", KeyTransform("__system", "data")),
            legacy_id=KeyTextTransform("_submitted_by", "data"),
        ).values_list("deployment__provider", "deployment__project_id", "odk_id", "odk_name", "legacy_id").distinct()
        submitters = {}
        for provider_name, project_id, odk_id, name, legacy_id in identities:
            remote_id = odk_id if odk_id is not None else legacy_id
            if provider_name and project_id and remote_id:
                key = f"{provider_name}:{project_id}:{remote_id}"
                submitters[key] = name or submitters.get(key) or remote_id
        return Response({
            "submitters": [
                {"id": key, "name": name}
                for key, name in sorted(submitters.items(), key=lambda item: (item[1].casefold(), item[0]))
            ],
        })


class ChecklistQuestions(APIView):
    def get(self, request, pk):
        return Response(collection.questions(request.user, pk))


class EstablishmentSubmissionGroups(APIView):
    def get(self, request, establishment_pk):
        from apps.establishments.services import get_establishment

        get_establishment(request.user, establishment_pk)
        groups = collection.submission_groups(request.user, establishment_pk)
        for group in groups:
            group["submissions"] = CollectionSubmissionSerializer(
                group["submissions"], many=True
            ).data
        return Response(groups)


class CollectionSubmissionDetail(APIView):
    def get(self, request, pk):
        return Response(
            CollectionSubmissionSerializer(
                get_object_or_404(collection.submissions(request.user), pk=pk)
            ).data
        )


class CollectionSubmissionActivity(APIView):
    def get(self, request, pk):
        submission = get_object_or_404(collection.submissions(request.user), pk=pk)
        return Response(submission_activity(submission))


class CollectorAccess(APIView):
    def get(self, request, pk):
        require(request.user, "accounts.change_user")
        grants = scope_checklists(
            request.user,
            CollectorGrant.objects.filter(user_id=pk, active=True),
            "deployment__checklist_id",
        ).select_related("deployment__checklist")
        grouped = {}
        for grant in grants.order_by(
            "deployment__project_id", "deployment__checklist__name"
        ):
            project_id = str(grant.deployment.project_id)
            key = (project_id, grant.remote_id)
            credential = grouped.setdefault(
                key,
                {
                    "project_id": int(project_id),
                    "remote_id": grant.remote_id,
                    "checklists": [],
                },
            )
            credential["checklists"].append(
                {
                    "grant_id": grant.pk,
                    "checklist_id": grant.deployment.checklist_id,
                    "checklist_name": grant.deployment.checklist.name,
                }
            )
        return Response(list(grouped.values()))

    def post(self, request, pk):
        from django.contrib.auth import get_user_model

        class Input(serializers.Serializer):
            checklist_ids = serializers.ListField(
                child=serializers.IntegerField(min_value=1),
                required=False,
                default=list,
            )
            checklist_id = serializers.IntegerField(min_value=1, required=False)

        values = validated(Input, request.data)
        checklist_ids = values.get("checklist_ids") or (
            [values["checklist_id"]] if values.get("checklist_id") else []
        )
        if not checklist_ids:
            raise ValidationError(
                {"checklist_ids": "Select at least one checklist."}
            )
        user = get_object_or_404(get_user_model(), pk=pk)
        try:
            response = Response(
                collection.provision(request.user, user, checklist_ids),
                status=201,
            )
            response["Cache-Control"] = "no-store"
            return response
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc

    def delete(self, request, pk):
        require(request.user, "accounts.change_user")

        class Input(serializers.Serializer):
            grant_id = serializers.IntegerField(min_value=1)

        values = validated(Input, request.data)
        grant = get_object_or_404(
            CollectorGrant.objects.select_related("deployment"),
            pk=values["grant_id"],
            user_id=pk,
        )
        try:
            collection.revoke(request.user, grant)
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc
        return Response(status=204)


class CollectionAttachment(APIView):
    def get(self, request, pk, index):
        from apps.integrations.submissions import submission_attachments
        from django.http import StreamingHttpResponse
        from django.utils.http import content_disposition_header

        obj = get_object_or_404(collection.submissions(request.user), pk=pk)
        attachments = submission_attachments(obj.data)
        if index >= len(attachments):
            from rest_framework.exceptions import NotFound

            raise NotFound("Attachment not found.")
        attachment = attachments[index]
        try:
            upstream = provider(obj.deployment.provider).open_attachment(
                obj.deployment, obj.submission_id, attachment["filename"]
            )
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc
        response = StreamingHttpResponse(
            _attachment_chunks(upstream),
            content_type=attachment["mimetype"] or "application/octet-stream",
        )
        response["Content-Disposition"] = content_disposition_header(
            True, attachment["basename"]
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response


class SubmissionReviewInput(serializers.Serializer):
    status = serializers.ChoiceField(choices=CollectionSubmission.ReviewStatus.choices)
    notes = serializers.CharField(max_length=5000, allow_blank=True, default="")
    expected_revision = serializers.IntegerField(min_value=0)


class CollectionSubmissionReview(APIView):
    def get(self, request, pk):
        from apps.integrations.reviews import history
        submission = get_object_or_404(collection.submissions(request.user), pk=pk)
        return Response(history(submission))

    def post(self, request, pk):
        from apps.integrations.reviews import review_submission
        submission = review_submission(request.user, pk, **validated(SubmissionReviewInput, request.data))
        return Response(CollectionSubmissionSerializer(submission).data)
