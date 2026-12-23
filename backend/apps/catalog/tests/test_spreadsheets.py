import io
from datetime import timedelta

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from rest_framework.test import APIClient

from apps.catalog.models import Product, ProductVariant
from apps.catalog.models.import_model import CatalogImportJob
from apps.inventory.models import StockBatch
from apps.permissions.models import Permission
from tests.excel import table
from tests.factories import (
    CategoryFactory,
    EmployeeFactory,
    ProductVariantFactory,
    SaleFactory,
    StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db
PREVIEW = "/api/v1/catalog/import/preview/"


@pytest.fixture
def client(owner, tenant):
    client = APIClient()
    client.force_authenticate(owner)
    return client


def csv_file(body):
    return SimpleUploadedFile("catalog.csv", body.encode("utf-8-sig"), content_type="text/csv")


def excel_file(rows, barcode_format=None):
    workbook = Workbook()
    for row in rows:
        workbook.active.append(row)
    if barcode_format:
        workbook.active["D2"].number_format = barcode_format
    output = io.BytesIO()
    workbook.save(output)
    return SimpleUploadedFile("catalog.xlsx", output.getvalue())


def contents(response):
    """The header and data rows of an export, without its title block and totals."""
    assert response.status_code == 200, getattr(response, "data", "")
    header, rows = table(load_workbook(io.BytesIO(response.content), data_only=False).active)
    return [header, *rows]


def test_csv_preview_does_not_change_catalog_and_commit_is_idempotent(client, tenant):
    expiry = (timezone.localdate() + timedelta(days=30)).isoformat()
    response = client.post(
        PREVIEW,
        {
            "file": csv_file(
                "mahsulot,kategoriya,sotuv_narxi,miqdor,tannarx,partiya,yaroqlilik_sanasi,shtrix_kod\n"
                "Sut,Sut mahsulotlari,15000,4,9000,LOT-1," + expiry + ",001234\n"
            )
        },
        format="multipart",
    )
    assert response.status_code == 201, response.data
    assert response.data["rows"][0]["errors"] == {}
    assert not Product.objects.filter(tenant=tenant).exists()
    url = f"/api/v1/catalog/import/{response.data['id']}/commit/"
    result = client.post(url)
    assert result.status_code == 200, result.data
    assert result.data["created_count"] == 1
    batch = StockBatch.objects.get(tenant=tenant)
    assert batch.batch_code == "LOT-1"
    assert batch.expires_on.isoformat() == expiry
    assert batch.quantity == 4
    assert batch.product_variant.barcode == "001234"
    assert client.post(url).data == result.data
    assert StockBatch.objects.filter(tenant=tenant).count() == 1


def test_duplicate_and_invalid_rows_block_entire_import(client, tenant):
    response = client.post(
        PREVIEW,
        {
            "file": csv_file(
                "mahsulot,kategoriya,sotuv_narxi,shtrix_kod\nA,Test,5000,AB1\nB,Test,-1,AB2\nC,Test,6000,AB1\n"
            )
        },
    )
    assert response.status_code == 201
    assert "price_recommended" in response.data["rows"][1]["errors"]
    assert "barcode" in response.data["rows"][2]["errors"]
    result = client.post(f"/api/v1/catalog/import/{response.data['id']}/commit/")
    assert result.status_code == 400
    assert not Product.objects.filter(tenant=tenant).exists()


def test_a_fractional_dona_quantity_is_flagged_in_the_preview(client, tenant):
    response = client.post(
        PREVIEW,
        {
            "file": csv_file(
                "mahsulot,kategoriya,sotuv_narxi,birlik,miqdor,tannarx\n"
                "Ruchka,Kanselyariya,2000,dona,2.5,1000\n"
                "Daftar,Kanselyariya,5000,dona,3,3000\n"
                "Guruch,Oziq-ovqat,15000,kg,2.5,11000\n"
            )
        },
    )
    assert response.status_code == 201, response.data
    errors = [row["errors"] for row in response.data["rows"]]
    assert errors == [{"quantity": "“Dona” tovar miqdori butun son bo‘lishi kerak."}, {}, {}]


def test_import_adds_multiple_variants_to_one_product_and_flags_archived_category(client, tenant):
    data = "mahsulot,kategoriya,sotuv_narxi,variant\nKo‘ylak,Kiyim,10000,Oq\nKo‘ylak,Kiyim,12000,Qora\n"
    preview = client.post(PREVIEW, {"file": csv_file(data)})
    assert not any(row["errors"] for row in preview.data["rows"])
    commit = client.post(f"/api/v1/catalog/import/{preview.data['id']}/commit/")
    assert commit.status_code == 200, commit.data
    assert commit.data["created_count"] == 2
    assert Product.objects.filter(tenant=tenant).count() == 1
    assert ProductVariant.objects.filter(tenant=tenant).count() == 2
    CategoryFactory(tenant=tenant, name="Arxiv", is_active=False)
    preview = client.post(PREVIEW, {"file": csv_file("mahsulot,kategoriya,sotuv_narxi\nA,Arxiv,100\n")})
    assert "category" in preview.data["rows"][0]["errors"]


def test_commit_rechecks_catalog_and_job_owner(client, tenant):
    response = client.post(PREVIEW, {"file": csv_file("mahsulot,kategoriya,sotuv_narxi,shtrix_kod\nA,Test,5000,AB1\n")})
    url = f"/api/v1/catalog/import/{response.data['id']}/commit/"
    ProductVariantFactory(tenant=tenant, barcode="AB1")
    assert client.post(url).status_code == 400
    staff = StaffFactory()
    employee = EmployeeFactory(user=staff, tenant=tenant)
    employee.permissions.add(Permission.objects.get(category="catalog", codename="add_product"))
    client.force_authenticate(staff)
    assert client.post(url).status_code == 404


def test_import_permissions_are_checked_per_row_and_again_at_commit(tenant):
    category = CategoryFactory(tenant=tenant)
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant)
    permission = Permission.objects.get(category="catalog", codename="add_product")
    employee.permissions.add(permission)
    client = APIClient()
    client.force_authenticate(user)
    body = f"mahsulot,kategoriya,sotuv_narxi,miqdor,tannarx\nA,{category.name},100,2,10\nB,Nova,200,0,0\n"
    preview = client.post(PREVIEW, {"file": csv_file(body)})
    assert preview.status_code == 201, preview.data
    assert "quantity" in preview.data["rows"][0]["errors"]
    assert "category" in preview.data["rows"][1]["errors"]
    body = f"mahsulot,kategoriya,sotuv_narxi\nA,{category.name},100\n"
    preview = client.post(PREVIEW, {"file": csv_file(body)})
    assert preview.data["rows"][0]["errors"] == {}
    employee.permissions.clear()
    assert client.post(f"/api/v1/catalog/import/{preview.data['id']}/commit/").status_code == 403
    assert not Product.objects.filter(tenant=tenant).exists()


