from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [("accounts", "0006_alter_user_options"), ("core", "0001_initial"), ("establishments", "0011_registrysynccursor_source_total_and_more")]
    operations = [
        migrations.AddField(model_name="user", name="restrict_establishment_access", field=models.BooleanField(default=False)),
        migrations.AddField(model_name="user", name="allowed_provinces", field=models.ManyToManyField(blank=True, related_name="allowed_users", to="core.province")),
        migrations.AddField(model_name="user", name="allowed_establishment_types", field=models.ManyToManyField(blank=True, related_name="allowed_users", to="establishments.establishmenttype")),
    ]
