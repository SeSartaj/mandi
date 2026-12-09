from django.db import migrations


def grant_edit_permission(apps, schema_editor):
    alias = schema_editor.connection.alias
    ContentType = apps.get_model("contenttypes", "ContentType")
    Permission = apps.get_model("auth", "Permission")
    Group = apps.get_model("auth", "Group")
    content_type, _ = ContentType.objects.using(alias).get_or_create(
        app_label="integrations", model="collectionsubmission"
    )
    permission, _ = Permission.objects.using(alias).get_or_create(
        content_type=content_type,
        codename="change_collectionsubmission",
        defaults={"name": "Can correct submission answers"},
    )
    for group in Group.objects.using(alias).filter(
        name__in=["Mandi administrators", "Mandi inspection reviewers"]
    ):
        group.permissions.add(permission)


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0010_loginattempt_apisession_auditevent_mfadevice"),
        ("integrations", "0011_submission_corrections"),
    ]

    operations = [
        migrations.RunPython(grant_edit_permission, migrations.RunPython.noop)
    ]
