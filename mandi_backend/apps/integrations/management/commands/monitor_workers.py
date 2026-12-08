import json
import os
import time
import urllib.request
import logging
from django.core.management.base import BaseCommand
from django.utils import timezone
from django.db import close_old_connections
from apps.integrations.models import WorkerStatus


class Command(BaseCommand):
    help = "Notify the configured operations webhook only when worker failures change."

    def handle(self, **options):
        previous = set()
        limits = {"collection": int(os.getenv("COLLECTION_WORKER_MAX_AGE", "900")), "registry": int(os.getenv("REGISTRY_WORKER_MAX_AGE", "3600")), "entities": int(os.getenv("ENTITIES_WORKER_MAX_AGE", "1800"))}
        started = time.monotonic()
        while True:
            try:
                rows = {row.name: row for row in WorkerStatus.objects.all()}
                failed = set()
                for name, limit in limits.items():
                    row = rows.get(name)
                    if row is None:
                        if time.monotonic() - started > limit:
                            failed.add(name)
                    elif row.error or row.succeeded_at is None or (timezone.now() - row.succeeded_at).total_seconds() > limit:
                        failed.add(name)
                if failed != previous:
                    message = "Mandi workers need attention: " + ", ".join(sorted(failed)) if failed else "Mandi synchronization workers recovered."
                    logging.getLogger(__name__).warning(message)
                    hook = os.getenv("OPERATIONS_ALERT_URL")
                    if hook:
                        urllib.request.urlopen(urllib.request.Request(hook, data=json.dumps({"text": message}).encode(), headers={"Content-Type": "application/json"}), timeout=10).close()
                    previous = failed
            except Exception:
                logging.getLogger(__name__).error("Operations monitor could not check workers or deliver an alert.")
            finally:
                close_old_connections()
            time.sleep(60)
