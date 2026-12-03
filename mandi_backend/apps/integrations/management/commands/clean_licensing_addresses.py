"""Remove repeated address fragments from stored Licensing projections."""
from django.core.management.base import BaseCommand
from django.db import transaction

from apps.establishments.models import Establishment, SourceLink
from apps.integrations.addresses import deduplicate_address


class Command(BaseCommand):
    help = "Deduplicate stored Licensing addresses; preserve the original source text for reference."

    def handle(self, **options):
        updated = 0
        for link_id in SourceLink.objects.filter(source="licensing").values_list("pk", flat=True).iterator(chunk_size=500):
            with transaction.atomic():
                initial = SourceLink.objects.get(pk=link_id)
                obj = Establishment.objects.select_for_update().get(pk=initial.establishment_id)
                link = SourceLink.objects.get(pk=link_id)
                old = link.details.get("address") or ""
                clean = deduplicate_address(old)
                if clean == old:
                    continue
                details = dict(link.details)
                details.setdefault("original_address", old)
                details["address"] = clean
                link.details = details
                link.save(update_fields=["details"])
                if link.is_primary and obj.address == old:
                    obj.address = clean
                    obj.save(update_fields=["address", "updated_at"])
                updated += 1
        self.stdout.write(f"Cleaned {updated} Licensing addresses.")
