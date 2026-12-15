"""Provider-neutral collection workflows; all business records live in Mandi."""

import io
from collections import defaultdict
from datetime import timedelta
from pathlib import Path
from zipfile import BadZipFile

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Count, Max, Q
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.exceptions import APIException, ValidationError

from apps.accounts.services import require, require_checklist_access, scope_checklists
from apps.inspections.models import Checklist

from .entities import ensure_dataset, establishment_for_entity, sync_entities
from .models import CollectionSubmission, CollectorGrant, FormDeployment, FormVersion
from .locking import serialized_collection_sync
from .providers import CollectionError, provider
from .submissions import form_schema
from .submissions import group_name, matches_answer_filters, _is_internal
from .xlsform import (
    XlsFormError,
    add_establishment_question,
    hide_result_notes,
    set_form_title,
)


def deployment_url(deployment):
    return provider(deployment.provider).form_url(deployment) if deployment else None


class StructureConflict(APIException):
    """The published form changed structure; an operator may force-publish it."""

    status_code = 409
    default_code = "structure_conflict"


def deploy(actor, pk, project_id=None, force=False):
    require(actor, "inspections.deploy_checklist")
    require_checklist_access(actor, pk)
    from django.shortcuts import get_object_or_404

    checklist = get_object_or_404(Checklist, pk=pk)
    if not checklist.xlsform:
        raise ValidationError("Upload an XLSForm before deploying.")
    project = str(project_id or settings.COLLECTION_PROJECT_ID)
    # ODK uses form_id as the stable identity: an existing ID updates that form,
    # while a new ID creates a separate form. Checklist code is validated for
    # ODK's form ID format in the Checklist model.
    form_id = checklist.code
    deployment = FormDeployment.objects.filter(
        checklist=checklist, provider=settings.COLLECTION_PROVIDER
    ).first()
    if deployment is not None and deployment.form_id:
        form_id = deployment.form_id
    if deployment is None:
        deployment = FormDeployment.objects.create(
            checklist=checklist,
            provider=settings.COLLECTION_PROVIDER,
            project_id=project,
            form_id=form_id,
        )
    elif deployment.project_id != project or deployment.form_id != form_id:
        if deployment.submissions.exists() or CollectorGrant.objects.filter(deployment=deployment, active=True).exists():
            raise ValidationError("Create a new checklist to change the project of a form with submissions or active collectors.")
        # Move this form to another project while preserving its remote identity.
        deployment.project_id = project
        deployment.form_id = form_id
        deployment.status = "not_deployed"
        deployment.error = ""
        deployment.entity_list = ""
        deployment.deployed_at = None
        deployment.save(
            update_fields=["project_id", "form_id", "status", "error", "entity_list", "deployed_at"]
        )
    # Atomic claim prevents two uploads from racing to publish different drafts.
    started_at = timezone.now()
    if (
        not FormDeployment.objects.filter(pk=deployment.pk)
        .filter(
            ~Q(status="deploying")
            | Q(started_at__lt=started_at - timedelta(minutes=15))
        )
        .update(status="deploying", error="", started_at=started_at)
    ):
        raise ValidationError(
            "This checklist is already deploying. Retry after it finishes."
        )
    try:
        with checklist.xlsform.open("rb") as source:
            content, _ = add_establishment_question(
                Path(checklist.xlsform.name).name, source.read()
            )
        content = hide_result_notes(content)
        content = set_form_title(content, checklist.name)
        workbook = load_workbook(io.BytesIO(content))
        sheet = workbook["settings"]
        version = timezone.now().strftime("%Y%m%d%H%M%S%f")
        for key, value in {
            "form_id": deployment.form_id,
            "version": version,
        }.items():
            col = next(
                (c.column for c in sheet[1] if c.value == key), sheet.max_column + 1
            )
            sheet.cell(1, col, key)
            sheet.cell(2, col, value)
        asset = {"content": {}}
        for name in ("survey", "choices"):
            if name in workbook:
                rows = workbook[name].iter_rows(values_only=True)
                headers = next(rows)
                asset["content"][name] = [dict(zip(headers, row)) for row in rows]
        # Select the first translated label when a workbook has no plain label column.
        for nodes in asset["content"].values():
            for node in nodes:
                if not node.get("label"):
                    node["label"] = next(
                        (
                            v
                            for k, v in node.items()
                            if isinstance(k, str) and k.startswith("label::") and v
                        ),
                        "",
                    )
        deployment.schema = form_schema(asset)
        has_establishment = any(
            node.get("name") == "establishment_id"
            for node in asset["content"].get("survey", [])
        )
        dataset = None
        if has_establishment:
            dataset = ensure_dataset(project)
            entity_list_ready = FormDeployment.objects.filter(
                provider=settings.COLLECTION_PROVIDER,
                project_id=project,
                deployed_at__isnull=False,
                entity_list=dataset,
            ).exists()
            if not entity_list_ready:
                # The first form in a project needs its initial entity list.
                # Subsequent deployments reuse that list; the entity worker
                # reconciles changes without blocking form publication.
                entity_counts = sync_entities(project, dataset)
                if entity_counts["failed"]:
                    raise CollectionError(
                        "Could not sync all establishments to the Entity List."
                    )
        output = io.BytesIO()
        workbook.save(output)
        workbook.close()
        provider(deployment.provider).deploy(
            deployment,
            output.getvalue(),
            force=force,
            dataset=dataset,
        )
        deployment.entity_list = dataset or ""
        published = FormVersion(deployment=deployment, version=version, schema=deployment.schema)
        published.xlsform.save(f"{checklist.pk}-{version}.xlsx", ContentFile(output.getvalue()), save=True)
    except (CollectionError, XlsFormError, ValueError, OSError, BadZipFile) as exc:
        FormDeployment.objects.filter(pk=deployment.pk).update(
            status="failed", error=str(exc)
        )
        if isinstance(exc, CollectionError) and getattr(
            exc, "structure_conflict", False
        ):
            raise StructureConflict(str(exc)) from exc
        raise ValidationError({"deployment": str(exc)}) from exc
    except Exception:
        FormDeployment.objects.filter(pk=deployment.pk).update(
            status="failed", error="Deployment interrupted. Check server logs."
        )
        raise
    deployment.started_at = started_at
    deployment.status = "deployed"
    deployment.error = ""
    deployment.deployed_at = timezone.now()
    deployment.save()
    return checklist


