import json
import math
from urllib.parse import urlsplit

from apps.accounts.services import require, scope_checklists
from apps.integrations import collection, odk, web_forms
from apps.integrations.models import CollectionSubmission, CollectorCredential, CollectorGrant, WebFormLink, WebFormPortal
from apps.integrations.providers import CollectionError, provider
from apps.integrations.submissions import (
    INSPECTION_FINDINGS_GATE,
    extract_scores,
    form_schema_from_xlsform,
    point_accuracies,
    submission_answers,
    submission_findings,
)
from apps.integrations.submissions import flatten_answers as flatten
from apps.integrations.submission_activity import entry_metadata, submission_activity
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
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


def _media_version(obj):
    """Cache key for uploads: changes whenever the submission is republished.

    A corrected submission keeps its attachment URLs, so the browser would keep
    showing the replaced image. The version identifier (which Mandi renews on
    every correction) makes the URL change with the content.
    """
    data = obj.data if isinstance(obj.data, dict) else {}
    meta = data.get("meta")
    instance = str(meta.get("instanceID") or "") if isinstance(meta, dict) else ""
    if not instance:
        instance = str(data.get("instanceID") or "")
    if instance:
        return instance.removeprefix("uuid:")
    return str(int(obj.synced_at.timestamp())) if obj.synced_at else "0"


class CollectionSubmissionSerializer(serializers.Serializer):
    def __init__(self, *args, with_corrections=False, **kwargs):
        self.with_corrections = with_corrections
        self.schemas = {}
        super().__init__(*args, **kwargs)

    def version_and_schema(self, obj):
        key = (obj.deployment_id, obj.form_version)
        if key in self.schemas:
            return self.schemas[key]

        deployment = obj.deployment
        version = deployment.versions.filter(version=obj.form_version).first() if obj.form_version else None
        schema = (version.schema if version else (deployment.schema if not obj.form_version else {})) or {}
        translation_keys = ("label_translations", "choice_translations", "group_translations")
        if version and any(name not in schema for name in translation_keys):
            # Recover translations from this submission's published workbook.
            recovered = form_schema_from_xlsform(version)
            schema = {**recovered, **schema}
            for name in translation_keys:
                schema[name] = {**(recovered.get(name) or {}), **(schema.get(name) or {})}
        self.schemas[key] = version, schema
        return version, schema

    def to_representation(self, obj):
        from apps.integrations.reviews import review_payload
        from apps.integrations.quality import quality_warnings
        from apps.integrations.corrections import correction_history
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
        media_version = _media_version(obj)
        for item in attachments:
            item["url"] = (
                f"/collection-submissions/{obj.pk}/attachments/{item['index']}/"
                f"?v={media_version}"
            )
        display_data = {**data, "_attachments": obj.data.get("_attachments", [])}
        version, schema = self.version_and_schema(obj)
        answers = submission_answers(display_data, schema)
        findings = submission_findings(obj.data, schema, attachments)
        findings_answer = obj.data.get(INSPECTION_FINDINGS_GATE)
        media_urls = {item["index"]: item["url"] for item in attachments}
        accuracies = point_accuracies(obj.data)
        for answer in answers:
            accuracy = accuracies.get(answer["name"])
            if accuracy is not None:
                answer["accuracy"] = accuracy
        for entry in (*answers, *findings):
            for media in entry.get("media", []):
                media["url"] = media_urls[media["index"]]
        return {
            "review": review_payload(obj),
            "quality_warnings": quality_warnings(obj),            "id": obj.pk,
            "submission_id": obj.submission_id,
            "asset_uid": obj.deployment.form_id,
            "provider": obj.deployment.provider,
            "checklist_id": checklist.pk,
            "checklist_name": checklist.name,
            "submitted_by": submitter_name,
            "form_version": obj.form_version,
            "historical_schema_available": version is not None,
            "unresolved_entity_id": obj.unresolved_entity_id,
            "correction_assignee": obj.correction_assignee_id,
            "correction_due": obj.correction_due,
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
            "scores": extract_scores(data, schema),
            "answers": answers,
            "findings": findings,
            "findings_reported": findings_answer == "yes" if findings_answer in ("yes", "no") else None,
            "attachments": attachments,
            **({"corrections": correction_history(obj, schema)} if self.with_corrections else {}),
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
            from django.db.models import F
            field = "duration_seconds" if ordering.lstrip("-") == "duration" else "score_percent"
            expression = F(field).desc(nulls_last=True) if ordering.startswith("-") else F(field).asc(nulls_last=True)
            qs = qs.order_by(expression, "pk")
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
                get_object_or_404(collection.submissions(request.user), pk=pk),
                with_corrections=True,
            ).data
        )


