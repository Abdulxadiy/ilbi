"""Product card (F-28, F-14) and label scales (F-07).

A product must be found by any of its barcodes, and a scale's barcode must give the right
product and weight, both online and on a desktop that only has what the last snapshot sent.
No barcode or PLU may ever point at two products.
"""

from decimal import Decimal

import pytest
from django.test import override_settings
from openpyxl import load_workbook
from io import BytesIO
from rest_framework.test import APIClient

from apps.catalog.models import ProductVariant, VariantBarcode, VariantCard
from apps.catalog.services import card_service
from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.local import set_state
from apps.desktop_sync.snapshots import LABELS, schema_signature
from apps.permissions.models import Permission
from tests.factories import EmployeeFactory, ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db

CARDS = "/api/v1/catalog/cards/"
VARIANTS = "/api/v1/catalog/variants/"
SCALE = "/api/v1/catalog/cards/scale/"
D = Decimal


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    return user


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def owner_client(tenant):
    return client_for(tenant.owner)


@pytest.fixture
def tea(tenant):
    return ProductVariantFactory(tenant=tenant, name="Choy", barcode="4780000000011")


@pytest.fixture
def cheese(tenant):
    return ProductVariantFactory(tenant=tenant, name="Pishloq", unit="kg", price_recommended=D("80000.00"))


def ean(body12):
    return body12 + str(card_service.ean13_check(body12))


def lookup(client, value):
    response = client.get(VARIANTS, {"lookup": value})
    assert response.status_code == 200
    return response.data if isinstance(response.data, list) else response.data["results"]


def test_card_round_trip_and_audit(owner_client, tenant, tea):
    empty = owner_client.get(f"{CARDS}{tea.pk}/")
    assert empty.status_code == 200 and empty.data["extra_barcodes"] == [] and empty.data["article"] == ""
    saved = owner_client.patch(
        f"{CARDS}{tea.pk}/",
        {"article": " A-17 ", "season": "qish", "is_marked": True, "pack_name": "quti", "pack_size": "12",
         "price_transfer": "11500", "extra_barcodes": ["2000000000015", " 2000000000015", "", "OLD-77"]},
        format="json",
    )
    assert saved.status_code == 200, saved.data
    assert saved.data["article"] == "A-17"
    assert saved.data["extra_barcodes"] == ["2000000000015", "OLD-77"]
    assert saved.data["pack_size"] == "12.000" and saved.data["price_transfer"] == "11500.00"
    log = AuditLog.objects.filter(action=AuditAction.CATALOG_UPDATE, target_id=str(tea.pk)).latest("id")
    assert set(log.changes) == {"article", "season", "is_marked", "pack_name", "pack_size", "price_transfer", "extra_barcodes"}
    # The variant list carries the card, so the till and the intake can use the pack and the price.
    row = lookup(owner_client, "OLD-77")
    assert [item["id"] for item in row] == [tea.pk]
    assert row[0]["card"]["pack_name"] == "quti"
    # Saving the same values again writes nothing.
    again = owner_client.patch(f"{CARDS}{tea.pk}/", {"article": "A-17"}, format="json")
    assert again.status_code == 200
    assert AuditLog.objects.filter(action=AuditAction.CATALOG_UPDATE, target_id=str(tea.pk)).count() == 1


def test_a_barcode_never_points_at_two_products(owner_client, tenant, tea):
    other = ProductVariantFactory(tenant=tenant, name="Qahva", barcode="4780000000028")
    taken_main = owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": ["4780000000028"]}, format="json")
    assert taken_main.status_code == 400 and "Qahva" in taken_main.data["detail"]
    own_main = owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": ["4780000000011"]}, format="json")
    assert own_main.status_code == 400
    assert owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": ["111"]}, format="json").status_code == 200
    taken_extra = owner_client.patch(f"{CARDS}{other.pk}/", {"extra_barcodes": ["111"]}, format="json")
    assert taken_extra.status_code == 400
    # Nor can a product's own barcode be set to another product's extra one.
    clash = owner_client.patch(f"{VARIANTS}{other.pk}/", {"barcode": "111"}, format="json")
    assert clash.status_code == 400
    assert ProductVariant.objects.get(pk=other.pk).barcode == "4780000000028"
    bad = owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": ["bo sh joy"]}, format="json")
    assert bad.status_code == 400
    many = owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": [str(n) for n in range(21)]}, format="json")
    assert many.status_code == 400
    # Another shop may use the same code for its own goods.
    from tests.factories import TenantFactory

    elsewhere = ProductVariantFactory(tenant=TenantFactory(), name="Boshqa")
    VariantBarcode.objects.create(tenant=elsewhere.tenant, product_variant=elsewhere, barcode="222")
    assert owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": ["111", "222"]}, format="json").status_code == 200


