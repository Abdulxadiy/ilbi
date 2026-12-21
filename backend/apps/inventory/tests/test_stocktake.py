import io
import uuid
from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook, load_workbook

from apps.core.models import AuditAction, AuditLog
from apps.inventory.models import StockMovement, Supplier, WarehouseDocument, WarehouseDocumentLine
from apps.inventory.services import StockService
from apps.inventory.services.stocktake_service import ZEROED_NOTE
from tests.excel import footer, table
from tests.factories import CategoryFactory, ProductVariantFactory, TenantFactory

from .test_warehouse_documents import client_for, quantity, staff_with

pytestmark = pytest.mark.django_db

URL = "/api/v1/inventory/documents/"


def variant(tenant, category=None, unit="dona", **extra):
    if category is not None:
        return ProductVariantFactory(product__category=category, unit=unit, **extra)
    return ProductVariantFactory(product__category__tenant=tenant, unit=unit, **extra)


def stock(tenant, item, amount, cost="9000.00", supplier=""):
    StockService.intake(
        tenant=tenant,
        product_variant=item,
        quantity=Decimal(amount),
        cost_price=Decimal(cost),
        created_by=tenant.owner,
        supplier=supplier,
    )


def sell(tenant, item, amount):
    # Any outgoing movement after counting stands in for a sale here.
    StockService.write_off(tenant=tenant, product_variant=item, quantity=Decimal(amount), created_by=tenant.owner)


def new_stocktake(client, **extra):
    response = client.post(URL, {"kind": "stocktake", "note": "Yil yakuni", **extra}, format="json")
    assert response.status_code == 201, response.data
    return response.data


def count(client, document_id, **body):
    return client.post(f"{URL}{document_id}/counts/", body, format="json")


def counts(client, document_id, **params):
    response = client.get(f"{URL}{document_id}/counts/", params)
    assert response.status_code == 200, response.data
    return {row["product_variant"]: row for row in response.data["results"]}


def xlsx(rows):
    workbook = Workbook()
    sheet = workbook.active
    for row in rows:
        sheet.append(row)
    output = io.BytesIO()
    workbook.save(output)
    return SimpleUploadedFile(
        "sanash.xlsx", output.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )


