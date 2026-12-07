import uuid
from datetime import date
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.core.models import AuditAction, AuditLog
from apps.inventory.models import Stock, StockBatch, StockMovement, Supplier, WarehouseDocument
from apps.inventory.services import StockService
from apps.permissions.models import Permission
from tests.factories import EmployeeFactory, ProductVariantFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

URL = "/api/v1/inventory/documents/"


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        # Transactional tests elsewhere may flush seeded rows; recreate the one needed.
        permission, _ = Permission.objects.get_or_create(
            category=category, codename=codename, defaults={"name": codename}
        )
        employee.permissions.add(permission)
    return user


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def quantity(tenant, variant):
    row = Stock.objects.filter(tenant=tenant, product_variant=variant).first()
    return row.quantity if row else Decimal("0")


@pytest.fixture
def owner_client(tenant):
    return client_for(tenant.owner)


@pytest.fixture
def supplier(tenant):
    return Supplier.objects.create(tenant=tenant, name="Baraka Savdo", tax_id="301234567")


def intake_payload(supplier, *variants):
    return {
        "kind": "intake",
        "supplier_id": supplier.pk if supplier else None,
        "invoice_number": "NK-77",
        "invoice_date": "2026-12-01",
        "note": "Dekabr partiyasi",
        "lines": [
            {
                "product_variant_id": variant.pk,
                "quantity": str(10 * (i + 1)),
                "cost_price": "9000.00",
                "batch_code": f"P{i}",
                "expires_on": "2027-06-01",
            }
            for i, variant in enumerate(variants)
        ],
    }


def test_intake_draft_changes_nothing_until_completed(owner_client, tenant, supplier):
    first, second = ProductVariantFactory(tenant=tenant), ProductVariantFactory(tenant=tenant)
    created = owner_client.post(URL, intake_payload(supplier, first, second), format="json")
    assert created.status_code == 201, created.data
    assert created.data["display_number"] == "KR-00001"
    assert created.data["status"] == "draft"
    assert created.data["cost_totals"] == {"UZS": "270000.00"}
    assert created.data["sale_totals"] == {"UZS": "360000.00"}
    assert created.data["expected_profit"] == {"UZS": "90000.00"}
    assert [line["stock_quantity"] for line in created.data["lines"]] == ["0.000", "0.000"]
    assert quantity(tenant, first) == 0 and not StockMovement.objects.filter(tenant=tenant).exists()

    document_id = created.data["id"]
    edited = owner_client.patch(
        f"{URL}{document_id}/",
        {"lines": [{"product_variant_id": first.pk, "quantity": "5", "cost_price": "8000"}]},
        format="json",
    )
    assert edited.status_code == 200, edited.data
    assert len(edited.data["lines"]) == 1
    assert edited.data["invoice_number"] == "NK-77"

    completed = owner_client.post(f"{URL}{document_id}/complete/", format="json")
    assert completed.status_code == 200, completed.data
    assert completed.data["status"] == "completed"
    assert completed.data["supplier_name"] == "Baraka Savdo"
    assert quantity(tenant, first) == Decimal("5")
    assert quantity(tenant, second) == 0
    movement = StockMovement.objects.get(tenant=tenant, product_variant=first)
    assert movement.type == StockMovement.TYPE_KIRIM
    assert movement.supplier == "Baraka Savdo"
    assert movement.note == "Hujjat KR-00001 | Ta’minotchi: Baraka Savdo | Faktura: NK-77"
    batch = StockBatch.objects.get(tenant=tenant, product_variant=first)
    assert (batch.cost_price, batch.supplier) == (Decimal("8000.00"), "Baraka Savdo")
    assert completed.data["lines"][0]["movement"] == movement.pk
    log = AuditLog.objects.get(tenant=tenant, action=AuditAction.WAREHOUSE_DOCUMENT_COMPLETE)
    assert log.changes["cost_totals"] == {"UZS": "40000.00"}


def test_completed_document_is_frozen_and_completion_is_replay_safe(owner_client, tenant, supplier):
    variant = ProductVariantFactory(tenant=tenant)
    document_id = owner_client.post(URL, intake_payload(supplier, variant), format="json").data["id"]
    key = str(uuid.uuid4())
    first = owner_client.post(f"{URL}{document_id}/complete/", {"idempotency_key": key}, format="json")
    replay = owner_client.post(f"{URL}{document_id}/complete/", {"idempotency_key": key}, format="json")
    assert first.status_code == replay.status_code == 200
    assert replay.data["status"] == "completed"
    assert StockMovement.objects.filter(tenant=tenant).count() == 1

    again = owner_client.post(f"{URL}{document_id}/complete/", format="json")
    assert again.status_code == 400
    assert owner_client.patch(f"{URL}{document_id}/", {"note": "x"}, format="json").status_code == 400
    assert owner_client.post(f"{URL}{document_id}/cancel/", format="json").status_code == 400


