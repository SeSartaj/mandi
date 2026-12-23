from django.db import models
from django.core.exceptions import ValidationError

from apps.core.models import BaseModel

from apps.establishments.models import Establishment
from apps.inspections.models import Checklist


class LocationMapping(BaseModel):
    source = models.ForeignKey("establishments.ExternalSystem", on_delete=models.PROTECT)
    external_id = models.CharField(max_length=200, blank=True)
    external_name = models.CharField(max_length=200, blank=True)
    external_key = models.CharField(max_length=240, editable=False)

    class Meta:
        abstract = True

    def __str__(self):
        return f"{self.source_id}: {self.external_name or self.external_id}"


class ProvinceMapping(LocationMapping):
    province = models.ForeignKey(
        "core.Province", null=True, blank=True, on_delete=models.PROTECT,
        help_text="Leave empty until this external province has been reviewed.",
    )

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "external_key"], name="external_province_mapping_unique")]

    def clean(self):
        super().clean()
        if self.province_id and (not self.province.is_active or not self.province.country.is_active):
            raise ValidationError({"province": "Select an active province in an active country."})
        if self.pk and self.district_mappings.filter(district__isnull=False).exclude(district__province_id=self.province_id).exists():
            raise ValidationError({"province": "Clear or correct the district mappings before changing this province."})


class DistrictMapping(LocationMapping):
    external_province = models.ForeignKey(
        ProvinceMapping, null=True, blank=True, on_delete=models.PROTECT,
        related_name="district_mappings",
    )
    district = models.ForeignKey(
        "core.District", null=True, blank=True, on_delete=models.PROTECT,
        help_text="Select a district belonging to the mapped province.",
    )

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "external_key"], name="external_district_mapping_unique")]

    def clean(self):
        super().clean()
        parent = self.external_province
        if parent and parent.source_id != self.source_id:
            raise ValidationError({"external_province": "The province mapping must belong to the same source."})
        if self.district_id and (not parent or parent.province_id != self.district.province_id):
            raise ValidationError({"district": "Review the province first, then select a district within it."})
        if self.district_id and not self.district.is_active:
            raise ValidationError({"district": "Select an active district."})


class FormDeployment(models.Model):
    """A checklist can be deployed to different providers without changing its identity."""

    checklist = models.ForeignKey(
        Checklist, on_delete=models.PROTECT, related_name="deployments"
    )
    provider = models.CharField(max_length=50, default="odk")
    project_id = models.CharField(max_length=100)
    form_id = models.CharField(max_length=200)
    status = models.CharField(max_length=30, default="not_deployed")
    error = models.TextField(blank=True)
    deployed_at = models.DateTimeField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    schema = models.JSONField(default=dict)
    entity_list = models.CharField(max_length=100, blank=True)
    last_synced_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "project_id", "form_id"],
                name="collection_remote_form_unique",
            ),
            models.UniqueConstraint(
                fields=["checklist", "provider"],
                name="collection_checklist_provider_unique",
            ),
        ]


class CollectionSubmission(models.Model):
    class ReviewStatus(models.TextChoices):
        PENDING = "pending", "Pending review"
        APPROVED = "approved", "Approved"
        NEEDS_CORRECTION = "needs_correction", "Needs correction"
        REJECTED = "rejected", "Rejected"

    review_status = models.CharField(max_length=20, choices=ReviewStatus.choices, default=ReviewStatus.PENDING, db_index=True)
    reviewed_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="reviewed_submissions")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_notes = models.TextField(blank=True)
    review_revision = models.PositiveIntegerField(default=0)

    deployment = models.ForeignKey(
        FormDeployment, on_delete=models.PROTECT, related_name="submissions"
    )
    submission_id = models.CharField(max_length=200)
    establishment = models.ForeignKey(
        Establishment,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="collection_submissions",
    )
    submitted_at = models.DateTimeField(null=True)
    form_version = models.CharField(max_length=100, blank=True)
    establishment_snapshot = models.JSONField(default=dict, blank=True, editable=False)
    data = models.JSONField(default=dict)
    synced_at = models.DateTimeField(auto_now=True)
    unresolved_entity_id = models.CharField(max_length=200, blank=True, db_index=True)
    correction_assignee = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="submission_corrections")
    correction_due = models.DateField(null=True, blank=True)
    duration_seconds = models.FloatField(null=True, blank=True, db_index=True)
    score_percent = models.FloatField(null=True, blank=True, db_index=True)

    def save(self, *args, **kwargs):
        fields = kwargs.get("update_fields")
        if fields is None or "data" in fields:
            from .submission_activity import entry_metadata
            from .submissions import extract_scores, flatten_answers
            import math
            data = self.data if isinstance(self.data, dict) else {}
            self.duration_seconds = entry_metadata(data)["duration_seconds"]
            score = extract_scores(flatten_answers(data))["percent"]
            self.score_percent = score if score is not None and math.isfinite(score) else None
            if fields is not None:
                kwargs["update_fields"] = set(fields) | {"duration_seconds", "score_percent"}
        super().save(*args, **kwargs)

    class Meta:
        ordering = ["-submitted_at", "-pk"]
        permissions = [("review_collectionsubmission", "Can review submission quality")]
        constraints = [
            models.UniqueConstraint(
                fields=["deployment", "submission_id"],
                name="collection_submission_unique",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(review_status="pending", reviewed_by__isnull=True, reviewed_at__isnull=True, review_notes="")
                    | models.Q(review_status__in=["approved", "needs_correction", "rejected"], reviewed_by__isnull=False, reviewed_at__isnull=False)
                ),
                name="submission_review_metadata_consistent",
            )
        ]