def test_counts_change_nothing_until_the_stocktake_is_completed(tenant):
    owner = client_for(tenant.owner)
    milk, bread, salt = variant(tenant), variant(tenant, barcode="4780001112223"), variant(tenant)
    rice = variant(tenant, unit="kg")
    stock(tenant, milk, "10")
    stock(tenant, bread, "5", cost="3000.00")
    stock(tenant, salt, "3")
    stock(tenant, rice, "2.5", cost="14000.00")

    document = new_stocktake(owner)
    assert document["display_number"] == "IN-00001"
    assert document["kind_label"] == "Inventarizatsiya"
    assert document["lines"] == []
    assert document["stocktake"]["counted_lines"] == 0
    assert document["stocktake"]["uncounted_lines"] == 4
    doc_id = document["id"]

    # Three scans of milk add up; a typed quantity then replaces the count.
    for _ in range(3):
        scanned = count(owner, doc_id, product_variant_id=milk.pk, quantity="1", mode="add")
        assert scanned.status_code == 200, scanned.data
    assert scanned.data["quantity"] == "3.000"
    assert scanned.data["expected_quantity"] == "10.000"
    typed = count(owner, doc_id, product_variant_id=milk.pk, quantity="8")
    assert typed.data["quantity"] == "8.000" and typed.data["difference"] == "-2.000"
    assert typed.data["difference_sale"] == "-24000.00" and typed.data["difference_cost"] == "-18000.00"
    by_barcode = count(owner, doc_id, barcode="4780001112223", quantity="7")
    assert by_barcode.status_code == 200 and by_barcode.data["product_variant"] == bread.pk
    assert count(owner, doc_id, product_variant_id=rice.pk, quantity="2.25").status_code == 200

    rows = counts(owner, doc_id)
    assert set(rows) == {milk.pk, bread.pk, rice.pk}
    assert set(counts(owner, doc_id, difference="shortage")) == {milk.pk, rice.pk}
    assert set(counts(owner, doc_id, difference="surplus")) == {bread.pk}
    assert set(counts(owner, doc_id, search="4780001112223")) == {bread.pk}

    detail = owner.get(f"{URL}{doc_id}/").data
    assert detail["stocktake"] | {"shortage_sale": None, "surplus_sale": None} == {
        "counted_lines": 3,
        "shortage_lines": 2,
        "surplus_lines": 1,
        "equal_lines": 0,
        "changed_lines": 0,
        "uncounted_lines": 1,
        "lines_without_cost": 0,
        "shortage_sale": None,
        "surplus_sale": None,
    }
    # Shortage: milk 2 × 12 000 and rice 0.25 × 12 000; surplus: bread 2 × 12 000.
    assert detail["stocktake"]["shortage_sale"] == {"UZS": "27000.00"}
    assert detail["stocktake"]["surplus_sale"] == {"UZS": "24000.00"}
    assert detail["stocktake_cost"] == {"shortage": {"UZS": "21500.00"}, "surplus": {"UZS": "6000.00"}}
    assert detail["cost_totals"] == {"UZS": "-15500.00"}
    assert [quantity(tenant, item) for item in (milk, bread, salt, rice)] == [10, 5, 3, Decimal("2.5")]

    completed = owner.post(f"{URL}{doc_id}/complete/", {}, format="json")
    assert completed.status_code == 200, completed.data
    assert completed.data["status"] == "completed"
    assert [quantity(tenant, item) for item in (milk, bread, salt, rice)] == [8, 7, 3, Decimal("2.25")]
    movements = StockMovement.objects.filter(tenant=tenant, type=StockMovement.TYPE_TUZATISH).order_by("pk")
    assert [(m.product_variant_id, m.direction, m.quantity) for m in movements] == sorted(
        [(milk.pk, "out", Decimal("2")), (bread.pk, "in", Decimal("2")), (rice.pk, "out", Decimal("0.25"))]
    )
    assert movements.get(product_variant=milk).note == "Inventarizatsiya IN-00001 | sanaldi 8, kutilgan 10"
    # Completed: the shortage is valued at the batches taken, the surplus at the last purchase price.
    assert completed.data["stocktake_cost"] == {"shortage": {"UZS": "21500.00"}, "surplus": {"UZS": "6000.00"}}
    log = AuditLog.objects.get(action=AuditAction.WAREHOUSE_DOCUMENT_COMPLETE, target_id=str(doc_id))
    assert log.changes["shortage_lines"] == 2 and log.changes["surplus_lines"] == 1

    listed = owner.get(URL, {"kind": "stocktake"}).data["results"]
    assert listed[0]["cost_totals"] == {"UZS": "-15500.00"} and listed[0]["lines_count"] == 3

    again = count(owner, doc_id, product_variant_id=salt.pk, quantity="1")
    assert again.status_code == 400
    assert "yakunlangan" in again.data["detail"]


