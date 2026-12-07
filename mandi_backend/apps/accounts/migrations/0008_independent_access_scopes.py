from django.db import migrations, models


def preserve_access(apps, schema_editor):
    User = apps.get_model("accounts", "User")
    alias = schema_editor.connection.alias
    # The old switch restricted provinces and restricted types only when the
    # type selection was nonempty. Preserve the exact effective allowlists.
    restricted = (
        User.objects.using(alias)
        .filter(
            restrict_province_access=True, allowed_establishment_types__isnull=False
        )
        .values("pk")
    )
    User.objects.using(alias).filter(pk__in=restricted).update(
        restrict_establishment_type_access=True
    )


class Migration(migrations.Migration):
    dependencies = [("accounts", "0007_establishment_access")]
    operations = [
        migrations.RenameField(
            "user", "restrict_establishment_access", "restrict_province_access"
        ),
        migrations.AddField(
            "user",
            "restrict_establishment_type_access",
            models.BooleanField(default=False),
        ),
        migrations.RunPython(preserve_access, migrations.RunPython.noop),
    ]