def submissions(
    actor,
    checklist_id=None,
    establishment_id=None,
    establishment_kind=None,
    search=None,
    date_from=None,
    date_to=None,
    answer_filters=None,
    submitter=None,
    review_status=None,
):
    require(actor, "integrations.view_collectionsubmission")
    qs = CollectionSubmission.objects.select_related(
        "deployment__checklist", "establishment", "reviewed_by"
    )
    from apps.accounts.services import scope_establishments
    from apps.establishments.models import Establishment
    qs = qs.filter(establishment_id__in=scope_establishments(actor, Establishment.objects.all()).values("pk")) if not actor.is_superuser and actor.has_establishment_restrictions else qs
    qs = scope_checklists(actor, qs, "deployment__checklist_id")
    if checklist_id:
        require_checklist_access(actor, checklist_id)
        qs = qs.filter(deployment__checklist_id=checklist_id)
    if establishment_id:
        qs = qs.filter(establishment_id=establishment_id)
    if establishment_kind:
        qs = qs.filter(establishment__kind_id=establishment_kind)
    if review_status:
        qs = qs.filter(review_status=review_status)
    if submitter:
        from django.db.models.fields.json import KeyTextTransform, KeyTransform

        provider_name, project_id, remote_id = submitter.split(":", 2)
        qs = qs.filter(deployment__provider=provider_name, deployment__project_id=project_id).alias(
            odk_submitter=KeyTextTransform("submitterId", KeyTransform("__system", "data")),
            legacy_submitter=KeyTextTransform("_submitted_by", "data"),
        ).filter(
            Q(odk_submitter=remote_id)
            | Q(odk_submitter__isnull=True, legacy_submitter=remote_id)
        )
    if search:
        qs = qs.filter(
            Q(establishment__name__icontains=search)
            | Q(submission_id__icontains=search)
        )
    if date_from:
        qs = qs.filter(submitted_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(submitted_at__date__lte=date_to)
    if answer_filters:
        if qs.count() > 10000:
            raise ValidationError("Narrow the date range or checklist before filtering individual answers (maximum 10,000 submissions).")
        matching = [
            obj.pk
            for obj in qs.iterator(chunk_size=250)
            if matches_answer_filters(
                obj.data, obj.deployment.schema, answer_filters
            )
        ]
        qs = qs.filter(pk__in=matching)
    return qs


def questions(actor, checklist_id):
    """Question metadata used to build one column per question in the UI."""
    require(actor, "inspections.view_checklist")
    require_checklist_access(actor, checklist_id)
    deployment = (
        FormDeployment.objects.filter(
            checklist_id=checklist_id, provider=settings.COLLECTION_PROVIDER
        )
        .exclude(schema={})
        .first()
    )
    schema = (deployment.schema if deployment else {}) or {}
    labels = schema.get("labels") or {}
    label_translations = schema.get("label_translations") or {}
    types = schema.get("types") or {}
    groups = schema.get("groups") or {}
    group_translations = schema.get("group_translations") or {}
    paths = schema.get("paths") or {}
    order = schema.get("order") or list(labels)
    choice_translations = schema.get("choice_translations") or {}
    if deployment and (not label_translations or not choice_translations):
        from .submissions import form_schema_from_xlsform

        recovered = form_schema_from_xlsform(deployment.checklist)
        label_translations = {**recovered.get("label_translations", {}), **label_translations}
        choice_translations = {**recovered.get("choice_translations", {}), **choice_translations}
        group_translations = {**recovered.get("group_translations", {}), **group_translations}
    result = []
    for name in order:
        if not name or name not in labels:
            continue
        if _is_internal(name):
            continue
        path = paths.get(name, "")
        group = group_name(path)
        result.append(
            {
                "name": name,
                "label": labels.get(name) or name,
                "label_translations": label_translations.get(name, {}),
                "type": types.get(name, ""),
                "group": groups.get(group, ""),
                "group_translations": group_translations.get(group, {}),
                "choices": [
                    {
                        "value": str(value),
                        "label": label,
                        "translations": choice_translations.get(name, {}).get(str(value), {}),
                    }
                    for value, label in (schema.get("choices", {}).get(name) or {}).items()
                ],
            }
        )
    return result


def submission_groups(actor, establishment_id, per_group=5):
    """Submissions for an establishment, grouped by checklist for detail tabs."""
    require(actor, "establishments.view_establishment")
    qs = submissions(actor, establishment_id=establishment_id)
    groups = (
        qs.values("deployment__checklist_id", "deployment__checklist__name")
        .annotate(count=Count("pk"), last_submitted_at=Max("submitted_at"))
        .order_by("deployment__checklist__name")
    )
    payload = []
    for group in groups:
        checklist_id = group["deployment__checklist_id"]
        recent = qs.filter(deployment__checklist_id=checklist_id)[:per_group]
        payload.append(
            {
                "checklist_id": checklist_id,
                "checklist_name": group["deployment__checklist__name"],
                "count": group["count"],
                "last_submitted_at": group["last_submitted_at"],
                "submissions": recent,
            }
        )
    return payload


def statistics(actor, establishment_id):
    """Inspection counters for one establishment, scoped to the actor's checklists."""
    qs = submissions(actor, establishment_id=establishment_id)
    now = timezone.localtime()
    year_start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    totals = qs.aggregate(total=Count("pk"), last=Max("submitted_at"))
    return {
        "total": totals["total"] or 0,
        "this_year": qs.filter(submitted_at__gte=year_start).count(),
        "last_submitted_at": totals["last"],
    }


def form_versions(actor, checklist_id):
    """Published versions of the checklist's deployed form."""
    require(actor, "inspections.view_checklist")
    require_checklist_access(actor, checklist_id)
    deployment = FormDeployment.objects.filter(
        checklist_id=checklist_id,
        provider=settings.COLLECTION_PROVIDER,
        status="deployed",
    ).first()
    if deployment is None:
        return []
    try:
        return provider(deployment.provider).form_versions(deployment)
    except CollectionError as exc:
        raise ValidationError({"collection": str(exc)}) from exc


@serialized_collection_sync
def sync(actor, checklist_id=None):
    require(actor, "inspections.deploy_checklist")
    qs = FormDeployment.objects.filter(Q(status="deployed") | Q(deployed_at__isnull=False))
    qs = scope_checklists(actor, qs, "checklist_id")
    if checklist_id:
        require_checklist_access(actor, checklist_id)
        qs = qs.filter(checklist_id=checklist_id)
    counts = {"fetched": 0, "created": 0, "updated": 0, "skipped": 0}
    try:
        for deployment in qs.select_related("checklist"):
            started = timezone.now()
            for remote in provider(deployment.provider).submissions(deployment):
                counts["fetched"] += 1
                if not remote.submission_id:
                    counts["skipped"] += 1
                    continue
                _submission, created, resolved = store_remote_submission(
                    deployment, remote
                )
                if not resolved:
                    counts["skipped"] += 1
                counts["created" if created else "updated"] += 1
            deployment.last_synced_at = started
            deployment.save(update_fields=["last_synced_at"])
    except CollectionError as exc:
        raise ValidationError({"collection": str(exc)}) from exc
    return counts


def store_remote_submission(deployment, remote):
    """Upsert one provider submission, returning (submission, created, resolved).

    ``resolved`` is False when the submission names an establishment entity that
    Mandi cannot resolve yet.
    """
    establishment = None
    if remote.establishment_id:
        establishment = establishment_for_entity(
            deployment.project_id, remote.establishment_id
        )
    from .reviews import update_synced_submission

    submission, created = update_synced_submission(
        deployment=deployment,
        identity=remote.submission_id,
        defaults={
            "establishment": establishment,
            "unresolved_entity_id": (remote.establishment_id or "")
            if establishment is None
            else "",
            "establishment_snapshot": (
                {
                    "id": str(establishment.pk),
                    "name": establishment.name,
                    "kind": establishment.kind_id,
                    "province": (
                        establishment.province.name if establishment.province else ""
                    ),
                    "district": (
                        establishment.district.name if establishment.district else ""
                    ),
                    "address": establishment.address,
                }
                if establishment
                else {}
            ),
            "data": remote.data,
            "submitted_at": remote.submitted_at,
            "form_version": remote.form_version,
        },
    )
    return submission, created, establishment is not None or not remote.establishment_id


@transaction.atomic
def provision(actor, user, checklist_ids, *, autosend="off", platform="android"):
    # Scoped managers may hand out collection access to their own team; Central
    # applies the employee's province/type scope as actor properties.
    from apps.accounts.services import employee_within_scope

    require(actor, "accounts.change_user")
    if not actor.is_superuser and not employee_within_scope(actor, user):
        raise ValidationError(
            "You can only give collection access to employees within your own access."
        )
    if isinstance(checklist_ids, int):
        checklist_ids = [checklist_ids]
    checklist_ids = sorted({int(checklist_id) for checklist_id in checklist_ids})
    if not checklist_ids:
        raise ValidationError("Select at least one checklist.")
    for checklist_id in checklist_ids:
        require_checklist_access(actor, checklist_id)
    user = type(user).objects.select_for_update().get(pk=user.pk)
    if not user.is_active:
        raise ValidationError(
            "Activate the employee before provisioning collection access."
        )
    deployments = list(
        FormDeployment.objects.filter(
            checklist_id__in=checklist_ids,
            provider=settings.COLLECTION_PROVIDER,
            status="deployed",
        )
        .select_related("checklist")
        .order_by("project_id", "checklist_id")
    )
    if {deployment.checklist_id for deployment in deployments} != set(checklist_ids):
        raise ValidationError("Deploy all selected checklists first.")
    for deployment in deployments:
        require_checklist_access(user, deployment.checklist_id)

    by_project = defaultdict(list)
    for deployment in deployments:
        by_project[str(deployment.project_id)].append(deployment)
    existing = CollectorGrant.objects.filter(
        user=user,
        active=True,
        deployment__project_id__in=by_project,
    ).select_related("deployment__checklist")
    existing_by_project = defaultdict(list)
    for grant in existing:
        existing_by_project[str(grant.deployment.project_id)].append(grant)

    credentials = []
    added = []
    unchanged = []
    for project_id, project_deployments in by_project.items():
        grants = existing_by_project.get(project_id, [])
        remote_ids = {grant.remote_id for grant in grants}
        if len(remote_ids) > 1:
            raise ValidationError(
                "This employee has multiple active credentials for one ODK "
                "project. Revoke them before creating new access."
            )
        granted = {grant.deployment_id: grant for grant in grants}
        new_deployments = [
            deployment
            for deployment in project_deployments
            if deployment.pk not in granted
        ]
        unchanged.extend(
            _grant_summary(grant)
            for deployment in project_deployments
            if (grant := granted.get(deployment.pk)) is not None
        )
        if not new_deployments:
            continue

        adapter = provider(project_deployments[0].provider)
        remote_id = next(iter(remote_ids), None)
        if remote_id is not None:
            assigned = []
            try:
                for deployment in new_deployments:
                    adapter.assign_scope(deployment, remote_id, user)
                for deployment in new_deployments:
                    adapter.assign_collector(deployment, remote_id)
                    assigned.append(deployment)
                created = _create_grants(user, new_deployments, remote_id)
            except Exception:
                for deployment in assigned:
                    try:
                        adapter.unassign_collector(deployment, remote_id)
                    except CollectionError:
                        pass
                raise
            added.extend(_grant_summary(grant) for grant in created)
            continue

        remote = adapter.create_collector(
            project_id, user.display_name or user.username
        )
        remote_id = remote["id"]
        assigned = []
        try:
            for deployment in new_deployments:
                adapter.assign_scope(deployment, remote_id, user)
            for deployment in new_deployments:
                adapter.assign_collector(deployment, remote_id)
                assigned.append(deployment)
            created = _create_grants(user, new_deployments, remote_id)
        except Exception:
            for deployment in assigned:
                try:
                    adapter.unassign_collector(deployment, remote_id)
                except CollectionError:
                    pass
            try:
                adapter.delete_collector(project_id, remote_id)
            except CollectionError:
                pass
            raise
        credentials.append(
            {
                "project_id": int(project_id),
                "remote_id": remote_id,
                **adapter.collector_configuration(
                    project_id, remote["token"], autosend=autosend, platform=platform
                ),
                "checklists": [_grant_summary(grant) for grant in created],
            }
        )
    return {"credentials": credentials, "added": added, "unchanged": unchanged}


def _grant_summary(grant):
    return {
        "grant_id": grant.pk,
        "checklist_id": grant.deployment.checklist_id,
        "checklist_name": grant.deployment.checklist.name,
    }


def _create_grants(user, deployments, remote_id):
    return [
        CollectorGrant.objects.create(
            user=user, deployment=deployment, remote_id=remote_id
        )
        for deployment in deployments
    ]


def revoke(actor, grant):
    require(actor, "accounts.change_user")
    require_checklist_access(actor, grant.deployment.checklist_id)
    if not grant.active:
        return
    from .web_forms import revoke_links_for_grant

    adapter = provider(grant.deployment.provider)
    revoke_links_for_grant(grant, adapter)
    shared = (
        CollectorGrant.objects.filter(
            user=grant.user,
            active=True,
            remote_id=grant.remote_id,
            deployment__project_id=grant.deployment.project_id,
        )
        .exclude(pk=grant.pk)
        .exists()
    )
    if shared:
        adapter.unassign_collector(grant.deployment, grant.remote_id)
    else:
        adapter.delete_collector(grant.deployment.project_id, grant.remote_id)
    grant.active = False
    grant.save(update_fields=["active"])
