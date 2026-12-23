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
from django.utils.dateparse import parse_datetime
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.exceptions import APIException, ValidationError

from apps.accounts.services import require, require_checklist_access, scope_checklists
from apps.inspections.models import Checklist

from .entities import ensure_dataset, establishment_for_entity, sync_entities
from .models import CollectionSubmission, CollectorCredential, CollectorGrant, FormDeployment, FormVersion, WebFormLink
from .locking import serialized_collection_sync
from .providers import CollectionError, provider
from .submissions import form_schema, form_schema_from_xlsform
from .submissions import group_name, matches_answer_filters, _is_internal
from .xlsform import (
    XlsFormError,
    add_establishment_question,
    hide_result_notes,
    set_form_title,
)


def deployment_url(deployment):
    return provider(deployment.provider).form_url(deployment) if deployment else None


def _replace_checklist_xlsform(checklist, content, filename):
    """Keep the editable workbook aligned after restoring a published version."""
    previous_name = checklist.xlsform.name if checklist.xlsform else ""
    checklist.xlsform.save(filename, ContentFile(content), save=True)
    if previous_name and previous_name != checklist.xlsform.name:
        try:
            checklist.xlsform.storage.delete(previous_name)
        except Exception:
            import logging

            logging.getLogger(__name__).exception(
                "Could not remove replaced checklist XLSForm %s", previous_name
            )


class StructureConflict(APIException):
    """The published form changed structure; an operator may force-publish it."""

    status_code = 409
    default_code = "structure_conflict"


def deploy(actor, pk, project_id=None, force=False, source_version=None):
    require(actor, "inspections.deploy_checklist")
    require_checklist_access(actor, pk)
    from django.shortcuts import get_object_or_404

    checklist = get_object_or_404(Checklist, pk=pk)
    if not checklist.xlsform:
        raise ValidationError("Upload an XLSForm before deploying.")
    # ODK uses form_id as the stable identity: an existing ID updates that form,
    # while a new ID creates a separate form. Checklist code is validated for
    # ODK's form ID format in the Checklist model.
    form_id = checklist.code
    deployment = FormDeployment.objects.filter(
        checklist=checklist, provider=settings.COLLECTION_PROVIDER
    ).first()
    project = str(project_id or settings.COLLECTION_PROJECT_ID)
    if source_version is not None and deployment is not None:
        project = deployment.project_id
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
        if source_version is None:
            with checklist.xlsform.open("rb") as source:
                original_name = Path(checklist.xlsform.name).name
                source_content = source.read()
        else:
            original_name = f"{checklist.code}-{source_version}.xlsx"
            source_content = provider(deployment.provider).form_version_xlsform(
                deployment, source_version
            )
        content, _ = add_establishment_question(original_name, source_content)
        content = hide_result_notes(content)
        content = set_form_title(content, checklist.name)
        workbook = load_workbook(io.BytesIO(content))
        sheet = workbook["settings"]
        version = started_at.strftime("%Y%m%d%H%M%S%f")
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
        if source_version is not None:
            _replace_checklist_xlsform(
                checklist,
                output.getvalue(),
                f"{checklist.code}-restored.xlsx",
            )
        deployment.entity_list = dataset or ""
        published = FormVersion(deployment=deployment, version=version, schema=deployment.schema)
        published.xlsform.save(f"{checklist.pk}-{version}.xlsx", ContentFile(output.getvalue()), save=True)
    except (CollectionError, XlsFormError, ValueError, OSError, BadZipFile) as exc:
        structure_conflict = isinstance(exc, CollectionError) and getattr(
            exc, "structure_conflict", False
        )
        if source_version is not None and structure_conflict:
            # A rejected draft has not changed the live form. Keep the original
            # attempt identity so confirming a forced restore retries the same target.
            FormDeployment.objects.filter(pk=deployment.pk, started_at=started_at).update(
                status=deployment.status, error=deployment.error, started_at=deployment.started_at
            )
        else:
            FormDeployment.objects.filter(pk=deployment.pk, started_at=started_at).update(
                status="failed", error=str(exc)
            )
        if structure_conflict:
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


