"""v2.2.0: an intake line's ``new_price_min`` is now Ulgurji 2 (see catalog 0011). The old minimal
prices on intake lines are cleared, so that a draft completed later does not set Ulgurji 2 from
a minimal price and a past document does not show one as Ulgurji 2."""

from django.db import migrations


def clear(apps, schema_editor):
    apps.get_model("inventory", "WarehouseDocumentLine").objects.using(schema_editor.connection.alias).exclude(
        new_price_min=None
    ).update(new_price_min=None)


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0027_stock_row_for_every_card"),
        ("catalog", "0011_owner_price_system"),
    ]

    operations = [migrations.RunPython(clear, migrations.RunPython.noop)]
