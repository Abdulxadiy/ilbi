"""Staff hired with an older role preset get what that preset holds now (migration 0005)."""

import importlib

import pytest
from django.apps import apps as django_apps
from django.db import connection

from apps.core.models import AuditLog
from apps.permissions.models import Permission
from tests.factories import EmployeeFactory, StaffFactory

pytestmark = pytest.mark.django_db

migration = importlib.import_module("apps.permissions.migrations.0005_upgrade_role_presets")


class Editor:
    connection = connection


def give(employee, codes):
    employee.permissions.set(Permission.objects.filter(codename__in=codes))


def held(employee):
    return set(employee.permissions.values_list("codename", flat=True))


def existing(codes):
    return set(codes) & set(Permission.objects.values_list("codename", flat=True))


def test_old_presets_are_brought_up_to_date(tenant):
    kassir = EmployeeFactory(tenant=tenant, user=StaffFactory())
    give(kassir, migration.OCTOBER["kassir"])
    menejer = EmployeeFactory(tenant=tenant, user=StaffFactory())
    give(menejer, migration.OCTOBER["menejer"] + ["pay_supplier"])  # a preset plus an extra box
    admin = EmployeeFactory(tenant=tenant, user=StaffFactory())
    give(admin, migration.OCTOBER["administrator"])
    custom = EmployeeFactory(tenant=tenant, user=StaffFactory())
    give(custom, ["view_sale", "add_sale"])  # matches no preset: left alone
    december = EmployeeFactory(tenant=tenant, user=StaffFactory())
    give(december, migration.DECEMBER["omborchi"])

    migration.upgrade(django_apps, Editor())

    assert held(kassir) == existing(migration.NOW["kassir"])
    assert existing(migration.NOW["menejer"]) | {"pay_supplier"} == held(menejer)
    for code in existing(["manage_promotions", "manage_bonus", "use_bonus", "manage_stock_norms", "give_discount"]):
        assert code in held(menejer)
    assert held(admin) == set(Permission.objects.values_list("codename", flat=True))
    assert held(custom) == {"view_sale", "add_sale"}
    assert held(december) == existing(migration.NOW["omborchi"])

    rows = AuditLog.objects.filter(changes__operation="role_preset_upgrade")
    assert rows.count() == 4
    assert rows.get(target_id=str(kassir.pk)).changes["added"] == ["inventory.count_stock"]


def test_upgrade_is_idempotent_and_skips_owners(tenant, owner):
    worker = EmployeeFactory(tenant=tenant, user=StaffFactory())
    give(worker, migration.OCTOBER["katta_kassir"])
    migration.upgrade(django_apps, Editor())
    first = held(worker)
    migration.upgrade(django_apps, Editor())
    assert held(worker) == first
    assert AuditLog.objects.filter(changes__operation="role_preset_upgrade").count() == 1
    assert not tenant.owner.employments.get(tenant=tenant).permissions.exists()


def test_inactive_staff_are_left_alone(tenant):
    gone = EmployeeFactory(tenant=tenant, user=StaffFactory(), is_active=False)
    give(gone, migration.OCTOBER["kassir"])
    migration.upgrade(django_apps, Editor())
    assert held(gone) == existing(migration.OCTOBER["kassir"])