def test_sales_made_after_counting_are_kept(tenant):
    owner = client_for(tenant.owner)
    milk, bread, salt = variant(tenant), variant(tenant), variant(tenant)
    stock(tenant, milk, "10")
    stock(tenant, bread, "5")
    stock(tenant, salt, "3")
    doc_id = new_stocktake(owner)["id"]
    count(owner, doc_id, product_variant_id=milk.pk, quantity="10")
    count(owner, doc_id, product_variant_id=bread.pk, quantity="4")
    count(owner, doc_id, product_variant_id=salt.pk, quantity="0")
    sell(tenant, milk, "2")
    sell(tenant, bread, "1")
    sell(tenant, salt, "3")

    detail = owner.get(f"{URL}{doc_id}/").data
    assert detail["stocktake"]["changed_lines"] == 3
    changed = counts(owner, doc_id, difference="changed")
    assert set(changed) == {milk.pk, bread.pk, salt.pk}
    assert changed[milk.pk]["stock_changed"] is True and changed[milk.pk]["stock_quantity"] == "8.000"

    # Salt was counted as missing, then its last 3 left: the shortage cannot be written.
    refused = owner.post(f"{URL}{doc_id}/complete/", {}, format="json")
    assert refused.status_code == 400
    assert "qayta sanang" in refused.data["detail"]
    assert [quantity(tenant, item) for item in (milk, bread, salt)] == [8, 4, 0]
    assert WarehouseDocument.objects.get(pk=doc_id).status == "draft"

    count(owner, doc_id, product_variant_id=salt.pk, quantity="0")
    completed = owner.post(f"{URL}{doc_id}/complete/", {}, format="json")
    assert completed.status_code == 200, completed.data
    # Milk matched when counted, so the 2 sold since stay sold; bread loses its 1 missing piece.
    assert [quantity(tenant, item) for item in (milk, bread, salt)] == [8, 3, 0]
    assert completed.data["stocktake"]["equal_lines"] == 2


def test_scope_uncounted_list_and_writing_zero_for_what_nobody_found(tenant):
    owner = client_for(tenant.owner)
    drinks = CategoryFactory(tenant=tenant, name="Ichimliklar")
    juices = CategoryFactory(tenant=tenant, name="Sharbatlar", parent=drinks)
    bakery = CategoryFactory(tenant=tenant, name="Non")
    water, juice, empty, loaf = (
        variant(tenant, drinks),
        variant(tenant, juices),
        variant(tenant, drinks),
        variant(tenant, bakery),
    )
    stock(tenant, water, "6")
    stock(tenant, juice, "4")
    stock(tenant, loaf, "9")
    doc_id = new_stocktake(owner, scope_category_id=drinks.pk)["id"]
    detail = owner.get(f"{URL}{doc_id}/").data
    assert (detail["scope_category_name"], detail["scope_label"]) == ("Ichimliklar", "Kategoriya: Ichimliklar")
    count(owner, doc_id, product_variant_id=water.pk, quantity="6")

    uncounted = owner.get(f"{URL}{doc_id}/uncounted/").data
    assert [row["product_variant"] for row in uncounted["results"]] == [juice.pk]
    assert uncounted["results"][0]["stock_quantity"] == "4.000"
    assert empty.pk not in {row["product_variant"] for row in uncounted["results"]}

    zeroed = owner.post(f"{URL}{doc_id}/uncounted/zero/")
    assert zeroed.status_code == 200 and zeroed.data == {"added": 1}
    line = WarehouseDocumentLine.objects.get(document_id=doc_id, product_variant=juice)
    assert (line.quantity, line.expected_quantity, line.note) == (0, 4, ZEROED_NOTE)
    assert owner.get(f"{URL}{doc_id}/uncounted/").data["count"] == 0
    assert owner.post(f"{URL}{doc_id}/complete/", {}, format="json").status_code == 200
    assert [quantity(tenant, item) for item in (water, juice, loaf)] == [6, 0, 9]


def test_a_supplier_scope_covers_the_goods_still_held_from_that_supplier(tenant):
    owner = client_for(tenant.owner)
    baraka = Supplier.objects.create(tenant=tenant, name="Baraka Savdo")
    theirs, other = variant(tenant), variant(tenant)
    stock(tenant, theirs, "5", supplier="baraka savdo")
    stock(tenant, other, "5", supplier="Boshqa")
    doc_id = new_stocktake(owner, scope_supplier_id=baraka.pk)["id"]
    uncounted = owner.get(f"{URL}{doc_id}/uncounted/").data["results"]
    assert [row["product_variant"] for row in uncounted] == [theirs.pk]
    # Without the right to see suppliers the part is named, the supplier is not.
    viewer = client_for(staff_with(tenant, "inventory.view_stock"))
    hidden = viewer.get(f"{URL}{doc_id}/").data
    assert hidden["scope_label"] == "Bitta ta’minotchi tovarlari" and "scope_supplier_name" not in hidden
    both = {"kind": "stocktake", "scope_supplier_id": baraka.pk, "scope_category_id": theirs.product.category_id}
    both = owner.post(URL, both, format="json")
    assert both.status_code == 400


