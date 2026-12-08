from django.contrib.admin.forms import AdminAuthenticationForm
from django import forms
from django.conf import settings
from .models import MfaDevice
from .security import verify_mfa, limit_login


class MfaAdminAuthenticationForm(AdminAuthenticationForm):
    otp = forms.CharField(label="Authentication or recovery code", required=False)

    def clean(self):
        limit_login("admin:" + self.data.get("username", ""))
        data = super().clean()
        user = self.get_user()
        enabled = user and MfaDevice.objects.filter(user=user, enabled=True).exists()
        if user and settings.REQUIRE_ADMIN_MFA and not enabled:
            raise forms.ValidationError("Set up two-factor authentication in the Mandi account security page first.")
        if enabled and not verify_mfa(user, data.get("otp", "")):
            raise forms.ValidationError("Enter a valid authentication or recovery code.")
        return data
