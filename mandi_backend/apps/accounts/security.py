"""Expiring device sessions and serialized, shared login protection."""
import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.authentication import TokenAuthentication
from rest_framework.exceptions import AuthenticationFailed, Throttled

from .models import ApiSession, AuditEvent, LoginAttempt, MfaDevice


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def audit(actor, action, target=""):
    AuditEvent.objects.create(actor=actor if actor and actor.is_authenticated else None, action=action, target=str(target)[:250])


def limit_login(identity, maximum=10):
    # A row lock makes the limit shared and atomic across all web processes.
    now = timezone.now()
    LoginAttempt.objects.filter(window_started__lt=now - timedelta(days=1)).delete()
    with transaction.atomic():
        row, _ = LoginAttempt.objects.select_for_update().get_or_create(identity=digest(identity.lower()), defaults={"window_started": now})
        if row.window_started < now - timedelta(minutes=5):
            row.window_started, row.attempts = now, 0
        if row.attempts >= maximum:
            raise Throttled(wait=300)
        row.attempts += 1
        row.save()


def verify_mfa(user, code):
    import pyotp
    with transaction.atomic():
        device = MfaDevice.objects.select_for_update().filter(user=user, enabled=True).first()
        if device is None:
            return False
        supplied = digest(code.strip())
        if supplied in device.recovery_hashes:
            device.recovery_hashes.remove(supplied)
            device.save(update_fields=["recovery_hashes"])
            return True
        totp = pyotp.TOTP(device.secret)
        counter = int(timezone.now().timestamp()) // 30
        for value in (counter - 1, counter, counter + 1):
            if value > device.last_counter and secrets.compare_digest(totp.at(value * 30), code.strip()):
                device.last_counter = value
                device.save(update_fields=["last_counter"])
                return True
    return False


def needs_mfa(user):
    return settings.REQUIRE_ADMIN_MFA and (user.is_staff or user.is_superuser)


class SessionAuthentication(TokenAuthentication):
    def authenticate_credentials(self, key):
        session = ApiSession.objects.select_related("user").filter(digest=digest(key)).first()
        if session is None or session.expires_at <= timezone.now() or not session.user.is_active:
            raise AuthenticationFailed("Your session expired. Please sign in again.")
        return session.user, session

    def authenticate(self, request):
        result = super().authenticate(request)
        if result:
            user, _ = result
            if needs_mfa(user) and not MfaDevice.objects.filter(user=user, enabled=True).exists():
                if request.path not in {"/api/v1/auth/me/", "/api/v1/auth/logout/", "/api/v1/auth/security/"}:
                    from rest_framework.exceptions import PermissionDenied
                    raise PermissionDenied("Set up two-factor authentication before using this account.")
        return result


def issue_session(user, device=""):
    token = secrets.token_hex(32)
    ApiSession.objects.filter(user=user, expires_at__lte=timezone.now()).delete()
    row = ApiSession.objects.create(user=user, digest=digest(token), device=device[:200], expires_at=timezone.now() + timedelta(seconds=settings.API_SESSION_SECONDS))
    return token, row


class AuditMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if request.path.startswith("/api/v1/") and request.method in {"POST", "PATCH", "PUT", "DELETE"} and 200 <= response.status_code < 300:
            audit(getattr(request, "user", None), request.method, request.path)
        return response
