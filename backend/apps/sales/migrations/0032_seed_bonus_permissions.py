from django.db import migrations

PERMISSIONS = [
    {
        "codename": "use_bonus",
        "name": "Bonus ball bilan to‘lash",
        "description": (
            "Kassada mijozning bonus ballarini chek to‘lovining bir qismi qilib ishlatish. "
            "Ballar chegirmadan alohida: chegirma ruxsati talab qilinmaydi."
        ),
    },
    {
        "codename": "manage_bonus",
        "name": "Bonus qoidalarini boshqarish",
        "description": (
            "Bonus foiz qoidalarini (chek summasi oralig‘i va foiz) yaratish, o‘zgartirish va to‘xtatish, "
            "mijozlarning ball hisobotini ko‘rish, ball qoldig‘ini qo‘lda tuzatish."
        ),
    },
]


def add_permissions(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    for row in PERMISSIONS:
        Permission.objects.using(alias).get_or_create(
            category="sales",
            codename=row["codename"],
            defaults={"name": row["name"], "description": row["description"]},
        )


def remove_permissions(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="sales", codename__in=[row["codename"] for row in PERMISSIONS]
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("sales", "0031_bonus"),
        ("permissions", "0001_initial"),
    ]

    operations = [migrations.RunPython(add_permissions, remove_permissions)]
