from django.db import migrations


def add_permission(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    Permission.objects.using(alias).get_or_create(
        category="sales",
        codename="sell_in_usd",
        defaults={
            "name": "USD’da sotish",
            "description": (
                "Kassada savdoni USD rejimiga o‘tkazish: narxlar do‘kon kursida dollarga aylanadi, "
                "chek, to‘lov va nasiya dollarda yoziladi."
            ),
        },
    )


def remove_permission(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="sales", codename="sell_in_usd"
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("sales", "0034_legacy_sales"),
        ("permissions", "0001_initial"),
    ]

    operations = [migrations.RunPython(add_permission, remove_permission)]
