"""The owner's price system (v2.2.0): Asl narx, Ulgurji 2, Ulgurji 1, Sotuv narxi.

``ProductVariant.price_min`` stops being the advisory "minimal narx" and becomes Ulgurji 2, the
cheapest wholesale price. The owner asked for it to start empty on every existing product, so the
old minimal prices are cleared (0 = not set), in the price history too, where they would otherwise
read as Ulgurji 2. Two permissions are added: seeing and selling at Ulgurji 2, and moving a
category to the other currency (until now the owner's and deputy's alone). "Mahsulot tannarxini
ko‘rish" is renamed to the owner's word for that price.
"""

from decimal import Decimal

from django.db import migrations

PERMISSIONS = [
    (
        "view_wholesale2",
        "Ulgurji 2 narxni ko‘rish",
        "Eng arzon ulgurji narxni (Ulgurji 2) ko‘rish, kiritish va kassada shu narxda sotish. "
        "Ruxsati yo‘q xodim bu narxni umuman ko‘rmaydi.",
    ),
    (
        "convert_currency",
        "Kategoriyani boshqa valyutaga o‘tkazish",
        "Bosh kategoriya tovarlarining narxlarini kurs bo‘yicha dollarga yoki so‘mga o‘tkazish.",
    ),
]
COST = ("view_cost_price", "Asl narxni ko‘rish", "Tovarning asl (kirim) narxini va do‘kon foydasini ko‘rish.")


def add_permissions(apps, schema_editor):
    # conftest also calls this with schema_editor=None to restore a flushed test DB.
    Permission = apps.get_model("permissions", "Permission")
    alias = schema_editor.connection.alias if schema_editor else "default"
    for codename, name, description in PERMISSIONS:
        Permission.objects.using(alias).get_or_create(
            category="catalog", codename=codename, defaults={"name": name, "description": description}
        )
    codename, name, description = COST
    Permission.objects.using(alias).filter(category="catalog", codename=codename).update(
        name=name, description=description
    )


def clear_minimum_prices(apps, schema_editor):
    alias = schema_editor.connection.alias
    apps.get_model("catalog", "ProductVariant").objects.using(alias).exclude(price_min=0).update(
        price_min=Decimal("0")
    )
    apps.get_model("catalog", "PriceChange").objects.using(alias).update(old_min=None, new_min=Decimal("0"))


def remove_permissions(apps, schema_editor):
    apps.get_model("permissions", "Permission").objects.using(schema_editor.connection.alias).filter(
        category="catalog", codename__in=[codename for codename, _name, _description in PERMISSIONS]
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("catalog", "0010_remove_three_level_code"),
        ("permissions", "0002_cashbox_and_cost_permissions"),
    ]

    operations = [
        migrations.RunPython(add_permissions, remove_permissions),
        # The old minimal prices cannot be brought back.
        migrations.RunPython(clear_minimum_prices, migrations.RunPython.noop),
    ]
