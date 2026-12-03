from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from apps.integrations.odk_access_scope import configure_project_access
from apps.integrations.providers import CollectionError


class Command(BaseCommand):
    help = "Reconcile establishments and enable Mandi-scoped Central Entity access."

    def add_arguments(self, parser):
        parser.add_argument("--project", required=True, type=int)
        parser.add_argument("--dataset", default=settings.ODK_ENTITY_LIST)
        parser.add_argument(
            "--ensure",
            action="store_true",
            help="Leave an already correctly configured project unchanged.",
        )

    def handle(self, **options):
        try:
            configured = configure_project_access(
                options["project"],
                options["dataset"],
                ensure_existing=options["ensure"],
            )
        except CollectionError as exc:
            raise CommandError(str(exc)) from exc
        message = (
            "Central Entity access is configured."
            if configured
            else "Central Entity access was already configured."
        )
        self.stdout.write(self.style.SUCCESS(message))