def undo_deployment(actor, checklist_id, *, force=False):
    """Restore the previous published form, or discard a failed draft.

    Discard a failed draft without republishing the current live form. Only
    roll back a publication when it matches the failed attempt's version.
    """
    require(actor, "inspections.deploy_checklist")
    require_checklist_access(actor, checklist_id)
    try:
        checklist = Checklist.objects.get(pk=checklist_id)
    except Checklist.DoesNotExist as exc:
        from rest_framework.exceptions import NotFound

        raise NotFound("Checklist not found.") from exc
    deployment = FormDeployment.objects.filter(
        checklist=checklist, provider=settings.COLLECTION_PROVIDER
    ).first()
    if deployment is None or deployment.status not in {"failed", "deployed"}:
        raise ValidationError("Only a failed or deployed checklist can be undone.")

    adapter = provider(deployment.provider)
    try:
        versions = adapter.form_versions(deployment)
    except CollectionError as exc:
        if not getattr(adapter, "_missing", lambda _exc: False)(exc):
            raise ValidationError({"deployment": str(exc)}) from exc
        versions = []

    if deployment.status == "failed" and not versions:
        if (
            deployment.deployed_at
            or deployment.versions.exists()
            or deployment.submissions.exists()
            or CollectorGrant.objects.filter(deployment=deployment, active=True).exists()
        ):
            raise ValidationError(
                "No published version was found in Central, but Mandi has prior deployment records or active collectors. Check the form in Central before undoing."
            )
        started_at = timezone.now()
        claimed = FormDeployment.objects.filter(
            pk=deployment.pk, status="failed", started_at=deployment.started_at
        ).update(status="deploying", error="", started_at=started_at)
        if not claimed:
            raise ValidationError("This checklist is already changing. Try again shortly.")
        try:
            adapter.delete_form(deployment)
        except CollectionError as exc:
            FormDeployment.objects.filter(pk=deployment.pk).update(
                status="failed", error=str(exc)
            )
            raise ValidationError({"deployment": str(exc)}) from exc
        FormDeployment.objects.filter(pk=deployment.pk).update(
            status="not_deployed",
            error="",
            deployed_at=None,
            schema={},
            started_at=started_at,
        )
        return checklist

    if not versions:
        raise ValidationError("ODK Central has no published version to restore.")

    latest_version = str(versions[0].get("version") or "")
    if deployment.status == "failed":
        saved_version = deployment.versions.filter(version=latest_version).order_by("-published_at").first()
        attempted_version = (
            deployment.started_at.strftime("%Y%m%d%H%M%S%f")
            if deployment.started_at else None
        )
        if latest_version != attempted_version:
            started_at = timezone.now()
            claimed = FormDeployment.objects.filter(
                pk=deployment.pk, status="failed", started_at=deployment.started_at
            ).update(status="deploying", error="", started_at=started_at)
            if not claimed:
                raise ValidationError(
                    "This checklist is already changing. Try again shortly."
                )
            try:
                adapter.discard_draft(deployment)
                restored_content = None
                if saved_version and saved_version.xlsform:
                    try:
                        with saved_version.xlsform.open("rb") as source:
                            restored_content = source.read()
                    except OSError:
                        pass
                if restored_content is None:
                    restored_content = adapter.form_version_xlsform(deployment, latest_version)
                _replace_checklist_xlsform(
                    checklist,
                    restored_content,
                    f"{checklist.code}-restored.xlsx",
                )
                restored_schema = (
                    (saved_version.schema if saved_version else {})
                    or form_schema_from_xlsform(checklist)
                    or deployment.schema
                )
            except CollectionError as exc:
                FormDeployment.objects.filter(pk=deployment.pk).update(
                    status="failed", error=str(exc)
                )
                raise ValidationError({"deployment": str(exc)}) from exc
            except Exception as exc:
                FormDeployment.objects.filter(pk=deployment.pk).update(
                    status="failed", error="Could not restore the saved XLSForm."
                )
                raise ValidationError(
                    {"deployment": "Could not restore the saved XLSForm."}
                ) from exc
            published_at = parse_datetime(str(versions[0].get("published_at") or ""))
            updates = {"status": "deployed", "error": ""}
            updates["schema"] = restored_schema
            if published_at is not None:
                updates["deployed_at"] = published_at
            FormDeployment.objects.filter(pk=deployment.pk).update(**updates)
            return checklist

    if len(versions) < 2:
        raise ValidationError(
            "There is no previous published version to restore. The current version may already be live."
        )

    previous_version = str(versions[1].get("version") or "")
    return deploy(
        actor,
        checklist_id,
        force=force,
        source_version=previous_version,
    )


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


