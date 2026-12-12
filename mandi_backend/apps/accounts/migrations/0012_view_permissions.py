from django.db import migrations

# Dedicated view permissions so a role can be given the page without the data
# behind it, and vice versa.
VIEW_SYSTEMS_ROLES = ["Mandi administrators", "Mandi integration operators"]


def grant_view_permissions(apps, schema_editor):
    alias = schema_editor.connection.alias
    ContentType = apps.get_model("contenttypes", "ContentType")
    Permission = apps.get_model("auth", "Permission")
    Group = apps.get_model("auth", "Group")

    def permission(app_label, model, codename, name):
        content_type, _ = ContentType.objects.using(alias).get_or_create(
            app_label=app_label, model=model
        )
        entry, _ = Permission.objects.using(alias).get_or_create(
            content_type=content_type,
            codename=codename,
            defaults={"name": name},
        )
        return entry

    view_submissions = permission(
        "integrations",
        "collectionsubmission",
        "view_collectionsubmission",
        "Can view submissions",
    )
    view_systems = permission(
        "establishments",
        "externalsystem",
        "view_externalsystem",
        "Can view external systems",
    )

    # Nobody loses access: every role that can browse establishments today can
    # keep browsing submissions.
    for group in Group.objects.using(alias).filter(
        permissions__content_type__app_label="establishments",
        permissions__content_type__model="establishment",
        permissions__codename="view_establishment",
    ).distinct():
        group.permissions.add(view_submissions)

    for name in VIEW_SYSTEMS_ROLES:
        group = Group.objects.using(alias).filter(name=name).first()
        if group is not None:
            group.permissions.add(view_systems)


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0011_submission_edit_permission"),
        ("establishments", "0013_establishment_merged_into"),
        ("integrations", "0012_correction_previous_values"),
    ]

    operations = [
        migrations.RunPython(grant_view_permissions, migrations.RunPython.noop)
    ]
