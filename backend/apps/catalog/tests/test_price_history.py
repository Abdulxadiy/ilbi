"""F-13: price history, revaluation of many products at once and new prices set by an intake."""

from datetime import timedelta
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

import pytest
from django.core import signing
from django.test import override_settings
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.catalog.models import PriceChange, ProductVariant
from apps.catalog.services import PriceConflict, PriceService, ProductService
from apps.catalog.services.price_service import money_text, prices_of
from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.cloud import apply_operation
from apps.desktop_sync.models import SyncDevice
from apps.desktop_sync.snapshots import LABELS
from apps.inventory.models import Stock, WarehouseDocument
from apps.inventory.services import StockService, WarehouseDocumentService
from apps.permissions.models import Permission
from tests.factories import CategoryFactory, EmployeeFactory, ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db

D = Decimal
PRICES = "/api/v1/catalog/prices/"
REVALUE = "/api/v1/catalog/prices/revalue/"
HISTORY = "/api/v1/catalog/prices/history/"
DOCUMENTS = "/api/v1/inventory/documents/"


def client_for(user, tenant):
    client = APIClient()
    client.force_authenticate(user)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def staff_with(tenant, *codes, name="Sotuvchi"):
    user = StaffFactory(first_name=name, last_name="Bir")
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    return user


@pytest.fixture
def category(tenant):
    return CategoryFactory(tenant=tenant, name="Mevalar", currency="UZS")


def make(tenant, category, name, *, recommended="12000", minimum="10000", partner="9000", cost=None, owner=None):
    variant = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category=category, product__name=name,
        price_recommended=D(recommended), price_min=D(minimum), price_partner=D(partner),
    )
    if cost is not None:
        StockService.intake(tenant=tenant, product_variant=variant, quantity=D("10"), cost_price=D(cost), created_by=owner)
    return variant


@pytest.fixture
def apples(tenant, category, owner):
    return make(tenant, category, "Olma", cost="8000", owner=owner)


@pytest.fixture
def pears(tenant, category, owner):
    return make(tenant, category, "Nok", recommended="20000", minimum="18000", partner="16000", cost="15000", owner=owner)


# ---------------------------------------------------------------- recording


def test_a_new_product_starts_its_history(tenant, owner, category):
    client = client_for(owner, tenant)
    response = client.post("/api/v1/catalog/products/", {
        "name": "Shaftoli", "category_id": category.pk, "price_partner": "7000", "price_min": "8000",
        "price_recommended": "9000",
    }, format="json")
    assert response.status_code == 201, response.data
    change = PriceChange.objects.get(product_variant__product__name="Shaftoli")
    assert change.source == PriceChange.SOURCE_CREATE
    assert change.changed_by == owner
    assert change.old_recommended is None and change.new_recommended == D("9000")
    assert (change.new_partner, change.new_min) == (D("7000"), D("8000"))


def test_editing_a_price_is_recorded_once_with_the_cost(tenant, owner, apples):
    client = client_for(owner, tenant)
    response = client.patch(f"/api/v1/catalog/variants/{apples.pk}/", {"price_recommended": "13500"}, format="json")
    assert response.status_code == 200, response.data
    change = PriceChange.objects.get(product_variant=apples)
    assert change.source == PriceChange.SOURCE_EDIT
    assert (change.old_recommended, change.new_recommended) == (D("12000"), D("13500"))
    assert (change.old_min, change.new_min) == (D("10000"), D("10000"))
    assert change.cost_price == D("8000")
    # The audit log keeps its entry as before.
    audit = AuditLog.objects.get(action=AuditAction.PRICE_CHANGE, target_id=str(apples.pk))
    assert audit.changes == {"price_recommended": {"old": "12000.00", "new": "13500.00"}}

    # Saving other fields, or the same prices, writes nothing new.
    client.patch(f"/api/v1/catalog/variants/{apples.pk}/", {"name": "Olma", "price_recommended": "13500"}, format="json")
    assert PriceChange.objects.filter(product_variant=apples).count() == 1


def test_the_product_form_records_its_variant_price(tenant, owner, apples):
    response = client_for(owner, tenant).patch(
        f"/api/v1/catalog/products/{apples.product_id}/", {"price_partner": "9500"}, format="json"
    )
    assert response.status_code == 200, response.data
    change = PriceChange.objects.get(product_variant=apples)
    assert (change.source, change.old_partner, change.new_partner) == ("edit", D("9000"), D("9500"))


