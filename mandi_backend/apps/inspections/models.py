from django.core.validators import FileExtensionValidator, RegexValidator
from django.db import models

from apps.core.models import BaseModel


class Checklist(BaseModel):
    code = models.CharField(
        max_length=64,
        unique=True,
        validators=[
            RegexValidator(
                regex=r"^[A-Za-z_][A-Za-z0-9._-]*$",
                message="Use an ODK form ID: start with a letter or underscore and use only letters, numbers, dots, underscores, or hyphens.",
            )
        ],
    )
    name = models.CharField(max_length=250)
    xlsform = models.FileField(
        upload_to="checklists/xlsforms/",
        blank=True,
        validators=[FileExtensionValidator(["xls", "xlsx"])],
        help_text="XLSForm workbook used for this checklist.",
    )
    require_location = models.BooleanField(default=False)
    require_photo = models.BooleanField(default=False)
    is_test = models.BooleanField(default=False)
    minimum_duration = models.PositiveIntegerField(default=0, help_text="Warn below this number of seconds; zero disables the warning.")

    class Meta:
        permissions = [
            ("deploy_checklist", "Can deploy checklists"),
            ("delete_test_checklist", "Can delete test checklists and their submissions"),
        ]

    def __str__(self):
        return self.name


class InspectionTarget(models.Model):
    year = models.PositiveIntegerField()
    kind = models.ForeignKey("establishments.EstablishmentType", on_delete=models.PROTECT)
    visits_per_year = models.PositiveSmallIntegerField(default=1)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["year", "kind"], name="inspection_target_year_kind_unique")]


class InspectionTask(BaseModel):
    kind = models.CharField(max_length=20, choices=[("complaint", "Complaint"), ("inspection", "Inspection assignment"), ("follow_up", "Follow-up")])
    title = models.CharField(max_length=250)
    description = models.TextField(blank=True)
    establishment = models.ForeignKey("establishments.Establishment", on_delete=models.PROTECT)
    submission = models.ForeignKey("integrations.CollectionSubmission", null=True, blank=True, on_delete=models.PROTECT)
    assignee = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="inspection_tasks")
    due_date = models.DateField()
    status = models.CharField(max_length=20, choices=[("open", "Open"), ("in_progress", "In progress"), ("resolved", "Resolved")], default="open")
    resolution = models.TextField(blank=True)
