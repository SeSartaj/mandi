from django.core.validators import RegexValidator
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("inspections", "0008_test_checklists")]

    operations = [
        migrations.AlterField(
            model_name="checklist",
            name="code",
            field=models.CharField(
                max_length=64,
                unique=True,
                validators=[
                    RegexValidator(
                        regex=r"^[A-Za-z_][A-Za-z0-9._-]*$",
                        message="Use an ODK form ID: start with a letter or underscore and use only letters, numbers, dots, underscores, or hyphens.",
                    )
                ],
            ),
        ),
    ]