def test_counters_count_blind_and_cannot_change_stock(tenant):
    owner = client_for(tenant.owner)
    milk, bread = variant(tenant), variant(tenant)
    stock(tenant, milk, "10")
    stock(tenant, bread, "5")
    doc_id = new_stocktake(owner)["id"]
    counter_user = staff_with(tenant, "inventory.count_stock")
    counter = client_for(counter_user)

    opened = counter.get(f"{URL}open-stocktakes/")
    assert opened.status_code == 200
    assert [(row["id"], row["scope_label"], row["completion_pending"]) for row in opened.data] == [
        (doc_id, "Barcha tovarlar", False)
    ]
    counted = count(counter, doc_id, product_variant_id=milk.pk, quantity="9")
    assert counted.status_code == 200, counted.data
    assert "expected_quantity" not in counted.data and "difference" not in counted.data
    assert "cost_price" not in counted.data
    # The page offers to remove only the counter's own lines.
    assert counted.data["counted_by"] == counter_user.pk
    listed = counter.get(f"{URL}{doc_id}/counts/").data["results"]
    assert [row["quantity"] for row in listed] == ["9.000"] and "stock_quantity" not in listed[0]
    assert counter.get(f"{URL}{doc_id}/counts/", {"difference": "shortage"}).status_code == 403
    uncounted = counter.get(f"{URL}{doc_id}/uncounted/").data["results"]
    assert [row["product_variant"] for row in uncounted] == [bread.pk] and "stock_quantity" not in uncounted[0]

    assert counter.get(f"{URL}{doc_id}/").status_code == 403
    assert counter.post(f"{URL}{doc_id}/complete/", {}, format="json").status_code == 403
    assert counter.post(f"{URL}{doc_id}/uncounted/zero/").status_code == 403
    assert counter.post(URL, {"kind": "stocktake"}, format="json").status_code == 403

    # A counter removes their own mistaken line, not someone else's.
    owners_line = count(owner, doc_id, product_variant_id=bread.pk, quantity="5").data["id"]
    own_line = counted.data["id"]
    refused = counter.delete(f"{URL}{doc_id}/counts/{owners_line}/")
    assert refused.status_code == 400
    assert counter.delete(f"{URL}{doc_id}/counts/{own_line}/").status_code == 204
    assert owner.delete(f"{URL}{doc_id}/counts/{owners_line}/").status_code == 204

    cashier = client_for(staff_with(tenant, "sales.add_sale"))
    assert count(cashier, doc_id, product_variant_id=milk.pk, quantity="1").status_code == 403
    assert quantity(tenant, milk) == 10


