# The «3 bosqichli kod» is gone (catalog 0010, v2.1.19): the code that receipt lines
# kept with each sale leaves them too. Everything else on a receipt line stays.

from django.db import migrations

KEY = "product_code"


def drop_code(apps, schema_editor):
    SaleItem = apps.get_model("sales", "SaleItem")
    if schema_editor.connection.vendor == "postgresql":
        # The table name is the model's own, quoted; the key goes as a parameter.
        table = schema_editor.quote_name(SaleItem._meta.db_table)
        schema_editor.execute(
            f"UPDATE {table} SET product_snapshot = product_snapshot - %s "  # noqa: S608
            "WHERE jsonb_typeof(product_snapshot) = 'object' AND product_snapshot ? %s",
            [KEY, KEY],
        )
        return
    for item in SaleItem.objects.exclude(product_snapshot=None).only("pk", "product_snapshot").iterator():
        snapshot = item.product_snapshot
        if isinstance(snapshot, dict) and KEY in snapshot:
            snapshot.pop(KEY)
            SaleItem.objects.filter(pk=item.pk).update(product_snapshot=snapshot)


class Migration(migrations.Migration):

    dependencies = [
        ("sales", "0037_branch_message_targets"),
    ]

    operations = [
        migrations.RunPython(drop_code, migrations.RunPython.noop),
    ]
