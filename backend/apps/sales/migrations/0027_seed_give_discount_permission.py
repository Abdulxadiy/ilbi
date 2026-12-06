from django.db import migrations


def add_permission(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    Permission.objects.using(alias).get_or_create(
        category="sales",
        codename="give_discount",
        defaults={
            "name": "Chegirma berish",
            "description": (
                "Kassada tovar qatoriga yoki butun chekka foiz yoki summa chegirma berish "
                "(do‘kon belgilagan eng katta foizgacha)."
            ),
        },
    )


def remove_permission(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="sales", codename="give_discount"
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("sales", "0026_pos_settings_max_discount"),
        ("permissions", "0001_initial"),
    ]

    operations = [migrations.RunPython(add_permission, remove_permission)]