def test_count_input_is_checked(tenant):
    owner = client_for(tenant.owner)
    piece, weight = variant(tenant), variant(tenant, unit="kg")
    foreign = ProductVariantFactory(product__category__tenant=TenantFactory())
    doc_id = new_stocktake(owner)["id"]
    fractional = count(owner, doc_id, product_variant_id=piece.pk, quantity="1.5")
    assert fractional.status_code == 400 and "butun" in fractional.data["detail"]
    assert count(owner, doc_id, product_variant_id=weight.pk, quantity="1.5").status_code == 200
    assert count(owner, doc_id, product_variant_id=piece.pk, quantity="-1").status_code == 400
    assert count(owner, doc_id, product_variant_id=piece.pk, quantity="0", mode="add").status_code == 400
    missing = count(owner, doc_id, barcode="0000000000000", quantity="1")
    assert missing.status_code == 404 and missing.data["code"] == "barcode_not_found"
    assert count(owner, doc_id, product_variant_id=foreign.pk, quantity="1").status_code == 404
    assert count(owner, doc_id, product_variant_id=piece.pk, barcode="1", quantity="1").status_code == 400
    # A zero count is a real count: the product was looked for and not found.
    assert count(owner, doc_id, product_variant_id=piece.pk, quantity="0").data["quantity"] == "0.000"

    supplier = Supplier.objects.create(tenant=tenant, name="Baraka")
    assert owner.post(URL, {"kind": "stocktake", "supplier_id": supplier.pk}, format="json").status_code == 400
    with_lines = owner.post(
        URL, {"kind": "stocktake", "lines": [{"product_variant_id": piece.pk, "quantity": "1"}]}, format="json"
    )
    assert with_lines.status_code == 400
    category = piece.product.category
    assert owner.post(URL, {"kind": "write_off", "scope_category_id": category.pk}, format="json").status_code == 400
    # Even an empty list is refused: it would wipe what people counted.
    assert owner.patch(f"{URL}{doc_id}/", {"lines": []}, format="json").status_code == 400
    blocked = owner.patch(
        f"{URL}{doc_id}/", {"lines": [{"product_variant_id": piece.pk, "quantity": "2"}]}, format="json"
    )
    assert blocked.status_code == 400
    rescoped = owner.patch(f"{URL}{doc_id}/", {"scope_category_id": category.pk}, format="json")
    assert rescoped.status_code == 200 and rescoped.data["scope_category"] == category.pk


def test_a_repeated_scan_with_the_same_key_is_counted_once(tenant):
    owner = client_for(tenant.owner)
    milk = variant(tenant)
    doc_id = new_stocktake(owner)["id"]
    key = str(uuid.uuid4())
    first = count(owner, doc_id, product_variant_id=milk.pk, quantity="1", mode="add", idempotency_key=key)
    replay = count(owner, doc_id, product_variant_id=milk.pk, quantity="1", mode="add", idempotency_key=key)
    assert first.status_code == replay.status_code == 200
    assert replay.data["id"] == first.data["id"] and replay.data["quantity"] == "1.000"
    conflict = count(owner, doc_id, product_variant_id=milk.pk, quantity="2", mode="add", idempotency_key=key)
    assert conflict.status_code == 409
    assert WarehouseDocumentLine.objects.get(document_id=doc_id).quantity == 1


def test_counts_import_from_excel_and_the_template_round_trips(tenant):
    owner = client_for(tenant.owner)
    milk = variant(tenant, barcode="4780000000017")
    bread = variant(tenant)
    rice = variant(tenant, unit="kg", barcode="4780000000024")
    stock(tenant, milk, "4")
    stock(tenant, bread, "6")
    doc_id = new_stocktake(owner)["id"]
    count(owner, doc_id, product_variant_id=bread.pk, quantity="2")

    template = owner.get(f"{URL}{doc_id}/count-template/")
    assert template.status_code == 200
    sheet = load_workbook(io.BytesIO(template.content)).worksheets[0]
    rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
    assert rows[0] == ["Mahsulot", "Variant", "Kategoriya", "SKU", "Shtrix-kod", "Birlik", "Sanalgan"]
    by_sku = {row[3]: row for row in rows[1:]}
    assert by_sku[bread.sku][6] == 2 and by_sku[milk.sku][6] is None and by_sku[milk.sku][4] == "4780000000017"

    bad = owner.post(
        f"{URL}{doc_id}/import/",
        {
            "file": xlsx(
                [["Shtrix-kod", "SKU", "Sanalgan"], ["999", "", "1"], ["", bread.sku, "1.5"], ["", bread.sku, "bir"]]
            )
        },
        format="multipart",
    )
    assert bad.status_code == 400
    assert [row["row"] for row in bad.data["rows"]] == [2, 3, 4]
    assert WarehouseDocumentLine.objects.get(document_id=doc_id, product_variant=bread).quantity == 2

    upload = xlsx(
        [
            ["Shtrix-kod", "SKU", "Sanalgan"],
            ["4780000000017", "", "3"],
            ["", bread.sku, "5"],
            ["4780000000017", "", "1"],
            ["4780000000024", "", ""],
            ["4780000000024", "", "0,75"],
        ]
    )
    imported = owner.post(f"{URL}{doc_id}/import/", {"file": upload}, format="multipart")
    assert imported.status_code == 200, imported.data
    assert imported.data == {"added": 2, "updated": 1}
    rows = {line.product_variant_id: line for line in WarehouseDocumentLine.objects.filter(document_id=doc_id)}
    assert (rows[milk.pk].quantity, rows[milk.pk].expected_quantity) == (4, 4)
    assert rows[bread.pk].quantity == 5 and rows[rice.pk].quantity == Decimal("0.75")

    added = owner.post(
        f"{URL}{doc_id}/import/", {"file": xlsx([["SKU", "Soni"], [bread.sku, "2"]]), "mode": "add"}, format="multipart"
    )
    assert added.data == {"added": 0, "updated": 1}
    assert WarehouseDocumentLine.objects.get(document_id=doc_id, product_variant=bread).quantity == 7
    clerk = client_for(staff_with(tenant, "inventory.count_stock"))
    upload = xlsx([["SKU", "Sanalgan"], [bread.sku, "1"]])
    assert clerk.post(f"{URL}{doc_id}/import/", {"file": upload}, format="multipart").status_code == 403