def test_excel_import_preserves_zero_formatted_barcode_and_rejects_formulas(client):
    upload = excel_file(
        [["mahsulot", "kategoriya", "sotuv_narxi", "shtrix_kod"], ["A", "Test", 100, 1234]], barcode_format="000000"
    )
    response = client.post(PREVIEW, {"file": upload})
    assert response.status_code == 201
    assert response.data["rows"][0]["data"]["barcode"] == "001234"
    spaced = excel_file([["mahsulot", "kategoriya", "sotuv_narxi"], [], ["A", "Test", 100]])
    assert client.post(PREVIEW, {"file": spaced}).data['rows'][0]['row_number'] == 3
    formula = excel_file([["mahsulot", "kategoriya", "sotuv_narxi"], ["A", "Test", "=100+10"]])
    assert client.post(PREVIEW, {"file": formula}).status_code == 400


def test_bad_format_large_import_and_expired_preview_are_rejected(client):
    assert client.post(PREVIEW, {"file": SimpleUploadedFile("fake.xlsx", b"not excel")}).status_code == 400
    body = "mahsulot,kategoriya,sotuv_narxi\n" + "A,Test,100\n" * 1001
    assert client.post(PREVIEW, {"file": csv_file(body)}).status_code == 400
    upload = excel_file([["mahsulot", "kategoriya", "sotuv_narxi"], *[["A", "Test", 100] for _ in range(1001)]])
    assert client.post(PREVIEW, {"file": upload}).status_code == 400
    preview = client.post(PREVIEW, {"file": csv_file("mahsulot,kategoriya,sotuv_narxi\nA,Test,100\n")})
    CatalogImportJob.objects.filter(pk=preview.data["id"]).update(expires_at=timezone.now() - timedelta(seconds=1))
    assert client.post(f"/api/v1/catalog/import/{preview.data['id']}/commit/").status_code == 400


