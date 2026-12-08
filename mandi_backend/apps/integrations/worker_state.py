from django.utils import timezone
from .models import WorkerStatus


def attempted(name):
    WorkerStatus.objects.update_or_create(name=name, defaults={"attempted_at": timezone.now()})


def completed(name, counts=None, failed=False):
    values = {"error": "Synchronization failed; check configuration and logs." if failed else "", "counts": counts or {}}
    if not failed:
        values["succeeded_at"] = timezone.now()
    WorkerStatus.objects.update_or_create(name=name, defaults=values)
