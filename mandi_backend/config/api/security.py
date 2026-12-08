import secrets

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import ApiSession, MfaDevice, AuditEvent
from apps.accounts.security import digest, verify_mfa, audit
from apps.accounts.services import require
from .common import validated, paginated


class Security(APIView):
    def get(self, request):
        return Response({
            "mfa_enabled": MfaDevice.objects.filter(user=request.user, enabled=True).exists(),
            "sessions": [{"id": row.pk, "device": row.device, "created_at": row.created_at, "expires_at": row.expires_at, "current": getattr(request.auth, "pk", None) == row.pk} for row in ApiSession.objects.filter(user=request.user, expires_at__gt=timezone.now()).order_by("-created_at")],
        })

    @transaction.atomic
    def post(self, request):
        import pyotp
        class Input(serializers.Serializer):
            action = serializers.ChoiceField(choices=["enroll", "confirm", "disable", "revoke"])
            password = serializers.CharField(required=False, trim_whitespace=False)
            otp = serializers.CharField(required=False, default="", allow_blank=True)
            session_id = serializers.IntegerField(required=False)
        values = validated(Input, request.data)
        action = values["action"]
        if action == "revoke":
            get_object_or_404(ApiSession, user=request.user, pk=values.get("session_id")).delete()
            return Response(status=204)
        if not request.user.check_password(values.get("password", "")):
            raise ValidationError("Enter your current password.")
        device = MfaDevice.objects.select_for_update().filter(user=request.user).first()
        if action == "enroll":
            if device and device.enabled:
                raise ValidationError("Two-factor authentication is already enabled.")
            secret = pyotp.random_base32()
            device, _ = MfaDevice.objects.update_or_create(user=request.user, defaults={"secret": secret, "enabled": False, "last_counter": -1})
            return Response({"secret": secret, "uri": pyotp.TOTP(secret).provisioning_uri(request.user.email, issuer_name="Mandi")})
        if action == "confirm":
            if device is None or device.enabled or not pyotp.TOTP(device.secret).verify(values["otp"], valid_window=1):
                raise ValidationError("Enter the current code from your authenticator.")
            codes = [secrets.token_hex(10) for _ in range(10)]
            device.enabled, device.recovery_hashes = True, [digest(code) for code in codes]
            counter = int(timezone.now().timestamp()) // 30
            device.last_counter = next(value for value in (counter - 1, counter, counter + 1) if secrets.compare_digest(pyotp.TOTP(device.secret).at(value * 30), values["otp"]))
            device.save()
            # Enrollment closes sessions created before the second factor existed.
            ApiSession.objects.filter(user=request.user).exclude(pk=getattr(request.auth, "pk", None)).delete()
            audit(request.user, "mfa.enabled")
            return Response({"recovery_codes": codes})
        if not verify_mfa(request.user, values["otp"]):
            raise ValidationError("Enter a valid authentication or recovery code.")
        from apps.accounts.security import needs_mfa
        if needs_mfa(request.user):
            raise ValidationError("Two-factor authentication is required for administrators.")
        device.delete()
        audit(request.user, "mfa.disabled")
        return Response(status=204)


class AuditLog(APIView):
    def get(self, request):
        require(request.user, "accounts.view_auditevent")
        class Output(serializers.ModelSerializer):
            class Meta:
                model = AuditEvent
                fields = ["id", "actor_id", "action", "target", "created_at"]
        return paginated(request, AuditEvent.objects.all(), Output)
