from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count
from rest_framework.exceptions import NotFound, ValidationError

from apps.accounts.services import require, require_checklist_access, scope_checklists

from .models import Checklist


def list_checklists(actor):
    require(actor, "inspections.view_checklist")
    return (
        scope_checklists(actor, Checklist.objects.all())
        .annotate(submission_count=Count("deployments__submissions", distinct=True))
        .order_by("name")
    )


def get_checklist(actor, pk):
    require(actor, "inspections.view_checklist")
    try:
        return (
            scope_checklists(actor, Checklist.objects.all())
            .annotate(submission_count=Count("deployments__submissions", distinct=True))
            .get(pk=pk)
        )
    except Checklist.DoesNotExist as exc:
        raise NotFound("Checklist not found.") from exc


@transaction.atomic
def save_checklist(actor, data, pk=None):
    require(
        actor,
        "inspections.change_checklist" if pk else "inspections.add_checklist",
    )
    if pk:
        require_checklist_access(actor, pk)
    obj = get_checklist(actor, pk) if pk else Checklist()
    if pk and "code" in data and data["code"] != obj.code and obj.deployments.exists():
        raise ValidationError(
            {"code": "Checklist code cannot be changed after deployment; create a new checklist to use a different ODK form ID."}
        )
    if (
        pk
        and "is_test" in data
        and data["is_test"] != obj.is_test
        and obj.deployments.exists()
    ):
        raise ValidationError(
            {"is_test": "Test status cannot be changed after deployment has been attempted."}
        )
    for field in (
        "code",
        "name",
        "require_location",
        "require_photo",
        "is_test",
        "minimum_duration",
    ):
        if field in data:
            setattr(obj, field, data[field])
    if not pk:
        obj.created_by = actor
    obj.updated_by = actor
    uploaded = data.get("xlsform")
    if uploaded:
        obj.xlsform = uploaded
    elif not obj.xlsform:
        raise ValidationError({"xlsform": "Upload the XLSForm file."})
    try:
        obj.full_clean()
    except DjangoValidationError as exc:
        raise ValidationError(exc.messages) from exc
    obj.save()
    if not pk and not actor.is_superuser:
        # Keep the creator's allowlist in sync even when access is currently
        # unrestricted, so enabling checklist restrictions later retains access.
        actor.allowed_checklists.add(obj)
    return obj


@transaction.atomic
def delete_test_checklist(actor, pk):
    """Delete a test checklist and its collected data after removing it from Central."""
    require(actor, "inspections.delete_test_checklist")
    try:
        obj = Checklist.objects.select_for_update().get(pk=pk)
    except Checklist.DoesNotExist as exc:
        raise NotFound("Checklist not found.") from exc
    require_checklist_access(actor, pk)
    if not obj.is_test:
        raise ValidationError("Only checklists marked as test checklists can be deleted.")

    from apps.inspections.models import InspectionTask
    from apps.integrations.models import (
        CollectionSubmission,
        CollectorGrant,
        FormDeployment,
        FormVersion,
        SubmissionReview,
    )
    from apps.integrations.providers import CollectionError, provider

    deployments = list(
        FormDeployment.objects.select_for_update()
        .filter(checklist=obj)
        .order_by("pk")
    )
    if any(deployment.status == "deploying" for deployment in deployments):
        raise ValidationError("Wait for checklist deployment to finish before deleting it.")

    deployment_ids = [deployment.pk for deployment in deployments]
    grants = list(
        CollectorGrant.objects.filter(deployment_id__in=deployment_ids)
        .select_related("deployment")
        .order_by("pk")
    )
    adapters = {}
    for deployment in deployments:
        if deployment.status == "not_deployed" and not deployment.deployed_at:
            continue
        adapter = adapters.get(deployment.provider)
        if adapter is None:
            adapter = adapters[deployment.provider] = provider(deployment.provider)
        delete_form = getattr(adapter, "delete_form", None)
        if not callable(delete_form):
            raise ValidationError(
                {"collection": "The collection provider cannot delete deployed forms."}
            )
        try:
            delete_form(deployment)
        except CollectionError as exc:
            raise ValidationError({"collection": str(exc)}) from exc

    # Keep an app-user credential if it still has access to another checklist.
    deleted_accounts = set()
    for grant in grants:
        key = (grant.deployment.provider, grant.deployment.project_id, grant.remote_id)
        if not grant.active or key in deleted_accounts:
            continue
        still_used = CollectorGrant.objects.filter(
            active=True,
            remote_id=grant.remote_id,
            deployment__provider=grant.deployment.provider,
            deployment__project_id=grant.deployment.project_id,
        ).exclude(deployment_id__in=deployment_ids).exists()
        if not still_used:
            delete_collector = getattr(
                adapters[grant.deployment.provider], "delete_collector", None
            )
            if not callable(delete_collector):
                raise ValidationError(
                    {"collection": "The collection provider cannot revoke this collector."}
                )
            try:
                delete_collector(grant.deployment.project_id, grant.remote_id)
            except CollectionError as exc:
                raise ValidationError({"collection": str(exc)}) from exc
            deleted_accounts.add(key)

    submissions = CollectionSubmission.objects.filter(deployment_id__in=deployment_ids)
    # Tasks remain useful records; remove only their link to deleted test evidence.
    InspectionTask.objects.filter(submission__in=submissions).update(submission=None)
    SubmissionReview.objects.filter(submission__in=submissions).delete()

    stored_files = []
    if obj.xlsform:
        stored_files.append((obj.xlsform.storage, obj.xlsform.name))
    versions = FormVersion.objects.filter(deployment_id__in=deployment_ids)
    stored_files.extend(
        (version.xlsform.storage, version.xlsform.name)
        for version in versions
        if version.xlsform
    )
    FormVersion.objects.filter(deployment_id__in=deployment_ids).delete()
    submissions.delete()
    CollectorGrant.objects.filter(deployment_id__in=deployment_ids).delete()
    FormDeployment.objects.filter(pk__in=deployment_ids).delete()
    obj.delete()

    if stored_files:
        transaction.on_commit(lambda: _remove_stored_files(stored_files))


def _remove_stored_files(stored_files):
    import logging

    logger = logging.getLogger(__name__)
    for storage, name in stored_files:
        try:
            storage.delete(name)
        except Exception:
            logger.exception("Could not remove deleted test checklist file %s", name)


def deploy_checklist(actor, pk, project_id=None, force=False):
    """Deploy through the configured collection provider."""
    from apps.integrations.collection import deploy

    return deploy(actor, pk, project_id, force=force)