def test_the_excel_act_shows_differences_and_hides_cost_without_permission(tenant):
    owner = client_for(tenant.owner)
    milk = variant(tenant)
    stock(tenant, milk, "10")
    doc_id = new_stocktake(owner)["id"]
    count(owner, doc_id, product_variant_id=milk.pk, quantity="7")
    owner.post(f"{URL}{doc_id}/complete/", {}, format="json")

    exported = owner.get(f"{URL}{doc_id}/export/")
    assert exported.status_code == 200
    sheet = load_workbook(io.BytesIO(exported.content)).worksheets[0]
    assert sheet["A1"].value.startswith("Inventarizatsiya dalolatnomasi ")
    header, rows = table(sheet)
    values = dict(zip(header, rows[0], strict=True))
    assert (values["Kutilgan"], values["Sanalgan"], values["Farq"]) == (10, 7, -3)
    assert values["Farq (asl narxda)"] == -27000 and values["Farq (sotuv narxi)"] == -36000
    assert footer(sheet)["Farq summasi · UZS"][header.index("Farq (asl narxda)")] == -27000

    viewer = client_for(staff_with(tenant, "inventory.view_stock"))
    hidden = load_workbook(io.BytesIO(viewer.get(f"{URL}{doc_id}/export/").content)).worksheets[0]
    assert "Asl narx" not in table(hidden)[0]
    detail = viewer.get(f"{URL}{doc_id}/").data
    assert "stocktake_cost" not in detail and detail["stocktake"]["shortage_lines"] == 1


@pytest.fixture
def background(monkeypatch):
    """Every completion with a difference goes to the (recorded, not run) background worker."""
    from api.v1.inventory.views import stocktake_views
    from apps.inventory import tasks

    queued = []
    monkeypatch.setattr(stocktake_views, "SYNC_COMPLETE_LIMIT", 0)
    monkeypatch.setattr(tasks.complete_stocktake_task, "delay", lambda *args: queued.append(args))
    return queued


