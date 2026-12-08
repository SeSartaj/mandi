from django.core.management.base import BaseCommand, CommandError
from apps.accounts.models import User, MfaDevice, ApiSession
from apps.accounts.security import audit


class Command(BaseCommand):
    help = "Recover a locked-out account; revoke all sessions and require fresh MFA enrollment."

    def add_arguments(self, parser):
        parser.add_argument("username")

    def handle(self, username, **options):
        user = User.objects.filter(username=username).first()
        if user is None:
            raise CommandError("Unknown account.")
        MfaDevice.objects.filter(user=user).delete()
        ApiSession.objects.filter(user=user).delete()
        audit(None, "mfa.operator_reset", str(user.pk))
        self.stdout.write("MFA reset; sessions revoked. Verify the employee's identity before returning access.")