def test_a_failing_line_rolls_back_the_whole_document(owner_client, tenant, tenant_owner_stock):
    ok_variant, short_variant = tenant_owner_stock
    created = owner_client.post(
        URL,
        {
            "kind": "write_off",
            "lines": [
                {"product_variant_id": ok_variant.pk, "quantity": "2", "reason": "damaged"},
                {"product_variant_id": short_variant.pk, "quantity": "9", "reason": "expired", "note": "Ombor"},
            ],
        },
        format="json",
    )
    assert created.status_code == 201, created.data
    assert created.data["display_number"] == "HC-00001"
    failed = owner_client.post(f"{URL}{created.data['id']}/complete/", format="json")
    assert failed.status_code == 400
    assert failed.data["detail"].startswith("2-qator")
    assert "omborda 3 bor, 9 chiqarilmoqda" in failed.data["detail"]
    assert quantity(tenant, ok_variant) == Decimal("10")
    assert not StockMovement.objects.filter(tenant=tenant, type=StockMovement.TYPE_ISROFGARCHILIK).exists()
    assert WarehouseDocument.objects.get(pk=created.data["id"]).status == "draft"

    owner_client.patch(
        f"{URL}{created.data['id']}/",
        {
            "lines": [
                {"product_variant_id": ok_variant.pk, "quantity": "2", "reason": "damaged"},
                {"product_variant_id": short_variant.pk, "quantity": "3", "reason": "expired"},
            ]
        },
        format="json",
    )
    done = owner_client.post(f"{URL}{created.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data
    assert quantity(tenant, short_variant) == 0
    assert [line["cost_price"] for line in done.data["lines"]] == ["5000.00", "7000.00"]
    assert done.data["cost_totals"] == {"UZS": "31000.00"}
    notes = set(StockMovement.objects.filter(tenant=tenant, type="isrofgarchilik").values_list("note", flat=True))
    assert notes == {"Hujjat HC-00001 | Buzilgan, singan", "Hujjat HC-00001 | Muddati o‘tgan"}


@pytest.fixture
def tenant_owner_stock(tenant):
    ok_variant, short_variant = ProductVariantFactory(tenant=tenant), ProductVariantFactory(tenant=tenant)
    StockService.intake(
        tenant=tenant,
        product_variant=ok_variant,
        quantity=Decimal("10"),
        cost_price=Decimal("5000"),
        created_by=tenant.owner,
    )
    StockService.intake(
        tenant=tenant,
        product_variant=short_variant,
        quantity=Decimal("3"),
        cost_price=Decimal("7000"),
        created_by=tenant.owner,
    )
    return ok_variant, short_variant


def test_supplier_return_takes_the_chosen_batch_and_names_the_supplier(owner_client, tenant, supplier):
    variant = ProductVariantFactory(tenant=tenant)
    StockService.intake(
        tenant=tenant,
        product_variant=variant,
        quantity=Decimal("4"),
        cost_price=Decimal("1000"),
        created_by=tenant.owner,
        batch_code="A",
    )
    StockService.intake(
        tenant=tenant,
        product_variant=variant,
        quantity=Decimal("4"),
        cost_price=Decimal("3000"),
        created_by=tenant.owner,
        batch_code="B",
    )
    later = StockBatch.objects.get(tenant=tenant, product_variant=variant, batch_code="B")
    no_supplier = owner_client.post(
        URL, {"kind": "supplier_return", "lines": [{"product_variant_id": variant.pk, "quantity": "1"}]}, format="json"
    )
    assert owner_client.post(f"{URL}{no_supplier.data['id']}/complete/", format="json").status_code == 400

    created = owner_client.post(
        URL,
        {
            "kind": "supplier_return",
            "supplier_id": supplier.pk,
            "lines": [{"product_variant_id": variant.pk, "quantity": "2", "batch_id": later.pk}],
        },
        format="json",
    )
    assert created.data["display_number"] == "QT-00002"
    assert created.data["lines"][0]["cost_price"] == "3000.00"
    done = owner_client.post(f"{URL}{created.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data
    later.refresh_from_db()
    assert later.quantity == Decimal("2")
    movement = StockMovement.objects.get(tenant=tenant, type=StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH)
    assert movement.supplier == "Baraka Savdo"
    assert done.data["cost_totals"] == {"UZS": "6000.00"}


def test_numbers_run_per_kind_and_drafts_can_be_cancelled(owner_client, tenant):
    variant = ProductVariantFactory(tenant=tenant)
    line = {"product_variant_id": variant.pk, "quantity": "1", "cost_price": "1"}
    numbers = [
        owner_client.post(URL, {"kind": "intake", "lines": [line]}, format="json").data["display_number"]
        for _ in range(2)
    ]
    write_off = owner_client.post(
        URL, {"kind": "write_off", "lines": [{"product_variant_id": variant.pk, "quantity": "1"}]}, format="json"
    )
    assert numbers == ["KR-00001", "KR-00002"]
    assert write_off.data["display_number"] == "HC-00001"
    cancelled = owner_client.post(f"{URL}{write_off.data['id']}/cancel/", {"reason": "Xato kiritildi"}, format="json")
    assert cancelled.status_code == 200
    assert (cancelled.data["status"], cancelled.data["cancel_reason"]) == ("cancelled", "Xato kiritildi")
    assert owner_client.post(f"{URL}{write_off.data['id']}/complete/", format="json").status_code == 400

    listed = owner_client.get(URL, {"kind": "intake"})
    assert [row["display_number"] for row in listed.data["results"]] == ["KR-00002", "KR-00001"]
    assert owner_client.get(URL, {"status": "cancelled"}).data["count"] == 1
    assert [row["display_number"] for row in owner_client.get(URL, {"search": "2"}).data["results"]] == ["KR-00002"]
    assert owner_client.get(URL, {"kind": "nope"}).status_code == 400


def test_line_rules_are_checked_when_the_draft_is_saved(owner_client, tenant):
    piece = ProductVariantFactory(tenant=tenant)
    other_shop_variant = ProductVariantFactory(tenant=TenantFactory())
    fractional = owner_client.post(
        URL,
        {"kind": "intake", "lines": [{"product_variant_id": piece.pk, "quantity": "1.5", "cost_price": "1"}]},
        format="json",
    )
    assert fractional.status_code == 400 and "butun son" in fractional.data["detail"]
    foreign = owner_client.post(
        URL,
        {"kind": "intake", "lines": [{"product_variant_id": other_shop_variant.pk, "quantity": "1"}]},
        format="json",
    )
    assert foreign.status_code == 400
    reason_on_intake = owner_client.post(
        URL,
        {"kind": "intake", "lines": [{"product_variant_id": piece.pk, "quantity": "1", "reason": "lost"}]},
        format="json",
    )
    assert reason_on_intake.status_code == 400
    missing_cost = owner_client.post(
        URL, {"kind": "intake", "lines": [{"product_variant_id": piece.pk, "quantity": "1"}]}, format="json"
    )
    assert missing_cost.status_code == 201
    refused = owner_client.post(f"{URL}{missing_cost.data['id']}/complete/", format="json")
    assert refused.status_code == 400 and "kirim narxini" in refused.data["detail"]
    empty = owner_client.post(URL, {"kind": "write_off"}, format="json")
    assert owner_client.post(f"{URL}{empty.data['id']}/complete/", format="json").status_code == 400


def test_each_kind_needs_its_own_permission(tenant):
    variant = ProductVariantFactory(tenant=tenant)
    adjust_only = client_for(staff_with(tenant, "inventory.view_stock", "inventory.adjust_stock"))
    intake_only = client_for(staff_with(tenant, "inventory.view_stock", "inventory.add_stock_intake"))
    viewer = client_for(staff_with(tenant, "inventory.view_stock"))
    line = {"product_variant_id": variant.pk, "quantity": "1", "cost_price": "10"}
    assert adjust_only.post(URL, {"kind": "intake", "lines": [line]}, format="json").status_code == 403
    assert intake_only.post(URL, {"kind": "write_off", "lines": []}, format="json").status_code == 403
    assert viewer.post(URL, {"kind": "intake", "lines": [line]}, format="json").status_code == 403
    created = intake_only.post(URL, {"kind": "intake", "lines": [line]}, format="json")
    assert created.status_code == 201
    assert adjust_only.post(f"{URL}{created.data['id']}/complete/", format="json").status_code == 403
    assert viewer.get(f"{URL}{created.data['id']}/").status_code == 200


def test_cost_and_supplier_stay_hidden_without_their_permissions(owner_client, tenant, supplier):
    variant = ProductVariantFactory(tenant=tenant)
    document_id = owner_client.post(URL, intake_payload(supplier, variant), format="json").data["id"]
    viewer = client_for(staff_with(tenant, "inventory.view_stock", "inventory.add_stock_intake"))
    detail = viewer.get(f"{URL}{document_id}/").data
    for field in ("cost_totals", "expected_profit", "supplier", "supplier_name", "supplier_tax_id"):
        assert field not in detail
    assert "cost_price" not in detail["lines"][0] and "cost_total" not in detail["lines"][0]
    row = viewer.get(URL).data["results"][0]
    assert "cost_totals" not in row and "supplier_name" not in row
    choose = viewer.post(URL, intake_payload(supplier, variant), format="json")
    assert choose.status_code == 403
    assert viewer.post(f"{URL}{document_id}/complete/", format="json").status_code == 403


def test_other_shops_documents_are_invisible(owner_client, tenant):
    other = TenantFactory()
    variant = ProductVariantFactory(tenant=other)
    foreign = WarehouseDocument.objects.create(tenant=other, kind="intake", number=1, created_by=other.owner)
    foreign.lines.create(position=1, product_variant=variant, quantity=1, cost_price=1)
    assert owner_client.get(f"{URL}{foreign.pk}/").status_code == 404
    assert owner_client.post(f"{URL}{foreign.pk}/complete/", format="json").status_code == 404
    assert owner_client.get(f"{URL}{foreign.pk}/export/").status_code == 404
    assert owner_client.get(URL).data["count"] == 0
    foreign_supplier = Supplier.objects.create(tenant=other, name="Begona")
    response = owner_client.post(URL, {"kind": "intake", "supplier_id": foreign_supplier.pk}, format="json")
    assert response.status_code == 400


def test_excel_export_lists_every_line(owner_client, tenant, supplier):
    from io import BytesIO

    from openpyxl import load_workbook

    first, second = ProductVariantFactory(tenant=tenant), ProductVariantFactory(tenant=tenant)
    document_id = owner_client.post(URL, intake_payload(supplier, first, second), format="json").data["id"]
    response = owner_client.get(f"{URL}{document_id}/export/")
    assert response.status_code == 200
    assert response["Content-Disposition"] == 'attachment; filename="ilbi-KR-00001.xlsx"'
    workbook = load_workbook(BytesIO(response.content))
    sheet = workbook["KR-00001"]
    assert sheet["A1"].value == "Kirim hujjati KR-00001"
    assert sheet["A2"].value == f"{tenant.name} · Holat: Qoralama · Ta’minotchi: Baraka Savdo · Faktura raqami: NK-77 · Faktura sanasi: 01.12.2026"
    from tests.excel import footer, table

    header, rows = table(sheet)
    assert header[:2] == ("Mahsulot", "№")
    assert len(rows) == 2
    assert rows[0][7] == 10 and rows[1][7] == 20
    kirim = header.index("Kirim summasi")
    assert footer(sheet)["Jami · UZS"][kirim] == 270000
    summary = [row for row in workbook["Hisobot"].iter_rows(values_only=True)]
    assert ("Ta’minotchi", "Baraka Savdo") in summary
    assert ("Kirim summasi · UZS", 270000) in summary


def test_archived_supplier_blocks_new_documents(owner_client, tenant, supplier):
    supplier.is_active = False
    supplier.save()
    response = owner_client.post(URL, {"kind": "intake", "supplier_id": supplier.pk}, format="json")
    assert response.status_code == 400 and "arxivlangan" in response.data["detail"]


def test_invoice_date_is_kept(owner_client, tenant, supplier):
    variant = ProductVariantFactory(tenant=tenant)
    data = owner_client.post(URL, intake_payload(supplier, variant), format="json").data
    assert data["invoice_date"] == date(2026, 12, 1).isoformat()


def test_a_hidden_purchase_price_survives_a_resave(owner_client, tenant, supplier):
    variant = ProductVariantFactory(tenant=tenant)
    created = owner_client.post(URL, intake_payload(supplier, variant), format="json").data
    clerk = client_for(staff_with(tenant, "inventory.view_stock", "inventory.add_stock_intake", "inventory.view_supplier"))
    line = clerk.get(f"{URL}{created['id']}/").data["lines"][0]
    assert "cost_price" not in line
    resaved = clerk.patch(
        f"{URL}{created['id']}/",
        {"lines": [{"id": line["id"], "product_variant_id": variant.pk, "quantity": "12"}]},
        format="json",
    )
    assert resaved.status_code == 200, resaved.data
    assert owner_client.get(f"{URL}{created['id']}/").data["lines"][0]["cost_price"] == "9000.00"
    other = ProductVariantFactory(tenant=tenant)
    swapped = clerk.patch(
        f"{URL}{created['id']}/",
        {"lines": [{"id": resaved.data["lines"][0]["id"], "product_variant_id": other.pk, "quantity": "1"}]},
        format="json",
    )
    assert swapped.status_code == 200
    assert owner_client.get(f"{URL}{created['id']}/").data["lines"][0]["cost_price"] is None
