"""Give existing staff the permissions their role preset gained since they were hired.

The web form assigns a preset (Kassir, Omborchi, Menejer, ...) by copying its
permission list onto the employee. Later releases added permissions to the
presets (stocktake counting, minimum stock, supplier payments, discounts,
promotions, bonus points, credit limits), but employees hired earlier kept the
old list, so the owner had to tick the new boxes for everybody by hand.

Rule: an employee who still holds every permission of an older version of a
preset receives what that preset holds now. Nothing is ever taken away, a
custom set that drifted from every preset is left alone, owners are skipped,
and every changed employee gets an audit row naming what was added and why.
Desktop replicas skip this: their permissions come from the cloud's grants.
"""

from django.conf import settings
from django.db import migrations

# The presets as the web shipped them in v1.10.2 (October), which every
# employee hired before 2026-12-08 was given.
OCTOBER = {
    "kassir": [
        "manage_shift", "view_cashbox", "record_income", "record_expense", "add_sale", "view_sale",
        "record_debt_payment", "view_product", "view_category",
    ],
    "katta_kassir": [
        "manage_shift", "view_cashbox", "record_income", "record_expense", "add_sale", "view_sale",
        "void_sale", "manage_counterparty", "record_debt_payment", "view_product", "view_category",
    ],
    "omborchi": [
        "view_stock", "add_stock_intake", "adjust_stock", "transfer_stock", "view_product", "view_category",
        "add_product", "change_product",
    ],
    "bosh_omborchi": [
        "view_stock", "add_stock_intake", "adjust_stock", "transfer_stock", "view_product", "view_category",
        "add_product", "change_product", "archive_product", "view_cost_price", "view_supplier",
    ],
    "menejer": [
        "manage_shift", "view_cashbox", "record_income", "record_expense", "add_sale", "view_sale",
        "void_sale", "manage_counterparty", "record_debt_payment", "view_product", "add_product",
        "change_product", "view_category", "add_category", "view_stock", "add_stock_intake", "adjust_stock",
        "transfer_stock", "view_supplier", "view_dashboard", "view_reports",
    ],
    "buxgalter": [
        "manage_shift", "view_cashbox", "record_income", "record_expense", "view_sale", "view_cost_price",
        "view_supplier", "record_debt_payment", "view_product", "view_category", "view_stock",
        "view_dashboard", "view_reports",
    ],
    "operator": [
        "add_sale", "view_sale", "manage_counterparty", "record_debt_payment", "manage_b2b", "view_product",
        "view_category", "view_stock",
    ],
    "administrator": [
        "manage_shift", "record_expense", "record_income", "view_cashbox", "add_category", "add_product",
        "archive_category", "archive_product", "change_category", "change_product", "view_category",
        "view_cost_price", "view_product", "add_stock_intake", "adjust_stock", "transfer_stock", "view_stock",
        "add_sale", "manage_b2b", "manage_counterparty", "record_debt_payment", "view_sale", "void_sale",
        "view_dashboard", "view_reports",
    ],
}

# The presets as v2.0.0 / v2.1.0 shipped them (2026-12-08).
DECEMBER = {
    "kassir": OCTOBER["kassir"] + ["count_stock"],
    "katta_kassir": OCTOBER["katta_kassir"] + ["give_discount", "use_bonus", "count_stock"],
    "omborchi": OCTOBER["omborchi"] + ["manage_stock_norms"],
    "bosh_omborchi": OCTOBER["bosh_omborchi"] + ["manage_stock_norms", "manage_suppliers", "manage_b2b"],
    "menejer": OCTOBER["menejer"] + [
        "give_discount", "manage_promotions", "use_bonus", "manage_bonus", "manage_debt_limit",
        "manage_stock_norms", "manage_suppliers",
    ],
    "buxgalter": OCTOBER["buxgalter"] + ["pay_supplier"],
    "operator": OCTOBER["operator"],
    "administrator": OCTOBER["administrator"],
}

# The presets from this release on (frontend/ilbi/src/components/employees/rolePresets.js).
# "administrator" means every permission a shop can give, so it is resolved at run time.
NOW = {
    "kassir": DECEMBER["kassir"],
    "katta_kassir": DECEMBER["katta_kassir"],
    "omborchi": DECEMBER["omborchi"] + ["count_stock"],
    "bosh_omborchi": DECEMBER["bosh_omborchi"] + ["count_stock"],
    "menejer": DECEMBER["menejer"] + ["count_stock"],
    "buxgalter": DECEMBER["buxgalter"],
    "operator": DECEMBER["operator"],
    "administrator": None,
}

LABELS = {
    "kassir": "Kassir", "katta_kassir": "Katta kassir", "omborchi": "Omborchi", "bosh_omborchi": "Bosh omborchi",
    "menejer": "Menejer", "buxgalter": "Buxgalter", "operator": "Operator", "administrator": "Administrator",
}


def upgrade(apps, schema_editor):
    if getattr(settings, "DESKTOP_MODE", False):
        return
    alias = schema_editor.connection.alias
    Permission = apps.get_model("permissions", "Permission")
    Employee = apps.get_model("accounts", "Employee")
    AuditLog = apps.get_model("core", "AuditLog")

    by_code = {row.codename: row for row in Permission.objects.using(alias).all()}
    everything = set(by_code)
    targets = {key: (everything if codes is None else set(codes) & everything) for key, codes in NOW.items()}
    # A code this database never had (an older install) can't be held, so it doesn't count.
    history = {key: [set(OCTOBER[key]) & everything, set(DECEMBER[key]) & everything] for key in NOW}

    employees = (
        Employee.objects.using(alias)
        .filter(is_owner=False, is_active=True, archived_at__isnull=True, user__role="staff")
        .prefetch_related("permissions")
        .order_by("pk")
    )
    for employee in employees:
        held = {row.codename for row in employee.permissions.all()}
        added, presets = set(), []
        for key, versions in history.items():
            missing = targets[key] - held
            if missing and any(version and version <= held for version in versions):
                added |= missing
                presets.append(LABELS[key])
        if not added:
            continue
        employee.permissions.add(*(by_code[code] for code in sorted(added)))
        AuditLog.objects.using(alias).create(
            tenant_id=employee.tenant_id,
            actor=None,
            action="employee_update",
            target_model="Employee",
            target_id=str(employee.pk),
            changes={
                "fields": ["permissions"],
                "operation": "role_preset_upgrade",
                "presets": presets,
                "added": sorted(f"{by_code[code].category}.{code}" for code in added),
            },
            description="Rol shabloni yangilandi: yangi ruxsatlar avtomatik qo‘shildi",
        )


class Migration(migrations.Migration):
    dependencies = [
        ("permissions", "0004_tenant_settings_permission"),
        ("accounts", "0013_auth_session"),
        ("core", "0029_bundle_audit_action"),
        ("inventory", "0023_seed_manage_stock_norms_permission"),
        ("inventory", "0021_seed_count_stock_permission"),
        ("inventory", "0019_seed_pay_supplier_permission"),
        ("inventory", "0016_seed_manage_suppliers_permission"),
        ("sales", "0032_seed_bonus_permissions"),
        ("sales", "0030_seed_manage_promotions_permission"),
        ("sales", "0027_seed_give_discount_permission"),
        ("sales", "0024_seed_manage_debt_limit_permission"),
    ]

    operations = [migrations.RunPython(upgrade, migrations.RunPython.noop)]
