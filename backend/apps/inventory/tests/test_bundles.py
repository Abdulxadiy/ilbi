"""Bundles (F-12): the recipe, assembling, taking apart, and what the reports show.

The point of every test here is that nothing is created or lost: what the components were
worth before an assembly is what the bundle is worth after it, and taking it apart gives the
value back. The shop's inventory must come out the same either way.
"""

from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import BundleRecipe
from apps.core.models import AuditAction, AuditLog
from apps.inventory.models import Stock, StockMovement
from apps.inventory.services import StockService
from apps.permissions.models import Permission
from tests.factories import (
    CategoryFactory,
    EmployeeFactory,
    ProductFactory,
    ProductVariantFactory,
    StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db

BUNDLES = "/api/v1/catalog/bundles/"
DOCUMENTS = "/api/v1/inventory/documents/"
D = Decimal


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(
            category=category, codename=codename, defaults={"name": codename}
        )
        employee.permissions.add(permission)
    return user


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def held(tenant, variant):
    row = Stock.objects.filter(tenant=tenant, product_variant=variant).first()
    return row.quantity if row else D("0")


def stock_value(tenant, *variants):
    """What the shop's stock of these products is worth at its own last cost."""
    total = D("0")
    for row in Stock.objects.filter(tenant=tenant, product_variant__in=variants):
        if row.last_cost_price is not None:
            total += row.quantity * row.last_cost_price
    return total


@pytest.fixture
def owner_client(tenant):
    return client_for(tenant.owner)


@pytest.fixture
def parts(tenant):
    """Two components with stock: 100 of a 2 000 one, 100 of a 5 000 one."""
    tea = ProductVariantFactory(tenant=tenant, name="Choy")
    cup = ProductVariantFactory(tenant=tenant, name="Piyola")
    for variant, cost in ((tea, "2000.00"), (cup, "5000.00")):
        StockService.intake(
            tenant=tenant, product_variant=variant, quantity=D("100"),
            cost_price=D(cost), created_by=tenant.owner,
        )
    return tea, cup


@pytest.fixture
def basket(tenant):
    return ProductVariantFactory(tenant=tenant, name="Sovg‘a to‘plami")


def recipe_payload(bundle, tea, cup):
    return {
        "variant_id": bundle.pk,
        "note": "Bitta to‘plam: 2 choy, 4 piyola",
        "lines": [
            {"product_variant": tea.pk, "quantity": "2"},
            {"product_variant": cup.pk, "quantity": "4"},
        ],
    }


def make_recipe(client, bundle, tea, cup):
    created = client.post(BUNDLES, recipe_payload(bundle, tea, cup), format="json")
    assert created.status_code == 201, created.data
    return created.data


# -- the recipe --------------------------------------------------------------


def test_recipe_is_written_read_and_counted(owner_client, tenant, parts, basket):
    tea, cup = parts
    row = make_recipe(owner_client, basket, tea, cup)
    assert row["revision"] == 1
    assert [line["quantity"] for line in row["components"]] == ["2.000", "4.000"]
    # 100 tea makes 50 baskets, 100 cups make 25: the shortest component decides.
    assert row["buildable"] == 25
    # One basket is worth 2 × 2 000 + 4 × 5 000.
    assert row["cost_price"] == "24000.00"

    listed = owner_client.get(BUNDLES)
    assert listed.status_code == 200
    assert [item["name"] for item in listed.data["results"]] == [row["name"]]

    one = owner_client.get(f"{BUNDLES}{row['id']}/")
    assert one.status_code == 200
    assert one.data["components"][0]["stock"] == "100.000"


def test_recipe_refuses_itself_a_bundle_inside_a_bundle_and_a_second_recipe(
    owner_client, tenant, parts, basket
):
    tea, cup = parts
    itself = owner_client.post(
        BUNDLES, {"variant_id": basket.pk, "lines": [{"product_variant": basket.pk, "quantity": "1"}]},
        format="json",
    )
    assert itself.status_code == 400
    assert "o‘z tarkibiga" in itself.data["detail"]

    make_recipe(owner_client, basket, tea, cup)
    again = owner_client.post(BUNDLES, recipe_payload(basket, tea, cup), format="json")
    assert again.status_code == 400
    assert "allaqachon" in again.data["detail"]

    big = ProductVariantFactory(tenant=tenant, name="Katta to‘plam")
    nested = owner_client.post(
        BUNDLES,
        {"variant_id": big.pk, "lines": [{"product_variant": basket.pk, "quantity": "1"}]},
        format="json",
    )
    assert nested.status_code == 400
    assert "to‘plam ichiga to‘plam" in nested.data["detail"]


def test_a_product_already_inside_a_bundle_does_not_become_a_bundle(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    nested = owner_client.post(
        BUNDLES, {"variant_id": tea.pk, "lines": [{"product_variant": cup.pk, "quantity": "1"}]}, format="json",
    )
    assert nested.status_code == 400
    assert "to‘plam ichiga to‘plam" in nested.data["detail"]


def dollar_variant(tenant, name):
    category = CategoryFactory(tenant=tenant, currency="USD")
    return ProductVariantFactory(tenant=tenant, name=name, product=ProductFactory(tenant=tenant, category=category))


def test_a_bundle_does_not_add_dollars_to_soms(owner_client, tenant, parts, basket):
    """A 10 dollar component would make the bundle cost 10 so‘m more, and its profit false."""
    phone = dollar_variant(tenant, "Telefon")
    refused = owner_client.post(
        BUNDLES, {"variant_id": basket.pk, "lines": [{"product_variant": phone.pk, "quantity": "1"}]}, format="json",
    )
    assert refused.status_code == 400
    assert "har xil valyutada" in refused.data["detail"]


def test_an_assembly_stops_when_a_component_moved_to_dollars(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    draft = owner_client.post(DOCUMENTS, assemble_payload(basket, 1), format="json")
    assert draft.status_code == 201, draft.data
    tea.product.category = CategoryFactory(tenant=tenant, currency="USD")
    tea.product.save(update_fields=["category"])

    done = owner_client.post(f"{DOCUMENTS}{draft.data['id']}/complete/", format="json")
    assert done.status_code == 400
    assert "har xil valyutada" in done.data["detail"]
    assert held(tenant, tea) == D("100")


def test_recipe_refuses_a_duplicate_line_and_a_fraction_of_a_piece(owner_client, tenant, parts, basket):
    tea, _ = parts
    twice = owner_client.post(
        BUNDLES,
        {"variant_id": basket.pk, "lines": [
            {"product_variant": tea.pk, "quantity": "1"},
            {"product_variant": tea.pk, "quantity": "2"},
        ]},
        format="json",
    )
    assert twice.status_code == 400
    assert "allaqachon bor" in twice.data["detail"]

    half = owner_client.post(
        BUNDLES,
        {"variant_id": basket.pk, "lines": [{"product_variant": tea.pk, "quantity": "1.5"}]},
        format="json",
    )
    assert half.status_code == 400
    assert "butun son" in half.data["detail"]


def test_recipe_belongs_to_one_shop(owner_client, tenant, parts, basket):
    other = TenantFactory()
    theirs = ProductVariantFactory(tenant=other)
    refused = owner_client.post(
        BUNDLES,
        {"variant_id": basket.pk, "lines": [{"product_variant": theirs.pk, "quantity": "1"}]},
        format="json",
    )
    assert refused.status_code == 400
    assert "topilmadi" in refused.data["detail"]


def test_recipe_changes_bump_the_revision_only_when_the_contents_change(owner_client, tenant, parts, basket):
    tea, cup = parts
    row = make_recipe(owner_client, basket, tea, cup)
    renamed = owner_client.patch(f"{BUNDLES}{row['id']}/", {"note": "Boshqa izoh"}, format="json")
    assert renamed.status_code == 200
    assert renamed.data["revision"] == 1

    changed = owner_client.patch(
        f"{BUNDLES}{row['id']}/",
        {"lines": [{"product_variant": tea.pk, "quantity": "3"}, {"product_variant": cup.pk, "quantity": "4"}]},
        format="json",
    )
    assert changed.status_code == 200
    assert changed.data["revision"] == 2
    assert AuditLog.objects.filter(tenant=tenant, action=AuditAction.BUNDLE_RECIPE_CHANGE).count() == 3


def test_recipe_needs_the_product_permissions(tenant, parts, basket):
    tea, cup = parts
    reader = client_for(staff_with(tenant, "catalog.view_product"))
    writer = client_for(staff_with(tenant, "catalog.change_product", "catalog.view_product"))
    row = make_recipe(writer, basket, tea, cup)

    assert reader.get(BUNDLES).status_code == 200
    refused = reader.patch(f"{BUNDLES}{row['id']}/", {"note": "..."}, format="json")
    assert refused.status_code == 403

    stranger = client_for(staff_with(tenant, "inventory.view_stock"))
    assert stranger.get(BUNDLES).status_code == 403


def test_recipe_hides_cost_without_the_cost_permission(tenant, parts, basket):
    tea, cup = parts
    writer = client_for(staff_with(tenant, "catalog.change_product", "catalog.view_product"))
    row = make_recipe(writer, basket, tea, cup)
    assert "cost_price" not in row
    assert "cost_price" not in row["components"][0]


# -- assembling --------------------------------------------------------------


def assemble_payload(bundle, count):
    return {"kind": "assemble", "lines": [{"product_variant_id": bundle.pk, "quantity": str(count)}]}


def test_assembling_moves_the_components_value_into_the_bundle(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    before = stock_value(tenant, tea, cup, basket)

    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 10), format="json")
    assert created.status_code == 201, created.data
    assert created.data["display_number"] == "TY-00001"
    # A draft moves nothing, and already shows what it would move.
    assert created.data["bundle"]["components"][0]["quantity"] == "20.000"
    assert created.data["bundle"]["components"][1]["quantity"] == "40.000"
    assert held(tenant, tea) == D("100")

    done = owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data
    assert held(tenant, tea) == D("80")
    assert held(tenant, cup) == D("60")
    assert held(tenant, basket) == D("10")
    # 20 × 2 000 + 40 × 5 000 = 240 000, so a basket costs 24 000 and nothing is lost.
    assert done.data["cost_totals"] == {"UZS": "240000.00"}
    assert done.data["lines"][0]["cost_price"] == "24000.00"
    assert stock_value(tenant, tea, cup, basket) == before
    # The component list is for everyone; what each component was worth needs the cost
    # permission, so it comes alongside, keyed by product.
    assert [part["cost"] for part in done.data["bundle_cost"]] == ["40000.00", "200000.00"]
    assert [row["variant"] for row in done.data["bundle_cost"]] == [tea.pk, cup.pk]
    assert "cost" not in done.data["bundle"]["components"][0]


def test_assembling_writes_its_own_movement_types_not_write_offs(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 5), format="json")
    owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    types = dict(
        StockMovement.objects.filter(tenant=tenant)
        .exclude(type=StockMovement.TYPE_KIRIM)
        .values_list("product_variant_id", "type")
    )
    assert types[tea.pk] == StockMovement.TYPE_BUNDLE_OUT
    assert types[basket.pk] == StockMovement.TYPE_BUNDLE_IN
    assert not StockMovement.objects.filter(tenant=tenant, type=StockMovement.TYPE_ISROFGARCHILIK).exists()


def test_assembling_refuses_more_than_the_stock_covers(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 30), format="json")
    assert created.status_code == 201
    refused = owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    assert refused.status_code == 400
    assert "omborda" in refused.data["detail"]
    # All or nothing: the first component is not taken when the second is short.
    assert held(tenant, tea) == D("100")
    assert held(tenant, basket) == D("0")


