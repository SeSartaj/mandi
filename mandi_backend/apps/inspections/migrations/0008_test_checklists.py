from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("inspections", "0007_operations_roles")]

    operations = [
        migrations.AddField(
            model_name="checklist",
            name="is_test",
            field=models.BooleanField(default=False),
        ),
        migrations.AlterModelOptions(
            name="checklist",
            options={
                "permissions": [
                    ("deploy_checklist", "Can deploy checklists"),
                    (
                        "delete_test_checklist",
                        "Can delete test checklists and their submissions",
                    ),
                ]
            },
        ),
    ]