def test_an_imported_product_names_its_file(tenant, owner, category):
    from apps.catalog.services.import_service import CatalogImportService
    from apps.catalog.models import CatalogImportJob

    job = CatalogImportJob.objects.create(
        tenant=tenant, created_by=owner, expires_at=timezone.now() + timedelta(hours=1), rows=[{"row": 2, "data": {
            "category": "Mevalar", "currency": "UZS", "name": "Uzum", "variant_name": "Qora", "unit": "kg",
            "price_partner": "15000", "price_min": "16000", "price_recommended": "18000", "quantity": "0",
            "cost_price": "0", "batch_code": "",
        }}],
    )
    CatalogImportService._save_row(job.rows[0], tenant=tenant, user=owner, job=job)
    change = PriceChange.objects.get(product_variant__product__name="Uzum")
    assert (change.source, change.reference, change.changed_by) == ("import", f"Import #{job.pk}", owner)


def test_the_desktop_writes_no_history_rows(tenant, owner, apples):
    before = prices_of(apples)
    apples.price_recommended = D("15000")
    with override_settings(DESKTOP_MODE=True):
        assert PriceService.record(apples, before, actor=owner, source="edit") is None
        variant = ProductService.add_variant(
            product=apples.product, name="Katta", price_partner=D("1"), price_min=D("1"), price_recommended=D("1"),
            actor=owner,
        )
    assert not PriceChange.objects.filter(product_variant__in=[apples, variant]).exists()
    # The replica never carries the history: its schema signature stays the same.
    assert "catalog.pricechange" not in LABELS


def test_the_server_records_a_desktop_price_edit_when_it_replays_it(tenant, owner, apples):
    device = SyncDevice.objects.create(
        user_id=owner.pk, tenant_id=tenant.pk, name="Kassa", token_version=owner.token_version,
        lease_until=timezone.now() + timedelta(days=7),
    )
    # The till has been in use for a day, so an edit made three hours ago is in range.
    SyncDevice.objects.filter(pk=device.pk).update(created_at=timezone.now() - timedelta(days=1))
    ticket = signing.dumps(
        {"device_id": str(device.pk), "user_id": owner.pk, "token_version": owner.token_version},
        salt="ilbi-offline-actor", compress=True,
    )
    occurred = timezone.now() - timedelta(hours=3)
    apply_operation(owner, device.pk, {
        "id": str(uuid4()), "path": f"catalog/variants/{apples.pk}/", "method": "PATCH", "dependencies": [],
        "actor_ticket": ticket, "occurred_at": occurred.isoformat(), "body": {"price_recommended": "14000"},
        "created": [],
    })
    change = PriceChange.objects.get(product_variant=apples)
    assert change.new_recommended == D("14000") and change.changed_by == owner
    # Dated with the edit itself, not with the moment it reached the server.
    assert abs(change.created_at - occurred) < timedelta(seconds=1)


def test_price_paths_are_live_only_on_the_desktop():
    from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES

    for path in ["catalog/prices/", "catalog/prices/revalue/", "catalog/prices/history/", "catalog/prices/history/export/"]:
        assert path.startswith(LIVE_ONLY_PREFIXES)
    # Editing one product stays available offline.
    assert not "catalog/variants/5/".startswith(LIVE_ONLY_PREFIXES)


# ---------------------------------------------------------------- revaluation


def test_the_revaluation_table_lists_prices_stock_and_markup(tenant, owner, apples, pears):
    data = client_for(owner, tenant).get(PRICES, {"page": 1, "search": "olma"}).data
    assert data["count"] == 1
    row = data["results"][0]
    assert row["product_name"] == "Olma" and row["price_recommended"] == "12000.00"
    assert row["stock_quantity"] == "10.000" and row["last_cost"] == "8000.00"
    assert row["markup"] == "50.0"


def test_without_the_cost_permission_the_table_hides_what_the_shop_paid(tenant, apples):
    user = staff_with(tenant, "catalog.change_product", "catalog.view_product")
    row = client_for(user, tenant).get(PRICES, {"page": 1}).data["results"][0]
    assert "last_cost" not in row and "markup" not in row


def test_the_table_and_saving_need_the_product_edit_permission(tenant, apples):
    user = staff_with(tenant, "catalog.view_product")
    client = client_for(user, tenant)
    assert client.get(PRICES, {"page": 1}).status_code == 403
    assert client.post(REVALUE, {"lines": [{"variant_id": apples.pk, "price_min": "1"}]}, format="json").status_code == 403
    # Reading the history is enough with the view permission.
    assert client.get(HISTORY, {"page": 1}).status_code == 200


