from django.db import migrations


def grant_review_permission(apps, schema_editor):
    alias = schema_editor.connection.alias
    ContentType = apps.get_model("contenttypes", "ContentType")
    Permission = apps.get_model("auth", "Permission")
    Group = apps.get_model("auth", "Group")
    content_type, _ = ContentType.objects.using(alias).get_or_create(
        app_label="integrations", model="collectionsubmission"
    )
    permission, _ = Permission.objects.using(alias).get_or_create(
        content_type=content_type,
        codename="review_collectionsubmission",
        defaults={"name": "Can review submission quality"},
    )
    for group in Group.objects.using(alias).filter(
        name__in=["Mandi administrators", "Mandi inspection reviewers"]
    ):
        group.permissions.add(permission)


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0008_independent_access_scopes"),
        ("integrations", "0008_submission_quality_review"),
    ]
    operations = [
        migrations.RunPython(grant_review_permission, migrations.RunPython.noop)
    ]
