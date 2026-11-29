from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("establishments", "0008_merge_duplicate_locations")]

    operations = [
        migrations.AddIndex(
            model_name="establishment",
            index=models.Index(
                fields=["latitude", "longitude"], name="estab_location_idx"
            ),
        ),
    ]
