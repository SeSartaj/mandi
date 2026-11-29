from django.contrib.gis.db import models
from django.contrib.postgres.operations import CreateExtension
from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("establishments", "0009_establishment_location_index")]

    operations = [
        CreateExtension("postgis"),
        migrations.AddField(
            model_name="establishment",
            name="location",
            field=models.PointField(blank=True, geography=True, null=True, srid=4326),
        ),
        migrations.RunSQL(
            sql="""
                UPDATE establishments_establishment
                SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
                WHERE latitude IS NOT NULL AND longitude IS NOT NULL
            """,
            reverse_sql="UPDATE establishments_establishment SET location = NULL",
        ),
        migrations.RemoveIndex(
            model_name="establishment",
            name="estab_location_idx",
        ),
    ]
