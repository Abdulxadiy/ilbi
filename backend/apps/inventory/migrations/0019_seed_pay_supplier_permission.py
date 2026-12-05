from django.db import migrations


def add_permission(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    Permission.objects.using(alias).get_or_create(
        category="inventory",
        codename="pay_supplier",
        defaults={
            "name": "Ta’minotchi bilan hisob-kitob",
            "description": "Ta’minotchiga to‘lov qilish va undan qaytgan pulni yozish (naqdi kassa smenasidan).",
        },
    )


def remove_permission(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="inventory", codename="pay_supplier"
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0018_supplier_ledger"),
        ("permissions", "0001_initial"),
    ]

    operations = [migrations.RunPython(add_permission, remove_permission)]
