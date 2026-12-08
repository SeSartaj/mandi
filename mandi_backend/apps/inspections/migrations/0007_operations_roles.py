from django.db import migrations


def roles(apps, schema_editor):
    Group = apps.get_model("auth", "Group")
    Permission = apps.get_model("auth", "Permission")
    ContentType = apps.get_model("contenttypes", "ContentType")
    specs = {
        "Mandi administrators": [("inspections", "inspectiontask", action) for action in ("add", "change", "view")] + [("inspections", "inspectiontarget", action) for action in ("add", "change", "view")] + [("accounts", "auditevent", "view")],
        "Mandi inspectors": [("inspections", "inspectiontask", "view")],
        "Mandi inspection reviewers": [("inspections", "inspectiontask", action) for action in ("add", "change", "view")],
    }
    for name, items in specs.items():
        group, _ = Group.objects.get_or_create(name=name)
        for app, model, action in items:
            content_type, _ = ContentType.objects.get_or_create(app_label=app, model=model)
            permission, _ = Permission.objects.get_or_create(content_type=content_type, codename=f"{action}_{model}", defaults={"name": f"Can {action} {model}"})
            group.permissions.add(permission)


class Migration(migrations.Migration):
    dependencies = [("inspections", "0006_checklist_minimum_duration_and_more"), ("accounts", "0010_loginattempt_apisession_auditevent_mfadevice")]
    operations = [migrations.RunPython(roles, migrations.RunPython.noop)]
