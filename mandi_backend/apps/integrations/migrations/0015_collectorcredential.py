from django.db import migrations, models
import django.db.models.deletion
from django.conf import settings


def copy_active_credentials(apps, schema_editor):
    Grant = apps.get_model("integrations", "CollectorGrant")
    Credential = apps.get_model("integrations", "CollectorCredential")
    db = schema_editor.connection.alias
    for user_id, provider, project_id, remote_id in (
        Grant.objects.using(db).filter(active=True).order_by().values_list(
            "user_id", "deployment__provider", "deployment__project_id", "remote_id"
        ).distinct()
    ):
        credential, _ = Credential.objects.using(db).get_or_create(
            provider=provider, project_id=project_id, remote_id=remote_id,
            defaults={"user_id": user_id},
        )
        if credential.user_id != user_id:
            raise RuntimeError("A Central credential is assigned to multiple Mandi employees.")


class Migration(migrations.Migration):
    dependencies = [("integrations", "0014_webformportal"), migrations.swappable_dependency(settings.AUTH_USER_MODEL)]

    operations = [
        migrations.CreateModel(
            name="CollectorCredential",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("provider", models.CharField(default="odk", max_length=50)),
                ("project_id", models.CharField(max_length=100)),
                ("remote_id", models.CharField(max_length=200)),
                ("active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="collector_credentials", to=settings.AUTH_USER_MODEL)),
            ],
            options={"constraints": [models.UniqueConstraint(fields=("provider", "project_id", "remote_id"), name="collection_remote_credential_unique")]},
        ),
        migrations.RunPython(copy_active_credentials, migrations.RunPython.noop),
    ]