def _credential_for_grant(grant):
    credential, _ = CollectorCredential.objects.get_or_create(
        provider=grant.deployment.provider,
        project_id=grant.deployment.project_id,
        remote_id=grant.remote_id,
        defaults={"user_id": grant.user_id},
    )
    if credential.user_id != grant.user_id or not credential.active:
        raise ValidationError("The employee's Central credential is inconsistent with its checklist assignments.")
    return credential


def active_credentials(user):
    """Include pre-existing grants and credentials with no current assignments."""
    credentials = CollectorCredential.objects.filter(user=user, active=True)
    known = {
        (credential.provider, credential.project_id, credential.remote_id)
        for credential in credentials
    }
    for grant in CollectorGrant.objects.filter(user=user, active=True).select_related("deployment"):
        key = (grant.deployment.provider, grant.deployment.project_id, grant.remote_id)
        if key not in known:
            _credential_for_grant(grant)
            known.add(key)
    return CollectorCredential.objects.filter(user=user, active=True)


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
        deployment__provider=settings.COLLECTION_PROVIDER,
        deployment__project_id__in=by_project,
    ).select_related("deployment__checklist")
    existing_by_project = defaultdict(list)
    for grant in existing:
        existing_by_project[str(grant.deployment.project_id)].append(grant)
    project_credentials = defaultdict(list)
    for credential in active_credentials(user).filter(
        provider=settings.COLLECTION_PROVIDER, project_id__in=by_project
    ):
        project_credentials[str(credential.project_id)].append(credential)

    credentials = []
    added = []
    unchanged = []
    undo = []
    try:
        for project_id, project_deployments in by_project.items():
            grants = existing_by_project.get(project_id, [])
            project_accounts = project_credentials[project_id]
            if len(project_accounts) > 1:
                raise ValidationError(
                    "This employee has multiple active credentials for one ODK "
                    "project. Retire the unused credentials before adding access."
                )
            granted = {grant.deployment_id: grant for grant in grants}
            new_deployments = [
                deployment for deployment in project_deployments if deployment.pk not in granted
            ]
            unchanged.extend(
                _grant_summary(grant)
                for deployment in project_deployments
                if (grant := granted.get(deployment.pk)) is not None
            )
            if not new_deployments:
                continue

            adapter = provider(project_deployments[0].provider)
            remote = None
            if project_accounts:
                remote_id = project_accounts[0].remote_id
            else:
                remote = adapter.create_collector(project_id, user.display_name or user.username)
                remote_id = remote["id"]
                undo.append((adapter.delete_collector, project_id, remote_id))
                CollectorCredential.objects.create(
                    user=user, provider=project_deployments[0].provider,
                    project_id=project_id, remote_id=remote_id,
                )

            for deployment in new_deployments:
                adapter.assign_scope(deployment, remote_id, user)
            for deployment in new_deployments:
                if remote is None:
                    # New users can be deleted on failure; existing users must
                    # remain connected and only these new assignments are undone.
                    undo.append((adapter.unassign_collector, deployment, remote_id))
                adapter.assign_collector(deployment, remote_id)
            created = _create_grants(user, new_deployments, remote_id)
            if remote is None:
                added.extend(_grant_summary(grant) for grant in created)
            else:
                credentials.append({
                    "project_id": int(project_id),
                    "remote_id": remote_id,
                    **adapter.collector_configuration(
                        project_id, remote["token"], autosend=autosend, platform=platform
                    ),
                    "checklists": [_grant_summary(grant) for grant in created],
                })
    except Exception as exc:
        rollback_failed = False
        for operation, *args in reversed(undo):
            try:
                operation(*args)
            except CollectionError:
                rollback_failed = True
        if rollback_failed:
            raise CollectionError("Could not confirm cleanup of incomplete ODK assignments. Check this employee's Central access before retrying.") from exc
        raise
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


