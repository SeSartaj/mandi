from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models.functions import Lower


class User(AbstractUser):
    display_name = models.CharField(max_length=200, blank=True)
    position = models.CharField(max_length=200, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                Lower("email"),
                condition=~models.Q(email=""),
                name="accounts_user_unique_email",
            )
        ]

    restrict_checklist_access = models.BooleanField(
        default=False,
        help_text="When enabled, only the selected checklists and their submissions are accessible. An empty selection grants no checklist access.",
    )
    allowed_checklists = models.ManyToManyField(
        "inspections.Checklist", blank=True, related_name="allowed_users",
        help_text="Used when Restrict checklist access is enabled. Normal role permissions are still required.",
    )

    restrict_province_access = models.BooleanField(default=False)
    restrict_establishment_type_access = models.BooleanField(default=False)

    @property
    def has_establishment_restrictions(self):
        return self.restrict_province_access or self.restrict_establishment_type_access
    allowed_provinces = models.ManyToManyField("core.Province", blank=True, related_name="allowed_users")
    allowed_establishment_types = models.ManyToManyField("establishments.EstablishmentType", blank=True, related_name="allowed_users")

    def __str__(self):
        return self.display_name or self.username