def test_excel_export_respects_selection_tenant_and_owner_only_access(client, owner, tenant):
    from apps.inventory.services import StockService

    variant = ProductVariantFactory(tenant=tenant)
    StockService.intake(tenant=tenant, product_variant=variant, quantity=3, cost_price=100, created_by=owner)
    stock = variant.stock
    assert "Asl narx" in contents(client.post("/api/v1/inventory/stock/export/", {"ids": [stock.pk]}, format="json"))[0]
    staff = StaffFactory()
    employee = EmployeeFactory(user=staff, tenant=tenant)
    employee.permissions.add(Permission.objects.get(category="inventory", codename="view_stock"))
    client.force_authenticate(staff)
    assert client.post("/api/v1/inventory/stock/export/", {"ids": [stock.pk]}, format="json").status_code == 403
    assert client.post("/api/v1/inventory/stock/export/", {"ids": []}, format="json").status_code == 403
    batches = client.get("/api/v1/inventory/batches/")
    assert batches.status_code == 200
    assert "cost_price" not in batches.data[0]
    assert client.get("/api/v1/sales/export/").status_code == 403
    client.force_authenticate(owner)
    assert len(contents(client.post("/api/v1/inventory/stock/export/", {"ids": []}, format="json"))) == 1
    assert client.post("/api/v1/inventory/stock/export/", {"ids": [99999999]}, format="json").status_code == 400


def test_sales_export_includes_all_filtered_pages_and_escapes_excel_formula(client, owner, tenant):
    other = TenantFactory()
    SaleFactory(tenant=other, receipt_number="FILTER-FOREIGN")
    SaleFactory.create_batch(28, tenant=tenant, sold_by=owner)
    selected = SaleFactory(tenant=tenant, sold_by=owner, receipt_number="FILTER-LOCAL")
    rows = contents(client.get("/api/v1/sales/export/?page=2"))
    assert len(rows) == 30
    rows = contents(client.get("/api/v1/sales/export/?search=FILTER"))
    assert len(rows) == 2
    assert rows[1][0] == selected.receipt_number
    from apps.sales.models import Counterparty

    cp = Counterparty.objects.create(tenant=tenant, name='=HYPERLINK("bad")')
    response = client.post("/api/v1/sales/counterparties/export/", {"ids": [cp.pk]}, format="json")
    cell = load_workbook(io.BytesIO(response.content)).active["A6"]
    assert cell.data_type == "s"
    assert cell.value == cp.name


def test_generated_barcode_is_idempotent_and_tenant_scoped(client, tenant):
    variant = ProductVariantFactory(tenant=tenant)
    url = f"/api/v1/catalog/variants/{variant.pk}/barcode/"
    result = client.post(url)
    assert result.status_code == 200, result.data
    assert result.data["barcode"].isdigit()
    assert len(result.data["barcode"]) == 13
    digits = result.data["barcode"]
    assert sum(int(digit) * (1 if i % 2 == 0 else 3) for i, digit in enumerate(digits)) % 10 == 0
    assert client.post(url).data["barcode"] == result.data["barcode"]
    from apps.core.models import AuditLog

    assert AuditLog.objects.filter(tenant=tenant, action="barcode_generate", target_id=str(variant.pk)).count() == 1
    other = ProductVariantFactory()
    assert client.post(f"/api/v1/catalog/variants/{other.pk}/barcode/").status_code == 404