def test_assembling_refuses_a_product_that_is_not_a_bundle_or_whose_recipe_is_stopped(
    owner_client, tenant, parts, basket
):
    tea, cup = parts
    plain = owner_client.post(DOCUMENTS, assemble_payload(tea, 1), format="json")
    assert plain.status_code == 400
    assert "to‘plam emas" in plain.data["detail"]

    row = make_recipe(owner_client, basket, tea, cup)
    owner_client.patch(f"{BUNDLES}{row['id']}/", {"is_active": False}, format="json")
    stopped = owner_client.post(DOCUMENTS, assemble_payload(basket, 1), format="json")
    assert stopped.status_code == 400
    assert "to‘xtatilgan" in stopped.data["detail"]


def test_a_changed_recipe_refuses_an_old_draft_until_it_is_looked_at(owner_client, tenant, parts, basket):
    tea, cup = parts
    row = make_recipe(owner_client, basket, tea, cup)
    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 2), format="json")
    document_id = created.data["id"]

    owner_client.patch(
        f"{BUNDLES}{row['id']}/",
        {"lines": [{"product_variant": tea.pk, "quantity": "3"}, {"product_variant": cup.pk, "quantity": "4"}]},
        format="json",
    )
    refused = owner_client.post(f"{DOCUMENTS}{document_id}/complete/", format="json")
    assert refused.status_code == 409
    assert refused.data["code"] == "bundle_recipe_changed"
    assert refused.data["revision"] == 2
    # The answer carries what the new recipe would move, and nothing has moved yet.
    assert refused.data["document"]["bundle"]["changed"] is True
    assert refused.data["document"]["bundle"]["components"][0]["quantity"] == "6.000"
    assert held(tenant, tea) == D("100")

    # Saving the draft again is how the person says they have seen the new recipe.
    again = owner_client.patch(
        f"{DOCUMENTS}{document_id}/",
        {"lines": [{"product_variant_id": basket.pk, "quantity": "2"}]},
        format="json",
    )
    assert again.status_code == 200
    assert again.data["bundle"]["changed"] is False
    done = owner_client.post(f"{DOCUMENTS}{document_id}/complete/", format="json")
    assert done.status_code == 200, done.data
    assert held(tenant, tea) == D("94")


