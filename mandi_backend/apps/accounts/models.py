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

    def save(self, *args, **kwargs):
        previous = type(self).objects.filter(pk=self.pk).values("password", "is_active").first() if self.pk else None
        super().save(*args, **kwargs)
        if previous and (previous["password"] != self.password or not self.is_active):
            ApiSession.objects.filter(user=self).delete()

    def clean(self):
        super().clean()
        if self.pk:
            old = type(self).objects.filter(pk=self.pk).first()
            keys = ("is_active", "restrict_checklist_access", "restrict_province_access", "restrict_establishment_type_access")
            if old and any(getattr(old, key) != getattr(self, key) for key in keys) and self.collector_grants.filter(active=True).exists():
                from django.core.exceptions import ValidationError
                raise ValidationError("Revoke collection access before changing account access.")


class ApiSession(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="api_sessions")
    digest = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)
    device = models.CharField(max_length=200, blank=True)


class MfaDevice(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="mfa_device")
    secret = models.CharField(max_length=64)
    enabled = models.BooleanField(default=False)
    last_counter = models.BigIntegerField(default=-1)
    recovery_hashes = models.JSONField(default=list)


class AuditEvent(models.Model):
    actor = models.ForeignKey(User, null=True, on_delete=models.PROTECT)
    action = models.CharField(max_length=100)
    target = models.CharField(max_length=250, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-pk"]


class LoginAttempt(models.Model):
    identity = models.CharField(max_length=64, unique=True)
    window_started = models.DateTimeField()
    attempts = models.PositiveIntegerField(default=0)
