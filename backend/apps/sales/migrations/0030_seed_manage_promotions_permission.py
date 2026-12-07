from django.db import migrations


def add_permission(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    Permission.objects.using(alias).get_or_create(
        category="sales",
        codename="manage_promotions",
        defaults={
            "name": "Aksiyalarni boshqarish",
            "description": (
                "Kassada o‘zi qo‘llanadigan aksiyalarni yaratish, o‘zgartirish, to‘xtatish va o‘chirish "
                "(N + M sovg‘a, tanlangan tovarlarga foizli chegirma)."
            ),
        },
    )


def remove_permission(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="sales", codename="manage_promotions"
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("sales", "0029_promotions"),
        ("permissions", "0001_initial"),
    ]

    operations = [migrations.RunPython(add_permission, remove_permission)]