@transaction.atomic
def revoke(actor, grant):
    """Remove a checklist assignment while retaining the project's App User."""
    require(actor, "accounts.change_user")
    require_checklist_access(actor, grant.deployment.checklist_id)
    from apps.accounts.services import employee_within_scope
    user = type(grant.user).objects.select_for_update().get(pk=grant.user_id)
    if not actor.is_superuser and not employee_within_scope(actor, user):
        raise ValidationError("You can only manage collection access for employees within your own access.")
    grant.refresh_from_db()
    if not grant.active:
        return
    _credential_for_grant(grant)
    _unassign_grant(grant)


def _unassign_grant(grant):
    from .web_forms import revoke_links_for_grant

    adapter = provider(grant.deployment.provider)
    revoke_links_for_grant(grant, adapter)
    adapter.unassign_collector(grant.deployment, grant.remote_id)
    grant.active = False
    grant.save(update_fields=["active"])


@transaction.atomic
def revoke_credential(actor, credential):
    """Invalidate an App User only on an explicit credential revocation."""
    require(actor, "accounts.change_user")
    from apps.accounts.services import employee_within_scope
    from .web_forms import revoke_links_for_grant

    user = type(credential.user).objects.select_for_update().get(pk=credential.user_id)
    if not actor.is_superuser and not employee_within_scope(actor, user):
        raise ValidationError("You can only manage collection access for employees within your own access.")
    credential.refresh_from_db()
    if not credential.active:
        return
    grants = list(CollectorGrant.objects.filter(
        user=user, active=True, remote_id=credential.remote_id,
        deployment__provider=credential.provider, deployment__project_id=credential.project_id,
    ).select_related("deployment"))
    for grant in grants:
        require_checklist_access(actor, grant.deployment.checklist_id)
    adapter = provider(credential.provider)
    for grant in grants:
        revoke_links_for_grant(grant, adapter)
    adapter.delete_collector(credential.project_id, credential.remote_id)
    CollectorGrant.objects.filter(pk__in=[grant.pk for grant in grants]).update(active=False)
    credential.active = False
    credential.save(update_fields=["active"])