def test_a_bundle_document_takes_one_line_a_whole_count_and_no_supplier(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    two_lines = owner_client.post(
        DOCUMENTS,
        {"kind": "assemble", "lines": [
            {"product_variant_id": basket.pk, "quantity": "1"},
            {"product_variant_id": tea.pk, "quantity": "1"},
        ]},
        format="json",
    )
    assert two_lines.status_code == 400
    assert "bitta qator" in two_lines.data["detail"]

    half = owner_client.post(DOCUMENTS, assemble_payload(basket, "1.5"), format="json")
    assert half.status_code == 400
    assert "butun son" in half.data["detail"]

    from apps.inventory.models import Supplier

    supplier = Supplier.objects.create(tenant=tenant, name="Baraka Savdo")
    with_supplier = owner_client.post(
        DOCUMENTS, {**assemble_payload(basket, 1), "supplier_id": supplier.pk}, format="json"
    )
    assert with_supplier.status_code == 400
    assert "ta’minotchi bo‘lmaydi" in with_supplier.data["detail"]


def test_assembling_needs_the_stock_correction_permission(tenant, parts, basket):
    tea, cup = parts
    owner = client_for(tenant.owner)
    make_recipe(owner, basket, tea, cup)
    reader = client_for(staff_with(tenant, "inventory.view_stock"))
    refused = reader.post(DOCUMENTS, assemble_payload(basket, 1), format="json")
    assert refused.status_code == 403

    worker = client_for(staff_with(tenant, "inventory.view_stock", "inventory.adjust_stock"))
    created = worker.post(DOCUMENTS, assemble_payload(basket, 1), format="json")
    assert created.status_code == 201, created.data
    done = worker.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data


# -- taking apart ------------------------------------------------------------


def test_taking_a_bundle_apart_gives_the_components_back_with_its_value(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    assembled = owner_client.post(DOCUMENTS, assemble_payload(basket, 10), format="json")
    owner_client.post(f"{DOCUMENTS}{assembled.data['id']}/complete/", format="json")
    before = stock_value(tenant, tea, cup, basket)

    created = owner_client.post(
        DOCUMENTS,
        {"kind": "disassemble", "lines": [{"product_variant_id": basket.pk, "quantity": "4"}]},
        format="json",
    )
    assert created.status_code == 201, created.data
    assert created.data["display_number"] == "TA-00001"
    done = owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data
    assert held(tenant, basket) == D("6")
    assert held(tenant, tea) == D("88")
    assert held(tenant, cup) == D("76")
    # 4 baskets were worth 96 000; the components get it back in proportion to their own cost.
    assert done.data["cost_totals"] == {"UZS": "96000.00"}
    assert [part["cost"] for part in done.data["bundle_cost"]] == ["16000.00", "80000.00"]
    assert stock_value(tenant, tea, cup, basket) == before


def test_assembling_and_taking_apart_leave_the_stock_exactly_as_it_was(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    before = {variant.pk: held(tenant, variant) for variant in (tea, cup, basket)}
    value = stock_value(tenant, tea, cup, basket)

    for kind, count in (("assemble", 7), ("disassemble", 7)):
        created = owner_client.post(
            DOCUMENTS, {"kind": kind, "lines": [{"product_variant_id": basket.pk, "quantity": str(count)}]},
            format="json",
        )
        done = owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
        assert done.status_code == 200, done.data

    assert {variant.pk: held(tenant, variant) for variant in (tea, cup, basket)} == before
    assert stock_value(tenant, tea, cup, basket) == value


def test_taking_apart_refuses_more_bundles_than_the_shop_holds(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    created = owner_client.post(
        DOCUMENTS, {"kind": "disassemble", "lines": [{"product_variant_id": basket.pk, "quantity": "1"}]},
        format="json",
    )
    refused = owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    assert refused.status_code == 400
    assert "omborda" in refused.data["detail"]
    assert held(tenant, tea) == D("100")


def test_a_completed_bundle_document_keeps_what_moved_even_after_the_recipe_changes(
    owner_client, tenant, parts, basket
):
    tea, cup = parts
    row = make_recipe(owner_client, basket, tea, cup)
    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 3), format="json")
    document_id = created.data["id"]
    owner_client.post(f"{DOCUMENTS}{document_id}/complete/", format="json")

    owner_client.patch(
        f"{BUNDLES}{row['id']}/",
        {"lines": [{"product_variant": tea.pk, "quantity": "9"}]},
        format="json",
    )
    read = owner_client.get(f"{DOCUMENTS}{document_id}/")
    assert read.status_code == 200
    assert [part["quantity"] for part in read.data["bundle"]["components"]] == ["6.000", "12.000"]
    assert read.data["bundle"]["revision"] == 1


def test_a_recipe_a_document_used_is_stopped_not_deleted(owner_client, tenant, parts, basket):
    tea, cup = parts
    row = make_recipe(owner_client, basket, tea, cup)
    spare = ProductVariantFactory(tenant=tenant, name="Ikkinchi to‘plam")
    unused = make_recipe(owner_client, spare, tea, cup)
    assert owner_client.delete(f"{BUNDLES}{unused['id']}/").status_code == 204

    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 1), format="json")
    owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    refused = owner_client.delete(f"{BUNDLES}{row['id']}/")
    assert refused.status_code == 400
    assert "to‘xtatib" in refused.data["detail"]
    assert BundleRecipe.objects.filter(pk=row["id"]).exists()