@pytest.mark.parametrize("existing_code", ["0012345678905", "INV-5-20002", "INV-5-20002-1"])
def test_existing_barcode_is_not_replaced(client, tenant, existing_code):
    variant = ProductVariantFactory(tenant=tenant, barcode=existing_code)
    result = client.post(f"/api/v1/catalog/variants/{variant.pk}/barcode/")
    assert result.status_code == 200, result.data
    assert result.data["barcode"] == existing_code
    variant.refresh_from_db()
    assert variant.barcode == existing_code


def test_numeric_barcode_generator_skips_collisions(client, tenant, monkeypatch):
    ProductVariantFactory(tenant=tenant, barcode="2000000000015")
    candidates = iter([1, 2])
    monkeypatch.setattr("apps.catalog.services.card_service.secrets.randbelow", lambda _: next(candidates))
    variant = ProductVariantFactory(tenant=tenant, barcode=None)
    result = client.post(f"/api/v1/catalog/variants/{variant.pk}/barcode/")
    assert result.status_code == 200, result.data
    assert result.data["barcode"] == "2000000000022"


def test_new_product_form_gets_a_free_shop_barcode_without_saving_anything(client, tenant, monkeypatch):
    # «Yangi shtrix-kod» in the new-product form: a free in-store EAN-13, nothing written.
    ProductVariantFactory(tenant=tenant, barcode="2000000000015")
    extra_owner = ProductVariantFactory(tenant=tenant)
    from apps.catalog.models import VariantBarcode

    VariantBarcode.objects.create(tenant=tenant, product_variant=extra_owner, barcode="2000000000022")
    candidates = iter([1, 2, 3])
    monkeypatch.setattr("apps.catalog.services.card_service.secrets.randbelow", lambda _: next(candidates))
    before = ProductVariant.objects.count()
    result = client.post("/api/v1/catalog/barcodes/new/")
    assert result.status_code == 200, result.data
    assert result.data == {"barcode": "2000000000039"}
    assert ProductVariant.objects.count() == before


def test_new_shop_barcode_needs_a_catalog_editing_right(tenant):
    cashier = StaffFactory()
    EmployeeFactory(user=cashier, tenant=tenant)
    api = APIClient()
    api.force_authenticate(cashier)
    api.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    assert api.post("/api/v1/catalog/barcodes/new/").status_code == 403


def import_job(tenant, user, names):
    from apps.catalog.services.import_service import CatalogImportService

    rows = [
        {"row_number": number, "data": {"name": name, "category": "Ombor", "price_recommended": "1000"}}
        for number, name in enumerate(names, start=2)
    ]
    return CatalogImportJob.objects.create(
        tenant=tenant,
        created_by=user,
        rows=CatalogImportService.check_rows(rows, tenant, user),
        expires_at=timezone.now() + timedelta(hours=1),
    )


@pytest.fixture
def failing_products(monkeypatch):
    """Product names whose creation fails, so a commit stops after the chunks before them."""
    from apps.catalog.services import ProductService, ProductServiceError

    names = set()
    create = ProductService.create.__func__

    def create_unless_failing(cls, **kwargs):
        if kwargs["name"] in names:
            raise ProductServiceError("Sinov xatosi")
        return create(cls, **kwargs)

    monkeypatch.setattr(ProductService, "create", classmethod(create_unless_failing))
    return names