def test_revaluation_saves_many_products_in_one_batch(tenant, owner, apples, pears):
    response = client_for(owner, tenant).post(REVALUE, {
        "note": "Dekabr narxlari",
        "lines": [
            {"variant_id": apples.pk, "price_recommended": "13000",
             "seen": {"price_recommended": "12000"}},
            {"variant_id": pears.pk, "price_partner": "16500", "price_min": "18500", "price_recommended": "21000"},
        ],
    }, format="json")
    assert response.status_code == 200, response.data
    assert response.data["changed"] == 2 and response.data["unchanged"] == 0
    apples.refresh_from_db()
    pears.refresh_from_db()
    assert apples.price_recommended == D("13000") and apples.price_min == D("10000")
    assert prices_of(pears) == {"price_partner": D("16500"), "price_min": D("18500"), "price_recommended": D("21000")}
    rows = PriceChange.objects.filter(batch=response.data["batch"])
    assert rows.count() == 2
    assert set(rows.values_list("source", flat=True)) == {"revaluation"}
    assert set(rows.values_list("note", flat=True)) == {"Dekabr narxlari"}
    assert rows.get(product_variant=pears).cost_price == D("15000")
    audit = AuditLog.objects.get(action=AuditAction.PRICE_CHANGE, target_model="PriceChange")
    assert audit.changes["count"] == 2 and audit.description == "Qayta baholash: 2 ta tovar narxi o‘zgardi"


def test_unchanged_lines_are_counted_but_not_recorded(tenant, owner, apples, pears):
    response = client_for(owner, tenant).post(REVALUE, {"lines": [
        {"variant_id": apples.pk, "price_recommended": "12000"},
        {"variant_id": pears.pk, "price_recommended": "22000"},
    ]}, format="json")
    assert (response.data["changed"], response.data["unchanged"]) == (1, 1)
    assert not PriceChange.objects.filter(product_variant=apples).exists()


def test_a_price_changed_meanwhile_stops_the_whole_revaluation(tenant, owner, apples, pears):
    client = client_for(owner, tenant)
    client.patch(f"/api/v1/catalog/variants/{apples.pk}/", {"price_recommended": "12500"}, format="json")
    response = client.post(REVALUE, {"lines": [
        {"variant_id": pears.pk, "price_recommended": "25000", "seen": {"price_recommended": "20000"}},
        {"variant_id": apples.pk, "price_recommended": "14000", "seen": {"price_recommended": "12000"}},
    ]}, format="json")
    assert response.status_code == 409
    assert response.data["conflicts"] == [apples.pk]
    assert "12 000 edi, hozir 12 500" in response.data["detail"]
    # The answer carries that product's prices now, so the page shows them without reloading.
    assert response.data["current"] == {
        str(apples.pk): {"price_partner": "9000.00", "price_min": "10000.00", "price_recommended": "12500.00"}
    }
    pears.refresh_from_db()
    assert pears.price_recommended == D("20000")
    assert not PriceChange.objects.filter(source="revaluation").exists()


@pytest.mark.parametrize("lines, message", [
    ([], "This list may not be empty."),
    ([{"variant_id": 0, "price_min": "1"}], "greater than or equal to 1"),
])
def test_revaluation_input_is_checked(tenant, owner, lines, message):
    response = client_for(owner, tenant).post(REVALUE, {"lines": lines}, format="json")
    assert response.status_code == 400
    assert message in str(response.data)


def test_revaluation_refuses_other_shops_archived_and_repeated_products(tenant, owner, apples, category):
    client = client_for(owner, tenant)
    other = ProductVariantFactory()
    response = client.post(REVALUE, {"lines": [{"variant_id": other.pk, "price_min": "1"}]}, format="json")
    assert response.status_code == 400 and "boshqa do‘konga" in response.data["detail"]
    response = client.post(REVALUE, {"lines": [
        {"variant_id": apples.pk, "price_min": "1"}, {"variant_id": apples.pk, "price_min": "2"},
    ]}, format="json")
    assert "ikki marta" in response.data["detail"]
    old = make(tenant, category, "Eski")
    old.is_active = False
    old.save()
    response = client.post(REVALUE, {"lines": [{"variant_id": old.pk, "price_min": "1"}]}, format="json")
    assert "arxivda" in response.data["detail"]
    response = client.post(REVALUE, {"lines": [{"variant_id": apples.pk}]}, format="json")
    assert "yangi narx kiritilmagan" in response.data["detail"]