def test_a_worker_without_the_cost_permission_sees_what_moved_but_not_its_value(
    tenant, parts, basket
):
    tea, cup = parts
    make_recipe(client_for(tenant.owner), basket, tea, cup)
    worker = client_for(staff_with(tenant, "inventory.view_stock", "inventory.adjust_stock"))
    created = worker.post(DOCUMENTS, assemble_payload(basket, 2), format="json")
    done = worker.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data
    assert [part["quantity"] for part in done.data["bundle"]["components"]] == ["4.000", "8.000"]
    assert "bundle_cost" not in done.data
    assert "cost_totals" not in done.data


# -- what the reports show ---------------------------------------------------


def test_bundle_moves_are_counted_apart_from_goods_that_really_left(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 5), format="json")
    owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")

    from apps.analytics.services.daily_summary_service import OUTGOING_COLUMNS
    from apps.analytics.services.stock_analysis_service import MOVEMENT_COLUMNS

    assert MOVEMENT_COLUMNS[StockMovement.TYPE_BUNDLE_OUT] == "bundles"
    assert MOVEMENT_COLUMNS[StockMovement.TYPE_BUNDLE_IN] == "bundles"
    # The day's summary counts what the shop lost; a bundle loses nothing.
    assert StockMovement.TYPE_BUNDLE_OUT not in OUTGOING_COLUMNS
    assert StockMovement.TYPE_BUNDLE_IN not in OUTGOING_COLUMNS

    from apps.analytics.services.stock_analysis_service import StockAnalysisService

    today = timezone.localdate()
    report = StockAnalysisService.balance(tenant, start=today, end=today, today=today)
    rows = {row["product_variant_id"]: row for row in report["rows"]}
    assert rows[tea.pk]["bundles"] == D("-10.000")
    assert rows[basket.pk]["bundles"] == D("5.000")
    assert rows[tea.pk]["write_offs"] == D("0")