class CollectionSubmissionActivity(APIView):
    def get(self, request, pk):
        submission = get_object_or_404(collection.submissions(request.user), pk=pk)
        return Response(submission_activity(submission))


class CollectorCredentialQr(APIView):
    def post(self, request, pk, credential_id):
        require(request.user, "accounts.change_user")

        class Input(serializers.Serializer):
            autosend = serializers.ChoiceField(choices=odk.AUTOSEND_MODES, default="off")
            platform = serializers.ChoiceField(
                choices=odk.COLLECT_PLATFORMS, default="android"
            )

        values = validated(Input, request.data)
        credential = get_object_or_404(
            CollectorCredential.objects.select_related("user"),
            pk=credential_id,
            user_id=pk,
        )
        try:
            result = collection.reissue_credential(
                request.user,
                credential,
                autosend=values["autosend"],
                platform=values["platform"],
            )
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc
        response = Response(result)
        response["Cache-Control"] = "no-store"
        return response


class CollectorAccess(APIView):
    def get(self, request, pk):
        from django.contrib.auth import get_user_model
        from django.db import transaction
        from apps.accounts.services import scope_employees

        require(request.user, "accounts.change_user")
        with transaction.atomic():
            user = get_object_or_404(scope_employees(
                request.user, get_user_model().objects.select_for_update()
            ), pk=pk)
            credentials = list(collection.active_credentials(user).order_by("project_id", "pk"))
            grants = CollectorGrant.objects.filter(user=user, active=True)
            visible = scope_checklists(request.user, grants, "deployment__checklist_id").select_related("deployment__checklist")
            by_credential = {}
            for grant in visible.order_by("deployment__checklist__name"):
                key = (grant.deployment.provider, grant.deployment.project_id, grant.remote_id)
                by_credential.setdefault(key, []).append(collection._grant_summary(grant))
            results = []
            for credential in credentials:
                key = (credential.provider, credential.project_id, credential.remote_id)
                checklists = by_credential.get(key, [])
                count = grants.filter(deployment__provider=credential.provider, deployment__project_id=credential.project_id, remote_id=credential.remote_id).count()
                results.append({
                    "credential_id": credential.pk,
                    "project_id": int(credential.project_id),
                    "remote_id": credential.remote_id,
                    "checklists": checklists,
                    "can_revoke": len(checklists) == count,
                })
        return Response(results)

    def post(self, request, pk):
        from django.contrib.auth import get_user_model

        class Input(serializers.Serializer):
            checklist_ids = serializers.ListField(
                child=serializers.IntegerField(min_value=1),
                required=False,
                default=list,
            )
            checklist_id = serializers.IntegerField(min_value=1, required=False)
            autosend = serializers.ChoiceField(choices=odk.AUTOSEND_MODES, default="off")
            platform = serializers.ChoiceField(
                choices=odk.COLLECT_PLATFORMS, default="android"
            )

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
                collection.provision(
                    request.user,
                    user,
                    checklist_ids,
                    autosend=values["autosend"],
                    platform=values["platform"],
                ),
                status=201,
            )
            response["Cache-Control"] = "no-store"
            return response
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc

    def delete(self, request, pk):
        require(request.user, "accounts.change_user")

        class Input(serializers.Serializer):
            grant_id = serializers.IntegerField(min_value=1, required=False)
            credential_id = serializers.IntegerField(min_value=1, required=False)

        values = validated(Input, request.data)
        if ("grant_id" in values) == ("credential_id" in values):
            raise ValidationError("Select one checklist assignment or credential to revoke.")
        try:
            if "grant_id" in values:
                grant = get_object_or_404(CollectorGrant.objects.select_related("deployment"), pk=values["grant_id"], user_id=pk)
                collection.revoke(request.user, grant)
            else:
                credential = get_object_or_404(CollectorCredential.objects.select_related("user"), pk=values["credential_id"], user_id=pk)
                collection.revoke_credential(request.user, credential)
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc
        return Response(status=204)