def test_revaluation_holds_at_most_500_products(tenant, owner, apples):
    lines = [{"variant_id": apples.pk + n, "price_min": "1"} for n in range(501)]
    response = client_for(owner, tenant).post(REVALUE, {"lines": lines}, format="json")
    assert response.status_code == 400


def test_revalue_service_reports_conflicts_by_product(tenant, owner, apples):
    with pytest.raises(PriceConflict) as caught:
        PriceService.revalue(tenant=tenant, actor=owner, lines=[
            {"variant_id": apples.pk, "price_min": D("1"), "seen": {"price_min": D("9999")}},
        ])
    assert caught.value.variant_ids == [apples.pk]


# ---------------------------------------------------------------- history


def test_history_lists_changes_newest_first_with_filters(tenant, owner, apples, pears):
    client = client_for(owner, tenant)
    client.patch(f"/api/v1/catalog/variants/{apples.pk}/", {"price_recommended": "12500"}, format="json")
    client.post(REVALUE, {"lines": [{"variant_id": pears.pk, "price_recommended": "21000"}]}, format="json")
    data = client.get(HISTORY, {"page": 1}).data
    assert [row["product_name"] for row in data["results"]] == ["Nok", "Olma"]
    first = data["results"][0]
    assert first["source_label"] == "Qayta baholash" and first["old_recommended"] == "20000.00"
    assert first["new_recommended"] == "21000.00" and first["markup"] == "40.0"
    assert first["changed_by_name"]
    assert client.get(HISTORY, {"page": 1, "source": "edit"}).data["count"] == 1
    assert client.get(HISTORY, {"page": 1, "variant": apples.pk}).data["results"][0]["product_name"] == "Olma"
    today = timezone.localdate()
    assert client.get(HISTORY, {"page": 1, "date_from": today.isoformat()}).data["count"] == 2
    tomorrow = (today + timedelta(days=1)).isoformat()
    assert client.get(HISTORY, {"page": 1, "date_from": tomorrow}).data["count"] == 0
    assert client.get(HISTORY, {"page": 1, "source": "nimadir"}).status_code == 400


def test_history_hides_costs_without_the_permission(tenant, owner, apples):
    client_for(owner, tenant).patch(f"/api/v1/catalog/variants/{apples.pk}/", {"price_min": "10500"}, format="json")
    client_for(owner, tenant).patch(
        f"/api/v1/catalog/variants/{apples.pk}/", {"price_recommended": "12600"}, format="json"
    )
    user = staff_with(tenant, "catalog.view_product")
    rows = client_for(user, tenant).get(HISTORY, {"page": 1}).data["results"]
    # Ulgurji 2 is not even hinted at: its own change is left out and the other row has no Ulgurji 2 field.
    assert len(rows) == 1
    row = rows[0]
    assert "cost_price" not in row and "markup" not in row and "new_min" not in row and "old_min" not in row
    assert row["new_recommended"] == "12600.00"


def test_history_excel_is_for_the_owner(tenant, owner, apples):
    client = client_for(owner, tenant)
    client.patch(f"/api/v1/catalog/variants/{apples.pk}/", {"price_recommended": "13000"}, format="json")
    response = client.get(HISTORY + "export/", {"variant": apples.pk})
    assert response.status_code == 200
    sheet = load_workbook(BytesIO(response.content))["Narx tarixi"]
    values = [[cell.value for cell in row] for row in sheet.iter_rows()]
    header = next(row for row in values if row and row[0] == "Vaqt (Toshkent)")
    assert "Asl narx" in header and "Ustama" in header
    data = values[values.index(header) + 1]
    assert data[1] == "Olma" and data[header.index("Sotuv narxi (yangi)")] == 13000
    user = staff_with(tenant, "catalog.view_product")
    assert client_for(user, tenant).get(HISTORY + "export/").status_code == 403


# ---------------------------------------------------------------- intake


def intake_body(variant, **prices):
    return {"kind": "intake", "lines": [{"product_variant_id": variant.pk, "quantity": "5", "cost_price": "9000", **prices}]}