def test_search_barcode_filters_and_stocktake_find_extra_barcodes(owner_client, tenant, tea):
    owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": ["EXTRA-5"]}, format="json")
    for params in ({"barcode": "EXTRA-5"}, {"barcodes": "EXTRA-5,nothing"}, {"search": "xtra-"}):
        response = owner_client.get(VARIANTS, params)
        rows = response.data if isinstance(response.data, list) else response.data["results"]
        assert [row["id"] for row in rows] == [tea.pk], params


def test_weighed_goods_need_kilograms_and_a_unique_plu(owner_client, tenant, tea, cheese):
    piece = owner_client.patch(f"{CARDS}{tea.pk}/", {"is_weighted": True, "plu": 5}, format="json")
    assert piece.status_code == 400 and "kilogramm" in piece.data["detail"]
    no_plu = owner_client.patch(f"{CARDS}{cheese.pk}/", {"is_weighted": True}, format="json")
    assert no_plu.status_code == 400
    assert owner_client.patch(f"{CARDS}{cheese.pk}/", {"is_weighted": True, "plu": 123}, format="json").status_code == 200
    ham = ProductVariantFactory(tenant=tenant, name="Kolbasa", unit="kg")
    twice = owner_client.patch(f"{CARDS}{ham.pk}/", {"is_weighted": True, "plu": 123}, format="json")
    assert twice.status_code == 400 and "Pishloq" in twice.data["detail"]
    # Taking the scale flag off frees the number.
    assert owner_client.patch(f"{CARDS}{cheese.pk}/", {"is_weighted": False}, format="json").data["plu"] is None
    assert owner_client.patch(f"{CARDS}{ham.pk}/", {"is_weighted": True, "plu": 123}, format="json").status_code == 200
    pack = owner_client.patch(f"{CARDS}{tea.pk}/", {"pack_name": "quti"}, format="json")
    assert pack.status_code == 400
    half = owner_client.patch(f"{CARDS}{tea.pk}/", {"pack_name": "quti", "pack_size": "1.5"}, format="json")
    assert half.status_code == 400


def test_scale_barcode_gives_the_product_and_its_weight(owner_client, tenant, cheese):
    owner_client.patch(f"{CARDS}{cheese.pk}/", {"is_weighted": True, "plu": 123}, format="json")
    code = ean("20" + "00123" + "01250")
    # Nothing is read as a scale code until the shop names its prefixes.
    assert lookup(owner_client, code) == []
    settings = owner_client.patch(SCALE, {"prefixes": "20, 21", "code_length": 5}, format="json")
    assert settings.status_code == 200, settings.data
    assert settings.data["prefixes"] == ["20", "21"]
    assert settings.data["items"][0]["plu"] == 123
    assert settings.data["items"][0]["sample_barcode"] == ean("20" + "00123" + "01000")
    rows = lookup(owner_client, code)
    assert [row["id"] for row in rows] == [cheese.pk]
    assert rows[0]["scale_quantity"] == "1.250"
    by_barcode = owner_client.get(VARIANTS, {"barcode": code}).data  # the phone's scanner
    by_barcode = by_barcode if isinstance(by_barcode, list) else by_barcode["results"]
    assert [(row["id"], row["scale_quantity"]) for row in by_barcode] == [(cheese.pk, "1.250")]
    # A wrong check digit, an unknown PLU or another prefix finds nothing.
    assert lookup(owner_client, code[:-1] + str((int(code[-1]) + 1) % 10)) == []
    assert lookup(owner_client, ean("20" + "00999" + "01250")) == []
    assert lookup(owner_client, ean("29" + "00123" + "01250")) == []
    # Four-digit PLUs leave six digits for the weight.
    owner_client.patch(SCALE, {"code_length": 4}, format="json")
    rows = lookup(owner_client, ean("21" + "0123" + "002500"))
    assert rows[0]["scale_quantity"] == "2.500"
    assert owner_client.patch(SCALE, {"prefixes": "2"}, format="json").status_code == 400
    assert AuditLog.objects.filter(action=AuditAction.TENANT_UPDATE, target_model="PosSettings").count() == 2