def test_the_document_file_lists_what_the_assembly_consumed(owner_client, tenant, parts, basket):
    tea, cup = parts
    make_recipe(owner_client, basket, tea, cup)
    created = owner_client.post(DOCUMENTS, assemble_payload(basket, 2), format="json")
    owner_client.post(f"{DOCUMENTS}{created.data['id']}/complete/", format="json")
    file = owner_client.get(f"{DOCUMENTS}{created.data['id']}/export/")
    assert file.status_code == 200
    assert file["Content-Type"].startswith("application/vnd.openxmlformats")
    assert len(file.content) > 1000


def test_a_desktop_sends_recipes_to_the_live_server(settings, owner_client, tenant, parts, basket):
    from apps.catalog.services.bundle_service import BundleService, BundleServiceError
    from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES

    assert "catalog/bundles/" in LIVE_ONLY_PREFIXES
    settings.DESKTOP_MODE = True
    tea, _ = parts
    with pytest.raises(BundleServiceError, match="jonli serverda"):
        BundleService.create(
            tenant, actor=tenant.owner, variant_id=basket.pk,
            lines=[{"product_variant": tea.pk, "quantity": "1"}],
        )


def test_an_installed_desktop_still_recognizes_the_database(parts):
    """New movement types and document kinds are choices, not columns, so a desktop that
    was set up before this release keeps working with its local copy."""
    from apps.desktop_sync.snapshots import LABELS, schema_signature

    assert "inventory.warehousedocument" not in LABELS
    assert "catalog.bundlerecipe" not in LABELS
    assert schema_signature()


