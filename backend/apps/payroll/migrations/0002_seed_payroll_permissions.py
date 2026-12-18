from django.db import migrations

PERMISSIONS = (
    (
        "view_payroll",
        "Xodimlar oyligini ko‘rish",
        "Oylik shartlari, oylik varaqasi, xodimlar balansi va to‘lovlar jurnalini ko‘rish, Excel yuklab olish.",
    ),
    (
        "manage_payroll",
        "Oylik hisoblash va to‘lash",
        "Bonus va jarima yozish, ishlagan kunlarni tuzatish, avans va oylik berish, oyni yopish.",
    ),
)


def seed(apps, schema_editor):
    Permission = apps.get_model("permissions", "Permission")
    for codename, name, description in PERMISSIONS:
        Permission.objects.get_or_create(
            category="payroll", codename=codename, defaults={"name": name, "description": description}
        )


def remove(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.filter(
        category="payroll", codename__in=[row[0] for row in PERMISSIONS]
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("payroll", "0001_initial"),
        ("permissions", "0005_upgrade_role_presets"),
    ]
    operations = [migrations.RunPython(seed, remove)]