@transaction.atomic
def reissue_credential(actor, credential, *, autosend="off", platform="android"):
    """Replace the Central App User behind a credential and return a new QR."""
    require(actor, "accounts.change_user")
    from apps.accounts.services import employee_within_scope

    user = type(credential.user).objects.select_for_update().get(pk=credential.user_id)
    if not actor.is_superuser and not employee_within_scope(actor, user):
        raise ValidationError("You can only manage collection access for employees within your own access.")
    credential.refresh_from_db()
    if not credential.active:
        raise ValidationError("This ODK credential has been revoked.")
    if not user.is_active:
        raise ValidationError(
            "Activate the employee before creating collection access."
        )
    grants = list(CollectorGrant.objects.filter(
        user=user, active=True, remote_id=credential.remote_id,
        deployment__provider=credential.provider,
        deployment__project_id=credential.project_id,
    ).select_related("deployment__checklist"))
    for grant in grants:
        require_checklist_access(actor, grant.deployment.checklist_id)
    adapter = provider(credential.provider)
    old_remote_id = credential.remote_id
    remote = adapter.create_collector(
        credential.project_id, user.display_name or user.username
    )
    new_remote_id = str(remote["id"])
    undo = [(adapter.delete_collector, credential.project_id, new_remote_id)]
    try:
        for grant in grants:
            adapter.assign_scope(grant.deployment, new_remote_id, user)
        for grant in grants:
            undo.append((adapter.unassign_collector, grant.deployment, new_remote_id))
            adapter.assign_collector(grant.deployment, new_remote_id)
        adapter.delete_collector(credential.project_id, old_remote_id)
        if grants:
            CollectorGrant.objects.filter(
                pk__in=[grant.pk for grant in grants]
            ).update(remote_id=new_remote_id)
        credential.remote_id = new_remote_id
        credential.save(update_fields=["remote_id"])
    except Exception as exc:
        rollback_failed = False
        for operation, *args in reversed(undo):
            try:
                operation(*args)
            except CollectionError:
                rollback_failed = True
        if rollback_failed:
            raise CollectionError(
                "Could not confirm cleanup of the replaced ODK credential. Check "
                "this employee's Central access before retrying."
            ) from exc
        raise
    return {
        "project_id": int(credential.project_id),
        "remote_id": new_remote_id,
        **adapter.collector_configuration(
            credential.project_id, remote["token"], autosend=autosend, platform=platform
        ),
        "checklists": [_grant_summary(grant) for grant in grants],
    }


def synchronize_employee_access(actor, user, previous_scope, current_scope):
    """Update active assignments and actor properties without rotating credentials.

    Called after validating and saving the employee within a local transaction.
    Compensate completed remote changes if the update fails.
    """
    from .web_forms import revoke_links_for_grant

    grants = list(CollectorGrant.objects.filter(user=user, active=True).select_related("deployment"))
    allowed = set(user.allowed_checklists.values_list("pk", flat=True)) if user.restrict_checklist_access and not user.is_superuser else None
    removed = [grant for grant in grants if allowed is not None and grant.deployment.checklist_id not in allowed]
    for grant in removed:
        require_checklist_access(actor, grant.deployment.checklist_id)
    retained = [grant for grant in grants if grant not in removed]
    active_credentials(user)  # Preserve identities even if the last form is removed.
    undo = []
    try:
        if previous_scope != current_scope:
            seen = set()
            for grant in retained:
                deployment = grant.deployment
                key = (deployment.provider, deployment.project_id, grant.remote_id, deployment.entity_list)
                if key in seen:
                    continue
                seen.add(key)
                adapter = provider(deployment.provider)
                undo.append((adapter.assign_scope_keys, deployment, grant.remote_id, previous_scope))
                adapter.assign_scope_keys(deployment, grant.remote_id, current_scope)
            links = WebFormLink.objects.filter(
                user=user, active=True, deployment_id__in=[grant.deployment_id for grant in retained]
            ).select_related("deployment")
            for link in links:
                adapter = provider(link.deployment.provider)
                undo.append((adapter.assign_public_link_scope_keys, link.deployment, link.remote_id, previous_scope))
                if adapter.assign_public_link_scope_keys(link.deployment, link.remote_id, current_scope) is False:
                    # The remote link was already deleted. The employee's portal
                    # can recreate it using the updated scope on the next visit.
                    link.active = False
                    link.save(update_fields=["active", "updated_at"])
        for grant in removed:
            adapter = provider(grant.deployment.provider)
            undo.append((adapter.assign_collector, grant.deployment, grant.remote_id))
            adapter.unassign_collector(grant.deployment, grant.remote_id)
        for grant in removed:
            revoke_links_for_grant(grant, provider(grant.deployment.provider))
            grant.active = False
            grant.save(update_fields=["active"])
    except CollectionError as exc:
        rollback_failed = False
        for operation, *args in reversed(undo):
            try:
                operation(*args)
            except CollectionError:
                rollback_failed = True
        if rollback_failed:
            raise CollectionError("The access update failed and Central could not confirm restoration of the previous permissions. Check the employee's access in Central before continuing.") from exc
        raise