def test_an_assembly_with_an_unknown_component_cost_leaves_the_bundle_without_one(
    owner_client, tenant, basket
):
    """A component that came in without a purchase price cannot say what the bundle is
    worth, so the document shows no value rather than a made-up one."""
    free = ProductVariantFactory(tenant=tenant, name="Qadoq")
    StockService.adjust(
        tenant=tenant, product_variant=free, quantity=D("50"),
        direction=StockMovement.DIRECTION_IN, created_by=tenant.owner,
    )
    created = owner_client.post(
        BUNDLES, {"variant_id": basket.pk, "lines": [{"product_variant": free.pk, "quantity": "2"}]},
        format="json",
    )
    assert created.status_code == 201, created.data
    assert created.data["cost_price"] is None

    document = owner_client.post(DOCUMENTS, assemble_payload(basket, 3), format="json")
    done = owner_client.post(f"{DOCUMENTS}{document.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data
    assert done.data["lines"][0]["cost_price"] is None
    assert done.data["cost_totals"] == {}
    assert held(tenant, basket) == D("3")
    assert held(tenant, free) == D("44")


def test_taking_apart_splits_the_value_to_the_last_cent(owner_client, tenant, basket):
    """Three components, a value that does not divide by three: the parts must still add up
    to exactly what the bundle was worth, or the shop's stock drifts with every disassembly."""
    from apps.inventory.services.bundle_assembly import _share

    parts = _share(D("100.00"), [D("1"), D("1"), D("1")], 3)
    assert sum(parts) == D("100.00")
    assert parts == [D("33.33"), D("33.33"), D("33.34")]
    # Nothing known about what the parts are worth: still split, and still to the cent.
    even = _share(D("10.00"), [D("0"), D("0"), D("0")], 3)
    assert sum(even) == D("10.00")
    assert _share(None, [D("1")], 1) == [None]
    # A value too small to share out never leaves a component below zero.
    tiny = _share(D("0.02"), [D("1")] * 4, 4)
    assert sum(tiny) == D("0.02")
    assert min(tiny) >= 0