class SubmissionReview(models.Model):
    """Append-only review history, including automatic resets after data edits."""

    submission = models.ForeignKey(CollectionSubmission, on_delete=models.PROTECT, related_name="reviews")
    status = models.CharField(max_length=20, choices=CollectionSubmission.ReviewStatus.choices)
    reviewer = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.PROTECT)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    revision = models.PositiveIntegerField()

    class Meta:
        ordering = ["-revision"]
        constraints = [models.UniqueConstraint(fields=["submission", "revision"], name="submission_review_revision_unique")]


class FormVersion(models.Model):
    deployment = models.ForeignKey(FormDeployment, on_delete=models.PROTECT, related_name="versions")
    version = models.CharField(max_length=100)
    schema = models.JSONField(default=dict)
    xlsform = models.FileField(upload_to="checklists/versions/")
    published_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["deployment", "version"], name="deployment_version_unique")]


class WorkerStatus(models.Model):
    name = models.CharField(max_length=40, primary_key=True)
    attempted_at = models.DateTimeField(null=True)
    succeeded_at = models.DateTimeField(null=True)
    error = models.CharField(max_length=200, blank=True)
    counts = models.JSONField(default=dict)


class EntityBinding(models.Model):
    """The ODK Entity UUID used for an establishment in one Central project."""

    establishment = models.ForeignKey(
        Establishment, on_delete=models.CASCADE, related_name="entity_bindings"
    )
    project_id = models.CharField(max_length=100)
    entity_uuid = models.UUIDField(unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["establishment", "project_id"],
                name="entity_binding_project_unique",
            )
        ]


class CollectorCredential(models.Model):
    """An ODK App User persists independently of its form assignments."""

    user = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="collector_credentials"
    )
    provider = models.CharField(max_length=50, default="odk")
    project_id = models.CharField(max_length=100)
    remote_id = models.CharField(max_length=200)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "project_id", "remote_id"],
                name="collection_remote_credential_unique",
            )
        ]


class CollectorGrant(models.Model):
    user = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="collector_grants"
    )
    deployment = models.ForeignKey(FormDeployment, on_delete=models.PROTECT)
    remote_id = models.CharField(max_length=200)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "deployment"],
                condition=models.Q(active=True),
                name="collection_active_grant_unique",
            )
        ]


class WebFormLink(models.Model):
    """A per-employee Public Access Link for a deployed checklist form."""

    user = models.ForeignKey(
        "accounts.User", on_delete=models.CASCADE, related_name="web_form_links"
    )
    deployment = models.ForeignKey(
        FormDeployment, on_delete=models.CASCADE, related_name="web_form_links"
    )
    remote_id = models.CharField(max_length=200)
    display_name = models.CharField(max_length=200)
    token = models.CharField(max_length=512)
    enketo_id = models.CharField(max_length=255, blank=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "deployment"],
                condition=models.Q(active=True),
                name="collection_active_web_form_link_unique",
            )
        ]


class WebFormPortal(models.Model):
    """One public web collection link listing all forms assigned to an employee."""

    user = models.ForeignKey(
        "accounts.User", on_delete=models.CASCADE, related_name="web_form_portals"
    )
    token = models.CharField(max_length=128, unique=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user"],
                condition=models.Q(active=True),
                name="collection_active_web_form_portal_unique",
            )
        ]


class SubmissionCorrection(models.Model):
    """A reviewed update of submission answers, pushed to the provider."""

    submission = models.ForeignKey(
        CollectionSubmission, on_delete=models.CASCADE, related_name="corrections"
    )
    actor = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL
    )
    note = models.TextField(blank=True)
    changes = models.JSONField(default=dict, blank=True)
    previous = models.JSONField(default=dict, blank=True)
    replaced_files = models.JSONField(default=list, blank=True)
    recalculated_fields = models.PositiveIntegerField(default=0)
    previous_version = models.CharField(max_length=200, blank=True)
    new_version = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-pk"]

