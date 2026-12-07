from django.db import migrations


def add_permission(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    Permission.objects.using(alias).get_or_create(
        category="inventory",
        codename="manage_suppliers",
        defaults={
            "name": "Ta’minotchilarni boshqarish",
            "description": "Ta’minotchi kartasini qo‘shish, tahrirlash, arxivlash va tiklash.",
        },
    )


def remove_permission(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="inventory", codename="manage_suppliers"
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0015_supplier"),
        ("permissions", "0001_initial"),
    ]

    operations = [migrations.RunPython(add_permission, remove_permission)]
