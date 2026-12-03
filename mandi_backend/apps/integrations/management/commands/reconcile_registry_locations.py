"""Review/backfill stored location projections without contacting upstream systems."""
from django.core.management.base import BaseCommand
from django.db import transaction

from apps.establishments.models import SourceLink
from apps.integrations.locations import apply_locations


class Command(BaseCommand):
    help = "Queue stored registry locations for review and apply reviewed mappings to primary identities."

    def add_arguments(self, parser):
        parser.add_argument("--source", action="append", choices=["licensing", "survey"])

    def handle(self, **options):
        links = SourceLink.objects.filter(source__in=options["source"] or ["licensing", "survey"]).order_by("pk")
        counts = {"checked": 0, "updated": 0, "needs_review": 0}
        # Lock one establishment at a time, using the same lock order as sync.
        for link_id in links.values_list("pk", flat=True).iterator(chunk_size=500):
            with transaction.atomic():
                initial = SourceLink.objects.get(pk=link_id)
                from apps.establishments.models import Establishment
                obj = Establishment.objects.select_for_update().get(pk=initial.establishment_id)
                link = SourceLink.objects.get(pk=link_id)
                locations, review = apply_locations(link.source, link.details, obj)
                details = dict(link.details)
                details.pop("location_review", None)
                if review:
                    details["location_review"] = review
                    counts["needs_review"] += 1
                if details != link.details:
                    link.details = details
                    link.save(update_fields=["details"])
                if link.is_primary and any(getattr(obj, key) != value for key, value in locations.items()):
                    for key, value in locations.items():
                        setattr(obj, key, value)
                    obj.full_clean()
                    obj.save(update_fields=["province", "district", "updated_at"])
                    counts["updated"] += 1
                counts["checked"] += 1
        self.stdout.write(str(counts))
