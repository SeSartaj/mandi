"""Quality review decisions are owned by Mandi, separate from provider metadata."""

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from apps.accounts.services import require

from .models import CollectionSubmission, CollectorGrant, SubmissionReview


class ReviewConflict(APIException):
    status_code = 409
    default_detail = "This submission changed. Reload it before reviewing."


def review_payload(submission):
    return {
        "status": submission.review_status,
        "reviewed_by": submission.reviewed_by_id,
        "reviewer_name": str(submission.reviewed_by)
        if submission.reviewed_by_id
        else None,
        "reviewed_at": submission.reviewed_at,
        "notes": submission.review_notes,
        "revision": submission.review_revision,
    }


def history(submission):
    return [
        {
            "id": row.pk,
            "status": row.status,
            "reviewer_name": str(row.reviewer) if row.reviewer_id else None,
            "reviewed_at": row.created_at,
            "notes": row.notes,
            "revision": row.revision,
        }
        for row in submission.reviews.select_related("reviewer").all()
    ]


def is_submitter(actor, submission):
    system = submission.data.get("__system") or {}
    remote_id = system.get("submitterId") if isinstance(system, dict) else None
    if remote_id is None:
        remote_id = submission.data.get("_submitted_by")
    if remote_id is None:
        return False
    # Include revoked grants: revocation must not enable self-review.
    return CollectorGrant.objects.filter(
        user=actor,
        deployment__provider=submission.deployment.provider,
        deployment__project_id=submission.deployment.project_id,
        remote_id=str(remote_id),
    ).exists()


@transaction.atomic
def review_submission(actor, pk, status, notes, expected_revision, correction_assignee=None, correction_due=None):
    from .collection import submissions

    require(actor, "integrations.review_collectionsubmission")
    # Scope first, then lock just the submission (the scope query has nullable joins).
    get_object_or_404(submissions(actor), pk=pk)
    submission = CollectionSubmission.objects.select_for_update().get(pk=pk)
    get_object_or_404(submissions(actor), pk=submission.pk)
    if expected_revision != submission.review_revision:
        raise ReviewConflict()
    if is_submitter(actor, submission):
        raise PermissionDenied("You cannot review your own submission.")
    if status not in CollectionSubmission.ReviewStatus.values:
        raise ValidationError({"status": "Select a known review status."})
    notes = notes.strip()
    if status in {"needs_correction", "rejected"} and not notes:
        raise ValidationError(
            {"notes": "Explain why this submission needs correction or was rejected."}
        )
    if submission.review_status == status:
        raise ValidationError(
            {"status": "This submission already has that review status."}
        )
    from .quality import quality_warnings
    if status == "approved" and quality_warnings(submission):
        raise ValidationError({"evidence": quality_warnings(submission)})
    if correction_assignee is not None:
        from apps.accounts.models import User
        from apps.accounts.services import scope_establishments, require_checklist_access
        assignee = get_object_or_404(User, pk=correction_assignee, is_active=True)
        if submission.establishment_id and not scope_establishments(assignee, type(submission.establishment).objects.all()).filter(pk=submission.establishment_id).exists():
            raise ValidationError("The correction assignee cannot access this establishment.")
        require_checklist_access(assignee, submission.deployment.checklist_id)
        submission.correction_assignee = assignee
    submission.correction_due = correction_due if status == "needs_correction" else None
    if status != "needs_correction":
        submission.correction_assignee = None
    submission.review_status = status
    submission.review_revision += 1
    submission.reviewed_by = None if status == "pending" else actor
    submission.reviewed_at = None if status == "pending" else timezone.now()
    submission.review_notes = "" if status == "pending" else notes
    submission.save(
        update_fields=[
            "review_status",
            "review_revision",
            "reviewed_by",
            "reviewed_at",
            "review_notes",
            "correction_assignee",
            "correction_due",
        ]
    )
    SubmissionReview.objects.create(
        submission=submission,
        status=status,
        reviewer=actor,
        notes=notes,
        revision=submission.review_revision,
    )
    return submission


def review_content(data):
    # Provider review states and other server bookkeeping are not answer edits.
    ignored = {"__system", "_validation_status", "_notes", "_tags", "_status"}
    return {key: value for key, value in data.items() if key not in ignored}


@transaction.atomic
def reopen_after_correction(submission, actor, note=""):
    """A correction always needs a fresh review, even when only a file changed."""
    submission = CollectionSubmission.objects.select_for_update().get(pk=submission.pk)
    if submission.review_status == "pending":
        return submission
    submission.review_status = "pending"
    submission.review_revision += 1
    submission.reviewed_by = None
    submission.reviewed_at = None
    submission.review_notes = ""
    submission.correction_assignee = None
    submission.correction_due = None
    submission.save(
        update_fields=[
            "review_status",
            "review_revision",
            "reviewed_by",
            "reviewed_at",
            "review_notes",
            "correction_assignee",
            "correction_due",
        ]
    )
    SubmissionReview.objects.create(
        submission=submission,
        status="pending",
        reviewer=actor,
        notes=note or "Corrected in Mandi; a new quality review is required.",
        revision=submission.review_revision,
    )
    return submission


def update_synced_submission(deployment, identity, defaults):
    """Serialize imports with decisions; changed answers invalidate prior review."""
    with transaction.atomic():
        submission, created = (
            CollectionSubmission.objects.select_for_update().get_or_create(
                deployment=deployment, submission_id=identity, defaults=defaults
            )
        )
        if created:
            return submission, True
        changed = (
            review_content(submission.data) != review_content(defaults["data"])
            or submission.form_version != defaults["form_version"]
            or submission.establishment_id
            != getattr(defaults["establishment"], "pk", None)
        )
        if changed:
            submission.review_revision += 1
            if submission.review_status != "pending":
                SubmissionReview.objects.create(
                    submission=submission,
                    status="pending",
                    revision=submission.review_revision,
                    notes="Submission data changed; a new quality review is required.",
                )
            submission.review_status = "pending"
            submission.reviewed_by = None
            submission.reviewed_at = None
            submission.review_notes = ""
            # The requested correction is satisfied by the new data.
            submission.correction_assignee = None
            submission.correction_due = None
        same_establishment = submission.establishment_id == getattr(defaults["establishment"], "pk", None)
        for key, value in defaults.items():
            if key == "establishment_snapshot" and same_establishment and submission.establishment_snapshot:
                continue
            setattr(submission, key, value)
        submission.save()
        return submission, False