def test_scale_settings_need_the_settings_permission(tenant, cheese):
    viewer = client_for(staff_with(tenant, "catalog.view_product"))
    assert viewer.get(SCALE).status_code == 200
    assert viewer.patch(SCALE, {"prefixes": "20"}, format="json").status_code == 403
    assert viewer.patch(f"{CARDS}{cheese.pk}/", {"article": "x"}, format="json").status_code == 403
    editor = client_for(staff_with(tenant, "catalog.view_product", "catalog.change_product"))
    assert editor.patch(f"{CARDS}{cheese.pk}/", {"article": "x"}, format="json").status_code == 200
    assert editor.get(f"{SCALE}export/").status_code == 403  # exports are the owner's


def test_scale_export_excel_and_csv(owner_client, tenant, cheese):
    owner_client.patch(f"{CARDS}{cheese.pk}/", {"is_weighted": True, "plu": 7}, format="json")
    owner_client.patch(SCALE, {"prefixes": "22"}, format="json")
    excel = owner_client.get(f"{SCALE}export/")
    assert excel.status_code == 200
    sheet = load_workbook(BytesIO(excel.content)).active
    values = [[cell for cell in row] for row in sheet.iter_rows(values_only=True)]
    header_index = next(i for i, row in enumerate(values) if row and row[0] == "PLU")
    assert values[header_index + 1][0] == 7
    assert values[header_index + 1][4] == ean("22" + "00007" + "01000")
    csv = owner_client.get(f"{SCALE}export/", {"turi": "csv"})
    text = csv.content.decode("utf-8-sig").splitlines()
    assert text[0] == "PLU;Nomi;Narx (1 kg);Valyuta;Kod"
    assert text[1].startswith("7;") and ";80000.00;" in text[1]


def test_desktop_finds_barcodes_and_scale_codes_from_the_snapshot(owner_client, tenant, tea, cheese):
    owner_client.patch(f"{CARDS}{tea.pk}/", {"extra_barcodes": ["EXTRA-1"]}, format="json")
    owner_client.patch(f"{CARDS}{cheese.pk}/", {"is_weighted": True, "plu": 42}, format="json")
    owner_client.patch(SCALE, {"prefixes": "20"}, format="json")
    from apps.sales.discounts import pos_policy

    policy = pos_policy(tenant)
    assert policy["barcodes"] == {"EXTRA-1": tea.pk}
    assert policy["scale"] == {"prefixes": ["20"], "code_length": 5, "plu": {"42": cheese.pk}}
    code = ean("20" + "00042" + "00500")
    with override_settings(DESKTOP_MODE=True):
        set_state("pos_policy", policy)
        # The desktop has no card rows: only what the snapshot carried.
        VariantBarcode.objects.all().delete()
        VariantCard.objects.all().delete()
        assert card_service.variant_ids_for(tenant, ["EXTRA-1", "nope"]) == {"EXTRA-1": tea.pk}
        assert card_service.read_scale(tenant, code) == (42, D("0.500"))
        assert card_service.variant_for_plu(tenant, 42) == cheese.pk
        set_state("pos_policy", {"barcodes": "x", "scale": {"prefixes": "20", "plu": {"42": "a"}}})
        assert card_service.variant_ids_for(tenant, ["EXTRA-1"]) == {}
        assert card_service.read_scale(tenant, code) is None


def test_desktop_schema_is_unchanged():
    # Installed desktops compare this signature; the card lives beside the variant on purpose.
    assert "catalog.variantcard" not in LABELS and "catalog.variantbarcode" not in LABELS
    assert {field.name for field in ProductVariant._meta.fields} >= {"barcode", "unit"}
    assert not {"article", "plu", "is_weighted"} & {field.name for field in ProductVariant._meta.fields}
    assert schema_signature()
