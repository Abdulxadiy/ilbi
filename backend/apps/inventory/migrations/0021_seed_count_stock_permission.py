from django.db import migrations


def add_permission(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    Permission.objects.using(alias).get_or_create(
        category="inventory",
        codename="count_stock",
        defaults={
            "name": "Inventarizatsiyada sanash",
            "description": (
                "Ochiq inventarizatsiyada tovarlarni sanab yozish. Qoldiqni o‘zgartirmaydi; "
                "yakunlash uchun qoldiqni tuzatish ruxsati kerak."
            ),
        },
    )


def remove_permission(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="inventory", codename="count_stock"
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0020_stocktake"),
        ("permissions", "0001_initial"),
    ]

    operations = [migrations.RunPython(add_permission, remove_permission)]
