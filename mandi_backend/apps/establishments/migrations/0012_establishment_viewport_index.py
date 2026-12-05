from django.contrib.postgres.operations import AddIndexConcurrently
from django.db import migrations, models


class Migration(migrations.Migration):
    atomic = False

    dependencies = (("establishments", "0011_registrysynccursor_source_total_and_more"),)

    operations = (
        AddIndexConcurrently(
            model_name="establishment",
            index=models.Index(
                fields=["latitude", "longitude"],
                condition=models.Q(location__isnull=False),
                name="estab_viewport_idx",
            ),
        ),
    )