def test_commit_saves_in_chunks_and_committing_again_continues(client, owner, tenant, monkeypatch, failing_products):
    from apps.catalog.services import import_service
    from apps.core.models import AuditLog

    monkeypatch.setattr(import_service, "COMMIT_CHUNK_ROWS", 2)
    job = import_job(tenant, owner, ["A", "B", "C", "D", "E"])
    url = f"/api/v1/catalog/import/{job.pk}/commit/"
    failing_products.add("C")
    failed = client.post(url)
    assert failed.status_code == 400
    assert "dastlabki 2 ta qator saqlandi" in failed.data["detail"]
    assert sorted(Product.objects.filter(tenant=tenant).values_list("name", flat=True)) == ["A", "B"]
    failing_products.clear()
    done = client.post(url)
    assert done.status_code == 200, done.data
    assert done.data["created_count"] == 5
    assert sorted(Product.objects.filter(tenant=tenant).values_list("name", flat=True)) == ["A", "B", "C", "D", "E"]
    assert sorted(done.data["variant_ids"]) == sorted(ProductVariant.objects.filter(tenant=tenant).values_list("pk", flat=True))
    assert client.post(url).data == done.data
    partial, complete = AuditLog.objects.filter(tenant=tenant, action="catalog_import").order_by("pk")
    assert partial.changes == {"saved_count": 2, "variant_ids": done.data["variant_ids"][:2], "completed": False}
    assert complete.changes == {"created_count": 5, "variant_ids": done.data["variant_ids"]}


def test_later_chunks_are_checked_again_and_an_expired_resume_names_the_saved_rows(
    client, owner, tenant, monkeypatch, failing_products
):
    from apps.catalog.models import Category
    from apps.catalog.services import import_service

    monkeypatch.setattr(import_service, "COMMIT_CHUNK_ROWS", 2)
    job = import_job(tenant, owner, ["A", "B", "C", "D"])
    url = f"/api/v1/catalog/import/{job.pk}/commit/"
    failing_products.add("C")
    assert client.post(url).status_code == 400
    failing_products.clear()
    # Someone adds "D" to the catalog between two commits of the file.
    ProductVariantFactory(product__category=Category.objects.get(tenant=tenant, name="Ombor"), product__name="D")
    response = client.post(url)
    assert response.status_code == 400
    assert response.data["detail"].startswith("Dastlabki 2 ta qator saqlangan")
    assert [int(row["row_number"]) for row in response.data["rows"]] == [4, 5]
    assert response.data["rows"][0]["errors"] == {} and "name" in response.data["rows"][1]["errors"]
    assert not Product.objects.filter(tenant=tenant, name="C").exists()
    CatalogImportJob.objects.filter(pk=job.pk).update(expires_at=timezone.now() - timedelta(seconds=1))
    expired = client.post(url)
    assert expired.status_code == 400
    assert "Dastlabki 2 ta qator saqlangan" in expired.data["detail"]


@pytest.mark.django_db(transaction=True)
def test_commit_releases_the_shop_lock_between_chunks(owner, tenant, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor

    from django.db import DatabaseError, close_old_connections, connections, transaction

    from apps.catalog.services import import_service
    from apps.catalog.services.import_service import CatalogImportService
    from apps.tenants.models import Tenant

    monkeypatch.setattr(import_service, "COMMIT_CHUNK_ROWS", 2)
    job = import_job(tenant, owner, ["A", "B", "C", "D", "E"])
    tenant_id = tenant.pk

    def shop_is_free():
        close_old_connections()
        try:
            with transaction.atomic():
                Tenant.objects.select_for_update(nowait=True).get(pk=tenant_id)
            return True
        except DatabaseError:
            return False
        finally:
            connections.close_all()

    free = []
    commit_chunk = CatalogImportService._commit_chunk.__func__

    def probe_then_commit(cls, **kwargs):
        with ThreadPoolExecutor(max_workers=1) as pool:
            free.append(pool.submit(shop_is_free).result())
        return commit_chunk(cls, **kwargs)

    monkeypatch.setattr(CatalogImportService, "_commit_chunk", classmethod(probe_then_commit))
    with transaction.atomic():
        Tenant.objects.select_for_update().get(pk=tenant_id)
        with ThreadPoolExecutor(max_workers=1) as pool:
            assert pool.submit(shop_is_free).result() is False
    assert CatalogImportService.commit(job_id=job.pk, tenant=tenant, user=owner)["created_count"] == 5
    assert free == [True, True, True]


def test_nul_characters_of_a_broken_export_are_dropped(client):
    preview = client.post(PREVIEW, {"file": csv_file("mahsulot,kategoriya,sotuv_narxi\nChoy\x00,Test,100\n")})
    assert preview.status_code == 201, preview.data
    assert preview.data["rows"][0]["data"]["name"] == "Choy"