def test_a_large_stocktake_is_completed_by_the_background_worker(tenant, background):
    from apps.inventory.tasks import complete_stocktake_task

    owner = client_for(tenant.owner)
    milk, bread, salt = variant(tenant), variant(tenant), variant(tenant)
    for item in (milk, bread, salt):
        stock(tenant, item, "10")
    doc_id = new_stocktake(owner)["id"]
    count(owner, doc_id, product_variant_id=milk.pk, quantity="8")
    count(owner, doc_id, product_variant_id=bread.pk, quantity="9")

    queued = owner.post(f"{URL}{doc_id}/complete/", {}, format="json")
    assert queued.status_code == 202, queued.data
    assert (queued.data["status"], queued.data["completion_pending"]) == ("draft", True)
    assert background == [(doc_id, tenant.owner.pk)]
    # Counters see it in the open list as being completed.
    opened = owner.get(f"{URL}open-stocktakes/").data
    assert [(row["id"], row["completion_pending"]) for row in opened] == [(doc_id, True)]
    # Nothing may change the draft until the worker is done.
    busy = count(owner, doc_id, product_variant_id=salt.pk, quantity="1")
    assert busy.status_code == 400 and "yakunlanmoqda" in busy.data["detail"]
    assert owner.post(f"{URL}{doc_id}/cancel/", {}, format="json").status_code == 400
    assert owner.post(f"{URL}{doc_id}/complete/", {}, format="json").status_code == 400
    assert owner.post(f"{URL}{doc_id}/uncounted/zero/").status_code == 400
    assert [quantity(tenant, item) for item in (milk, bread, salt)] == [10, 10, 10]

    assert complete_stocktake_task(doc_id, tenant.owner.pk) == {"completed": True}
    detail = owner.get(f"{URL}{doc_id}/").data
    assert (detail["status"], detail["completion_pending"], detail["completion_error"]) == ("completed", False, "")
    assert [quantity(tenant, item) for item in (milk, bread, salt)] == [8, 9, 10]


def test_a_failed_background_completion_frees_the_draft_and_says_why(tenant, background):
    from apps.inventory.tasks import complete_stocktake_task

    owner = client_for(tenant.owner)
    milk, salt = variant(tenant), variant(tenant)
    stock(tenant, milk, "10")
    stock(tenant, salt, "3")
    doc_id = new_stocktake(owner)["id"]
    count(owner, doc_id, product_variant_id=milk.pk, quantity="7")
    count(owner, doc_id, product_variant_id=salt.pk, quantity="0")
    sell(tenant, salt, "3")
    assert owner.post(f"{URL}{doc_id}/complete/", {}, format="json").status_code == 202

    assert complete_stocktake_task(doc_id, tenant.owner.pk) == {"completed": False}
    detail = owner.get(f"{URL}{doc_id}/").data
    assert (detail["status"], detail["completion_pending"]) == ("draft", False)
    assert "qayta sanang" in detail["completion_error"]
    assert quantity(tenant, milk) == 10
    # The user recounts and asks again; the error goes once it succeeds.
    count(owner, doc_id, product_variant_id=salt.pk, quantity="0")
    assert owner.post(f"{URL}{doc_id}/complete/", {}, format="json").status_code == 202
    assert complete_stocktake_task(doc_id, tenant.owner.pk) == {"completed": True}
    assert owner.get(f"{URL}{doc_id}/").data["completion_error"] == ""
    assert quantity(tenant, milk) == 7


def test_completion_is_refused_when_the_background_queue_is_down(tenant, monkeypatch):
    from kombu.exceptions import OperationalError

    from api.v1.inventory.views import stocktake_views
    from apps.inventory import tasks

    def down(*args):
        raise OperationalError("broker down")

    monkeypatch.setattr(stocktake_views, "SYNC_COMPLETE_LIMIT", 0)
    monkeypatch.setattr(tasks.complete_stocktake_task, "delay", down)
    owner = client_for(tenant.owner)
    milk = variant(tenant)
    stock(tenant, milk, "10")
    doc_id = new_stocktake(owner)["id"]
    count(owner, doc_id, product_variant_id=milk.pk, quantity="7")
    refused = owner.post(f"{URL}{doc_id}/complete/", {}, format="json")
    assert refused.status_code == 503
    assert owner.get(f"{URL}{doc_id}/").data["completion_pending"] is False
    assert count(owner, doc_id, product_variant_id=milk.pk, quantity="6").status_code == 200
