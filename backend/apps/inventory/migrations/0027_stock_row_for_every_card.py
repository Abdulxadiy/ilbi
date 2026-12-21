from decimal import Decimal

from django.db import migrations


def open_missing_stock(apps, schema_editor):
    """Goods cards that never had a movement had no Stock row, so «Ombor» left them out while
    «Savdo» and «Katalog» showed them. Give every active card its row at 0; the catalog now opens
    one whenever a card is made or restored."""
    Stock = apps.get_model("inventory", "Stock")
    ProductVariant = apps.get_model("catalog", "ProductVariant")
    alias = schema_editor.connection.alias
    missing = (
        ProductVariant.objects.using(alias)
        .filter(is_active=True, product__is_active=True, stock__isnull=True)
        .order_by("pk")
        .values_list("pk", "tenant_id")
    )
    pending = []
    for variant_id, tenant_id in missing.iterator(chunk_size=1000):
        pending.append(Stock(tenant_id=tenant_id, product_variant_id=variant_id, quantity=Decimal("0")))
        if len(pending) == 1000:
            Stock.objects.using(alias).bulk_create(pending, ignore_conflicts=True)
            pending = []
    if pending:
        Stock.objects.using(alias).bulk_create(pending, ignore_conflicts=True)


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0026_transfer_seller_profile_optional"),
        ("catalog", "0009_variant_card"),
    ]
    operations = [migrations.RunPython(open_missing_stock, migrations.RunPython.noop)]
