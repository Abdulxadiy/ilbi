"""Giving pay gets a right of its own (owner, 2026-12-19): besides the owner, only the people
given "Xodimlarga ish haqi berish" pay staff. "Oylik hisoblash" keeps bonus, fine, worked days
and closing the month."""

from django.db import migrations

PAY = (
    "pay_salary",
    "Xodimlarga ish haqi berish",
    "Avans va oylik berish, kassadan naqd ham (kassa chiqimi xodimning ismi bilan yoziladi). "
    "Oylik varaqasini ko‘rishni ham beradi.",
)
MANAGE = (
    "manage_payroll",
    "Oylik hisoblash",
    "Bonus va jarima yozish, ishlagan kunlarni tuzatish, oyni yopish.",
)
MANAGE_BEFORE = (
    "manage_payroll",
    "Oylik hisoblash va to‘lash",
    "Bonus va jarima yozish, ishlagan kunlarni tuzatish, avans va oylik berish, oyni yopish.",
)


def _write(apps, rows):
    Permission = apps.get_model("permissions", "Permission")
    for codename, name, description in rows:
        Permission.objects.update_or_create(
            category="payroll", codename=codename, defaults={"name": name, "description": description}
        )


def seed(apps, schema_editor):
    _write(apps, (PAY, MANAGE))


def remove(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.filter(category="payroll", codename=PAY[0]).delete()
    _write(apps, (MANAGE_BEFORE,))


class Migration(migrations.Migration):
    dependencies = [("payroll", "0002_seed_payroll_permissions")]
    operations = [migrations.RunPython(seed, remove)]