def test_an_intake_sets_new_prices_when_it_is_completed(tenant, owner, apples):
    client = client_for(owner, tenant)
    response = client.post(DOCUMENTS, intake_body(apples, new_price_recommended="13500", new_price_partner="10000"), format="json")
    assert response.status_code == 201, response.data
    line = response.data["lines"][0]
    assert line["sale_price"] == "13500.00" and line["current_price_recommended"] == "12000.00"
    assert response.data["sale_totals"] == {"UZS": "67500.00"}
    # A draft changes no price.
    apples.refresh_from_db()
    assert apples.price_recommended == D("12000")
    document = WarehouseDocument.objects.get(pk=response.data["id"])
    done = client.post(f"{DOCUMENTS}{document.pk}/complete/", {}, format="json")
    assert done.status_code == 200, done.data
    apples.refresh_from_db()
    assert (apples.price_recommended, apples.price_partner, apples.price_min) == (D("13500"), D("10000"), D("10000"))
    change = PriceChange.objects.get(product_variant=apples, source="intake")
    assert change.reference == document.display_number and change.cost_price == D("9000")
    assert change.changed_by == owner


def test_intake_prices_need_the_product_edit_permission(tenant, owner, apples):
    clerk = staff_with(tenant, "inventory.add_stock_intake", "inventory.view_stock", "catalog.view_cost_price")
    client = client_for(clerk, tenant)
    response = client.post(DOCUMENTS, intake_body(apples, new_price_recommended="99999"), format="json")
    assert response.status_code == 403
    # The owner sets a price; the clerk edits the quantity and the price stays.
    created = client_for(owner, tenant).post(DOCUMENTS, intake_body(apples, new_price_recommended="13000"), format="json").data
    line = created["lines"][0]
    response = client.patch(f"{DOCUMENTS}{created['id']}/", {"lines": [
        {"id": line["id"], "product_variant_id": apples.pk, "quantity": "7", "cost_price": "9000",
         "new_price_recommended": None},
    ]}, format="json")
    assert response.status_code == 200, response.data
    assert response.data["lines"][0]["new_price_recommended"] == "13000.00"
    assert response.data["lines"][0]["quantity"] == "7.000"
    # The clerk may complete it: the price was set by someone allowed to.
    assert client.post(f"{DOCUMENTS}{created['id']}/complete/", {}, format="json").status_code == 200
    apples.refresh_from_db()
    assert apples.price_recommended == D("13000")


def test_only_intakes_carry_new_prices_and_one_product_gets_one_price(tenant, owner, apples):
    with pytest.raises(Exception, match="faqat kirim hujjatida"):
        WarehouseDocumentService.create_draft(
            tenant=tenant, kind="write_off", created_by=owner,
            lines=[{"product_variant": apples, "quantity": D("1"), "new_price_min": D("1")}],
        )
    with pytest.raises(Exception, match="boshqa qatorida yangi narx boshqacha"):
        WarehouseDocumentService.create_draft(
            tenant=tenant, kind="intake", created_by=owner,
            lines=[
                {"product_variant": apples, "quantity": D("1"), "cost_price": D("1"), "new_price_min": D("1")},
                {"product_variant": apples, "quantity": D("2"), "cost_price": D("1"), "new_price_min": D("2")},
            ],
        )


def test_an_intake_without_new_prices_leaves_prices_alone(tenant, owner, apples):
    document = WarehouseDocumentService.create_draft(
        tenant=tenant, kind="intake", created_by=owner,
        lines=[{"product_variant": apples, "quantity": D("3"), "cost_price": D("8500")}],
    )
    WarehouseDocumentService.complete(document, user=owner)
    apples.refresh_from_db()
    assert apples.price_recommended == D("12000")
    assert not PriceChange.objects.filter(source="intake").exists()
    assert Stock.objects.get(product_variant=apples).quantity == D("13")


def test_money_text_writes_prices_like_the_pages():
    assert money_text(D("12500.00")) == "12 500"
    assert money_text(D("1234567.5")) == "1 234 567,50"
    assert money_text(D("0")) == "0"


def test_variants_created_by_a_transfer_or_b2b_name_their_source(tenant, owner, apples):
    variant = ProductService.add_variant(
        product=apples.product, name="Kichik", price_partner=D("0"), price_min=D("0"), price_recommended=D("0"),
        price_reference="Do‘konlararo ko‘chirish",
    )
    change = PriceChange.objects.get(product_variant=variant)
    assert (change.source, change.reference, change.changed_by) == ("create", "Do‘konlararo ko‘chirish", None)
    assert ProductVariant.objects.filter(pk=variant.pk).exists()
