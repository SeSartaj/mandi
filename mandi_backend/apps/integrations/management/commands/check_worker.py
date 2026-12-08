import os
from datetime import timedelta
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from apps.integrations.models import WorkerStatus


class Command(BaseCommand):
    help = "Fail when this worker has not completed a successful poll recently."

    def handle(self, **options):
        row = WorkerStatus.objects.filter(name=os.environ["WORKER_NAME"]).first()
        limit = timezone.now() - timedelta(seconds=int(os.getenv("WORKER_MAX_AGE", "1800")))
        if row is None or row.succeeded_at is None or row.succeeded_at < limit or row.error:
            raise CommandError("Worker is stale or its last poll failed.")