class EmployeeWebFormLinks(APIView):
    def _grants(self, request, pk, checklist_ids=None):
        grants = scope_checklists(
            request.user,
            CollectorGrant.objects.filter(user_id=pk, active=True),
            "deployment__checklist_id",
        ).select_related("deployment__checklist")
        if checklist_ids is not None:
            grants = grants.filter(deployment__checklist_id__in=checklist_ids)
        return grants.order_by(
            "deployment__project_id", "deployment__checklist__name"
        )

    def _entries(self, user_id, grants):
        grants = list(grants)
        links = {
            link.deployment_id: link
            for link in WebFormLink.objects.filter(
                user_id=user_id,
                active=True,
                deployment_id__in=[grant.deployment_id for grant in grants],
            )
        }
        return [
            web_forms.link_entry(grant.deployment, links.get(grant.deployment_id))
            for grant in grants
        ]

    def get(self, request, pk):
        require(request.user, "accounts.change_user")
        response = Response(self._entries(pk, self._grants(request, pk)))
        response["Cache-Control"] = "no-store"
        return response

    def post(self, request, pk):
        from apps.accounts.services import employee_within_scope
        from django.contrib.auth import get_user_model

        require(request.user, "accounts.change_user")

        class Input(serializers.Serializer):
            checklist_ids = serializers.ListField(
                child=serializers.IntegerField(min_value=1),
                required=False,
                default=list,
            )
            checklist_id = serializers.IntegerField(min_value=1, required=False)

        values = validated(Input, request.data)
        checklist_ids = sorted(
            set(
                values.get("checklist_ids")
                or ([values["checklist_id"]] if values.get("checklist_id") else [])
            )
        )
        if not checklist_ids:
            raise ValidationError({"checklist_ids": "Select at least one checklist."})
        user = get_object_or_404(get_user_model(), pk=pk)
        if not user.is_active:
            raise ValidationError("Activate the employee before creating web form links.")
        if not request.user.is_superuser and not employee_within_scope(
            request.user, user
        ):
            raise ValidationError(
                "You can only give collection access to employees within your own access."
            )
        grants = list(self._grants(request, pk, checklist_ids))
        granted = {grant.deployment.checklist_id for grant in grants}
        missing = [checklist_id for checklist_id in checklist_ids if checklist_id not in granted]
        if missing:
            raise ValidationError(
                {
                    "checklist_ids": (
                        "Grant ODK access to this employee for the selected "
                        "checklists before creating web form links."
                    )
                }
            )
        try:
            for grant in grants:
                web_forms.ensure_link(user, grant.deployment)
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc
        response = Response(self._entries(pk, grants))
        response["Cache-Control"] = "no-store"
        return response


class EmployeeWebFormPortal(APIView):
    def get(self, request, pk):
        from apps.accounts.services import employee_within_scope
        from django.contrib.auth import get_user_model

        require(request.user, "accounts.change_user")
        user = get_object_or_404(get_user_model(), pk=pk)
        if not request.user.is_superuser and not employee_within_scope(
            request.user, user
        ):
            raise ValidationError(
                "You can only manage collection access for employees within your own access."
            )
        grants = scope_checklists(
            request.user,
            CollectorGrant.objects.filter(user_id=pk, active=True),
            "deployment__checklist_id",
        )
        count = grants.count()
        if not count or not user.is_active:
            response = Response({"url": None, "qr": None, "checklist_count": count})
        else:
            portal = web_forms.ensure_portal(user)
            response = Response(
                {**web_forms.portal_link_entry(portal), "checklist_count": count}
            )
        response["Cache-Control"] = "no-store"
        return response


class WebFormPortalDetail(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request, token):
        portal = get_object_or_404(
            WebFormPortal.objects.select_related("user").filter(
                active=True, user__is_active=True
            ),
            token=token,
        )
        response = Response(web_forms.portal_data(portal.user))
        response["Cache-Control"] = "no-store"
        return response


class WebFormManifest(APIView):
    """Installable PWA manifest for the currently open web form link."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        candidate = (request.query_params.get("start") or "").strip()
        if not candidate:
            referer = request.headers.get("Referer", "")
            if referer:
                parsed = urlsplit(referer)
                if parsed.netloc.lower() == request.get_host().lower():
                    candidate = parsed.path + (
                        f"?{parsed.query}" if parsed.query else ""
                    )
        if (
            not candidate.startswith("/f/")
            or "//" in candidate
            or ".." in candidate
            or "\r" in candidate
            or "\n" in candidate
            or len(candidate) > 2048
        ):
            candidate = "/f/"
        name = (request.query_params.get("name") or "ODK Web Forms").strip()[:80]
        response = Response(
            {
                "name": name or "ODK Web Forms",
                "short_name": "ODK Web Forms",
                "description": "Offline-capable ODK web form",
                "start_url": candidate,
                "scope": "/f/",
                "display": "standalone",
                "orientation": "any",
                "background_color": "#ffffff",
                "theme_color": "#3e9fcc",
                "icons": [
                    {
                        "src": "/f/icon-192.png",
                        "sizes": "192x192",
                        "type": "image/png",
                        "purpose": "any",
                    },
                    {
                        "src": "/f/icon-512.png",
                        "sizes": "512x512",
                        "type": "image/png",
                        "purpose": "any",
                    },
                ],
            },
            content_type="application/manifest+json",
        )
        response["Cache-Control"] = "no-store"
        return response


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
        # The URL carries a version key, so a cached copy is always the right one.
        response["Cache-Control"] = "private, max-age=31536000, immutable"
        return response


class CollectionCorrectionAttachment(APIView):
    """A file as it was before a correction replaced it (kept by Central)."""

    def get(self, request, pk, correction_pk, filename):
        import mimetypes
        import re

        from django.http import StreamingHttpResponse
        from django.utils.http import content_disposition_header
        from rest_framework.exceptions import NotFound

        if not re.fullmatch(r"[^/\\]+", filename) or ".." in filename:
            raise NotFound("Attachment not found.")
        obj = get_object_or_404(collection.submissions(request.user), pk=pk)
        correction = get_object_or_404(obj.corrections, pk=correction_pk)
        if not correction.previous_version:
            raise NotFound("This correction has no previous file.")
        try:
            upstream = provider(obj.deployment.provider).open_attachment(
                obj.deployment,
                obj.submission_id,
                filename,
                version=correction.previous_version,
            )
        except CollectionError as exc:
            raise ValidationError(str(exc)) from exc
        mimetype = mimetypes.guess_type(filename)[0]
        response = StreamingHttpResponse(
            _attachment_chunks(upstream),
            content_type=mimetype or "application/octet-stream",
        )
        response["Content-Disposition"] = content_disposition_header(True, filename)
        response["X-Content-Type-Options"] = "nosniff"
        # A published version never changes, so the file can be cached for good.
        response["Cache-Control"] = "private, max-age=31536000, immutable"
        return response


class SubmissionReviewInput(serializers.Serializer):
    status = serializers.ChoiceField(choices=CollectionSubmission.ReviewStatus.choices)
    notes = serializers.CharField(max_length=5000, allow_blank=True, default="")
    expected_revision = serializers.IntegerField(min_value=0)
    correction_assignee = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    correction_due = serializers.DateField(required=False, allow_null=True)


class CollectionSubmissionReview(APIView):
    def get(self, request, pk):
        from apps.integrations.reviews import history
        submission = get_object_or_404(collection.submissions(request.user), pk=pk)
        return Response(history(submission))

    def post(self, request, pk):
        from apps.integrations.reviews import review_submission
        submission = review_submission(request.user, pk, **validated(SubmissionReviewInput, request.data))
        return Response(CollectionSubmissionSerializer(submission).data)


def _correction_payload(data):
    """Accept JSON or multipart; multipart carries ``changes`` as a JSON string."""
    changes = data.get("changes") or {}
    if isinstance(changes, str):
        if not changes.strip():
            changes = {}
        else:
            try:
                changes = json.loads(changes)
            except ValueError as exc:
                raise ValidationError({"changes": "Send changes as a JSON object."}) from exc
    if not isinstance(changes, dict):
        raise ValidationError({"changes": "Send changes as a JSON object."})
    return {
        "changes": {str(key): value for key, value in changes.items()},
        "note": str(data.get("note") or ""),
        "expected_version": str(data.get("expected_version") or ""),
    }


class CollectionSubmissionCorrection(APIView):
    def get(self, request, pk):
        from apps.integrations.corrections import correction_form

        return Response(correction_form(request.user, pk))

    def post(self, request, pk):
        from apps.integrations.corrections import apply_correction

        files = {
            key[len("file.") :]: value
            for key, value in request.FILES.items()
            if key.startswith("file.")
        }
        submission, correction = apply_correction(
            request.user, pk, files=files, **_correction_payload(request.data)
        )
        payload = CollectionSubmissionSerializer(submission, with_corrections=True).data
        payload["correction"] = {
            "id": correction.pk,
            "previous_version": correction.previous_version,
            "new_version": correction.new_version,
            "changes": correction.changes,
            "replaced_files": correction.replaced_files,
            "recalculated_fields": correction.recalculated_fields,
        }
        return Response(payload)
