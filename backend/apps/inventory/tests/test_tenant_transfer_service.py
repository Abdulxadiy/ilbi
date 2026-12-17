from datetime import timedelta
from decimal import Decimal
import uuid

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.permissions.models import Permission
from apps.inventory.models import Stock, TenantTransfer
from apps.catalog.models import Category
from apps.inventory.services.stock_service import StockService
from apps.inventory.services.transfer_service import TenantTransferError, TenantTransferService
from apps.sales.models import Notification
from apps.tenants.models import SellerProfile
from tests.factories import EmployeeFactory, OwnerFactory, ProductVariantFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db


def paired_shops():
    owner = OwnerFactory()
    profile = SellerProfile.objects.create(
        owner=owner, legal_form="ytt", official_name="Test YTT", tax_identifier="123456789",
        status=SellerProfile.STATUS_APPROVED, expires_at=timezone.now() + timedelta(days=30),
    )
    source = TenantFactory(owner=owner, seller_profile=profile)
    destination = TenantFactory(owner=owner, seller_profile=profile)
    EmployeeFactory(user=owner, tenant=source, is_owner=True)
    EmployeeFactory(user=owner, tenant=destination, is_owner=True)
    return owner, profile, source, destination


def test_owner_transfer_waits_for_the_branch_to_receive_it():
    """2026-12-17: only the goods travel, even between the owner's own shops. The stock leaves
    the sender at once and reaches the branch when it receives them, in a category it picks."""
    owner, _, source, destination = paired_shops()
    source_variant = ProductVariantFactory(tenant=source)
    destination_category = Category.objects.create(tenant=destination, name="Local category", kod="LOCAL", currency="UZS")
    StockService.intake(
        tenant=source, product_variant=source_variant, quantity=Decimal("8"),
        cost_price=Decimal("1"), created_by=owner,
    )

    transfer = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{
            "source_variant_id": source_variant.id,
            "quantity": Decimal("3"),
            # An older client still sends the branch's category: the receiver decides now.
            "destination_category_id": destination_category.id,
        }],
    )

    assert transfer.status == TenantTransfer.STATUS_PENDING
    assert transfer.received_by_id is None
    assert Stock.objects.get(tenant=source, product_variant=source_variant).quantity == Decimal("5")
    assert not Stock.objects.filter(tenant=destination).exists()
    line = transfer.items.get()
    assert line.destination_variant_id is None and line.destination_category_id is None
    notice = Notification.objects.get(tenant=destination, recipient=owner)
    assert notice.type == Notification.TYPE_TENANT_TRANSFER
    assert notice.link == "/inventory/transfers"
    assert f"#{transfer.id}" in notice.message

    received = TenantTransferService.receive(
        transfer_id=transfer.id, destination=destination, actor=owner,
        items=[{"item_id": line.id, "received_quantity": Decimal("3"),
                "destination_category_id": destination_category.id}],
    )
    line.refresh_from_db()
    assert received.status == TenantTransfer.STATUS_DELIVERED
    assert received.received_by_id == owner.id
    assert line.destination_variant.tenant_id == destination.id
    assert line.destination_variant.product.category_id == destination_category.id
    assert Stock.objects.get(tenant=destination, product_variant=line.destination_variant).quantity == Decimal("3")
    with pytest.raises(TenantTransferError, match="kutilayotgan"):
        TenantTransferService.receive(
            transfer_id=transfer.id, destination=destination, actor=owner,
            items=[{"item_id": line.id, "received_quantity": Decimal("3")}],
        )


def test_staff_transfer_waits_for_receipt_and_records_partial_discrepancy():
    owner, profile, source, destination = paired_shops()
    sender = StaffFactory()
    receiver = StaffFactory()
    EmployeeFactory(user=sender, tenant=source, is_owner=False)
    EmployeeFactory(user=receiver, tenant=destination, is_owner=False)
    source_variant = ProductVariantFactory(tenant=source)
    destination_category = Category.objects.create(tenant=destination, name="Accessories", kod="ACC", currency="UZS")
    StockService.intake(
        tenant=source, product_variant=source_variant, quantity=Decimal("8"),
        cost_price=Decimal("1"), created_by=owner,
    )

    transfer = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=sender, request_key=uuid.uuid4(),
        items=[{"source_variant_id": source_variant.id, "quantity": Decimal("5")}],
    )
    line = transfer.items.get()
    assert transfer.status == TenantTransfer.STATUS_PENDING
    assert Stock.objects.get(tenant=source, product_variant=source_variant).quantity == Decimal("3")
    assert not Stock.objects.filter(tenant=destination).exists()

    received = TenantTransferService.receive(
        transfer_id=transfer.id, destination=destination, actor=receiver,
        items=[{
            "item_id": line.id,
            "received_quantity": Decimal("4"),
            "destination_category_id": destination_category.id,
            "discrepancy_reason": "Bitta dona yetib kelmadi",
        }],
    )

    assert received.status == TenantTransfer.STATUS_DISCREPANCY
    assert line.__class__.objects.get(pk=line.id).destination_variant.product.category_id == destination_category.id
    assert Stock.objects.get(tenant=destination).quantity == Decimal("4")
    assert Stock.objects.get(tenant=source, product_variant=source_variant).quantity == Decimal("3")


def test_same_seller_profile_is_required_and_staff_cannot_claim_owner_shortcut():
    owner, _, source, destination = paired_shops()
    other_profile = SellerProfile.objects.create(
        owner=owner, legal_form="mchj", official_name="Other entity", tax_identifier="987654321",
        status=SellerProfile.STATUS_APPROVED, expires_at=timezone.now() + timedelta(days=30),
    )
    different_seller = TenantFactory(owner=owner, seller_profile=other_profile)
    EmployeeFactory(user=owner, tenant=different_seller, is_owner=True)
    source_variant = ProductVariantFactory(tenant=source)
    StockService.intake(
        tenant=source, product_variant=source_variant, quantity=Decimal("2"),
        cost_price=Decimal("1"), created_by=owner,
    )
    with pytest.raises(TenantTransferError, match="ikki xil sotuvchi profiliga"):
        TenantTransferService.dispatch(
            source=source, destination_id=different_seller.id, actor=owner, request_key=uuid.uuid4(),
            items=[{"source_variant_id": source_variant.id, "quantity": Decimal("1")}],
        )

    sender = StaffFactory()
    EmployeeFactory(user=sender, tenant=source, is_owner=False)
    pending = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=sender, request_key=uuid.uuid4(),
        items=[{"source_variant_id": source_variant.id, "quantity": Decimal("1")}],
    )
    assert pending.status == TenantTransfer.STATUS_PENDING
    assert pending.received_by_id is None


def test_physical_return_is_separate_and_source_stock_returns_only_on_acceptance():
    owner, _, source, destination = paired_shops()
    sender = StaffFactory()
    receiver = StaffFactory()
    EmployeeFactory(user=sender, tenant=source, is_owner=False)
    EmployeeFactory(user=receiver, tenant=destination, is_owner=False)
    source_variant = ProductVariantFactory(tenant=source)
    category = Category.objects.create(tenant=destination, name="Category", kod="CAT", currency="UZS")
    StockService.intake(
        tenant=source, product_variant=source_variant, quantity=Decimal("8"),
        cost_price=Decimal("1"), created_by=owner,
    )
    dispatched = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=sender, request_key=uuid.uuid4(),
        items=[{"source_variant_id": source_variant.id, "quantity": Decimal("5")}],
    )
    original_line = dispatched.items.get()
    TenantTransferService.receive(
        transfer_id=dispatched.id, destination=destination, actor=receiver,
        items=[{"item_id": original_line.id, "received_quantity": Decimal("5"),
                "destination_category_id": category.id}],
    )
    original_line.refresh_from_db()

    returning = TenantTransferService.start_return(
        transfer_id=dispatched.id, source=destination, actor=receiver, request_key=uuid.uuid4(),
        items=[{"original_item_id": original_line.id, "quantity": Decimal("2")}],
    )

    assert returning.status == TenantTransfer.STATUS_PENDING
    assert Stock.objects.get(tenant=source, product_variant=source_variant).quantity == Decimal("3")
    assert Stock.objects.get(tenant=destination, product_variant=original_line.destination_variant).quantity == Decimal("3")
    return_line = returning.items.get()
    accepted_return = TenantTransferService.receive(
        transfer_id=returning.id, destination=source, actor=owner,
        items=[{"item_id": return_line.id, "received_quantity": Decimal("2")}],
    )

    original_line.refresh_from_db()
    assert accepted_return.kind == TenantTransfer.KIND_RETURN
    assert original_line.quantity_returned == Decimal("2")
    assert Stock.objects.get(tenant=source, product_variant=source_variant).quantity == Decimal("5")
    assert Stock.objects.get(tenant=destination, product_variant=original_line.destination_variant).quantity == Decimal("3")


def test_idempotency_key_replay_does_not_deduct_stock_twice():
    owner, _, source, destination = paired_shops()
    variant = ProductVariantFactory(tenant=source)
    category = Category.objects.create(tenant=destination, name="Category", kod="CAT", currency="UZS")
    StockService.intake(
        tenant=source, product_variant=variant, quantity=Decimal("5"),
        cost_price=Decimal("1"), created_by=owner,
    )
    key = uuid.uuid4()
    payload = [{"source_variant_id": variant.id, "quantity": Decimal("2"), "destination_category_id": category.id}]
    first = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=key, items=payload,
    )
    replay = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=key, items=payload,
    )

    assert first.id == replay.id
    assert TenantTransfer.objects.count() == 1
    assert Stock.objects.get(tenant=source, product_variant=variant).quantity == Decimal("3")


def test_transfer_api_resolves_same_profile_targets_and_records_actual_receive():
    owner, profile, source, destination = paired_shops()
    sender = StaffFactory()
    receiver = StaffFactory()
    sender_employee = EmployeeFactory(user=sender, tenant=source, is_owner=False)
    receiver_employee = EmployeeFactory(user=receiver, tenant=destination, is_owner=False)
    transfer_permission = Permission.objects.get(category="inventory", codename="transfer_stock")
    sender_employee.permissions.add(transfer_permission)
    receiver_employee.permissions.add(transfer_permission)
    variant = ProductVariantFactory(tenant=source)
    category = Category.objects.create(tenant=destination, name="Accessories", kod="ACC", currency="UZS")
    StockService.intake(
        tenant=source, product_variant=variant, quantity=Decimal("5"),
        cost_price=Decimal("1"), created_by=owner,
    )
    source_client = APIClient()
    source_client.force_authenticate(sender)

    targets = source_client.get("/api/v1/tenants/current/transfer-targets/", HTTP_X_TENANT_ID=str(source.id))
    assert targets.status_code == 200
    assert [target["id"] for target in targets.data] == [destination.id]
    sent = source_client.post(
        "/api/v1/inventory/transfers/",
        {"request_key": str(uuid.uuid4()), "destination_tenant_id": destination.id,
         "items": [{"source_variant_id": variant.id, "quantity": "2.000"}]},
        format="json", HTTP_X_TENANT_ID=str(source.id),
    )
    assert sent.status_code == 201
    assert sent.data["status"] == TenantTransfer.STATUS_PENDING

    line = sent.data["items"][0]
    destination_client = APIClient()
    destination_client.force_authenticate(receiver)
    received = destination_client.post(
        f"/api/v1/inventory/transfers/{sent.data['id']}/receive/",
        {"items": [{"item_id": line["id"], "received_quantity": "2.000",
                    "destination_category_id": category.id, "discrepancy_reason": ""}]},
        format="json", HTTP_X_TENANT_ID=str(destination.id),
    )

    assert received.status_code == 200
    assert received.data["status"] == TenantTransfer.STATUS_DELIVERED
    assert Stock.objects.get(tenant=destination).quantity == Decimal("2")
    assert received.data["created_by_name"] == (sender.get_full_name() or sender.username)
    assert received.data["received_by_name"] == (receiver.get_full_name() or receiver.username)
    assert received.data["items"][0]["unit"] == variant.unit

    def listed(direction):
        response = destination_client.get(
            "/api/v1/inventory/transfers/", {"direction": direction, "page": 1},
            HTTP_X_TENANT_ID=str(destination.id),
        )
        return response.status_code, [row["id"] for row in response.data.get("results", [])]

    assert listed("incoming") == (200, [sent.data["id"]])
    assert listed("outgoing") == (200, [])
    assert listed("sideways")[0] == 400


def receive_all(transfer, destination, actor, **choice):
    return TenantTransferService.receive(
        transfer_id=transfer.id, destination=destination, actor=actor,
        items=[{"item_id": line.id, "received_quantity": line.quantity_sent, **choice}
               for line in transfer.items.order_by("id")],
    )


def test_one_owner_shops_without_seller_profile_move_goods_through_receipt():
    """v2.1.9: an owner's own shops need no seller profile to move goods between them."""
    owner = OwnerFactory()
    source = TenantFactory(owner=owner, seller_profile=None)
    destination = TenantFactory(owner=owner, seller_profile=None)
    for shop in (source, destination):
        EmployeeFactory(user=owner, tenant=shop, is_owner=True)
    source_variant = ProductVariantFactory(tenant=source, price_recommended=Decimal("15000"), barcode="4780000000017")
    same_name = Category.objects.create(
        tenant=destination, name=source_variant.product.category.name.upper(), kod="SAME",
        currency=source_variant.currency,
    )
    StockService.intake(
        tenant=source, product_variant=source_variant, quantity=Decimal("5"),
        cost_price=Decimal("2"), created_by=owner,
    )
    client = APIClient()
    client.force_authenticate(owner)
    targets = client.get("/api/v1/tenants/current/transfer-targets/", HTTP_X_TENANT_ID=str(source.id))
    assert [row["id"] for row in targets.json()] == [destination.id]
    options = client.get("/api/v1/inventory/operations/transfer-options/", HTTP_X_TENANT_ID=str(source.id))
    # Only the goods travel: the sender no longer sees or picks the branch's categories.
    assert options.json()["targets"] == [{"id": destination.id, "name": destination.name, "categories": []}]

    transfer = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{"source_variant_id": source_variant.id, "quantity": Decimal("3")}],
    )
    assert transfer.status == TenantTransfer.STATUS_PENDING
    assert transfer.seller_profile_id is None
    assert Stock.objects.get(tenant=source, product_variant=source_variant).quantity == Decimal("2")
    assert not Stock.objects.filter(tenant=destination).exists()

    plan = TenantTransferService.receive_plan(transfer_id=transfer.id, destination=destination)
    assert plan["items"][0]["match"] is None
    assert plan["items"][0]["suggested_category_id"] == same_name.id
    # Nothing chosen: the same-named category takes the goods, with the sender's price.
    receive_all(transfer, destination, owner)
    arrived = Stock.objects.get(tenant=destination)
    assert arrived.quantity == Decimal("3")
    assert arrived.product_variant.product.category_id == same_name.id
    assert arrived.product_variant.price_recommended == Decimal("15000")

    # The next transfer finds the same goods by barcode, even under another name.
    arrived.product_variant.product.name = "Boshqa nom"
    arrived.product_variant.product.save()
    again = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{"source_variant_id": source_variant.id, "quantity": Decimal("1")}],
    )
    plan = TenantTransferService.receive_plan(transfer_id=again.id, destination=destination)
    assert plan["items"][0]["match"]["variant_id"] == arrived.product_variant_id
    assert plan["items"][0]["suggested_category_id"] is None
    receive_all(again, destination, owner)
    assert Stock.objects.get(tenant=destination).quantity == Decimal("4")

    stranger_shop = TenantFactory(owner=OwnerFactory())
    with pytest.raises(TenantTransferError, match="bitta egasining"):
        TenantTransferService.dispatch(
            source=source, destination_id=stranger_shop.id, actor=owner, request_key=uuid.uuid4(),
            items=[{"source_variant_id": source_variant.id, "quantity": Decimal("1")}],
        )


def test_receiver_creates_one_new_category_for_new_goods():
    owner, _, source, destination = paired_shops()
    first = ProductVariantFactory(tenant=source, barcode="4780000000101")
    second = ProductVariantFactory(tenant=source, barcode="4780000000102")
    for variant in (first, second):
        StockService.intake(tenant=source, product_variant=variant, quantity=Decimal("4"),
                            cost_price=Decimal("3"), created_by=owner)
    transfer = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{"source_variant_id": first.id, "quantity": Decimal("2")},
               {"source_variant_id": second.id, "quantity": Decimal("1")}],
    )
    plan = TenantTransferService.receive_plan(transfer_id=transfer.id, destination=destination)
    assert [row["suggested_category_id"] for row in plan["items"]] == [None, None]

    with pytest.raises(TenantTransferError, match="kategoriya tanlang yoki yangisini yarating"):
        receive_all(transfer, destination, owner)
    with pytest.raises(TenantTransferError, match="kategoriya tanlang yoki yangisini yarating"):
        receive_all(transfer, destination, owner, new_category_name="   ")
    assert not Category.objects.filter(tenant=destination).exists()

    receive_all(transfer, destination, owner, new_category_name="  Yangi   kelganlar ")
    created = Category.objects.get(tenant=destination)
    assert created.name == "Yangi kelganlar"
    assert created.currency == "UZS" and created.parent_id is None and created.kod
    arrived = Stock.objects.filter(tenant=destination).select_related("product_variant__product")
    assert sorted(stock.product_variant.barcode for stock in arrived) == ["4780000000101", "4780000000102"]
    assert {stock.product_variant.product.category_id for stock in arrived} == {created.id}

    # The same name again (any case) reuses that category.
    third = ProductVariantFactory(tenant=source)
    StockService.intake(tenant=source, product_variant=third, quantity=Decimal("1"),
                        cost_price=Decimal("3"), created_by=owner)
    later = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{"source_variant_id": third.id, "quantity": Decimal("1")}],
    )
    receive_all(later, destination, owner, new_category_name="YANGI KELGANLAR")
    assert Category.objects.filter(tenant=destination).count() == 1
    assert later.items.get().destination_variant.product.category_id == created.id


def test_receipt_refuses_a_category_in_the_other_currency():
    owner, _, source, destination = paired_shops()
    variant = ProductVariantFactory(tenant=source)
    StockService.intake(tenant=source, product_variant=variant, quantity=Decimal("2"),
                        cost_price=Decimal("3"), created_by=owner)
    dollars = Category.objects.create(tenant=destination, name="Telefonlar", kod="TEL", currency="USD")
    transfer = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{"source_variant_id": variant.id, "quantity": Decimal("2")}],
    )
    with pytest.raises(TenantTransferError, match="valyutasida bor"):
        receive_all(transfer, destination, owner, new_category_name="telefonlar")
    with pytest.raises(TenantTransferError, match="Shu valyutadagi kategoriyani tanlang"):
        receive_all(transfer, destination, owner, destination_category_id=dollars.id)
    assert Category.objects.filter(tenant=destination).count() == 1
    assert TenantTransfer.objects.get(pk=transfer.id).status == TenantTransfer.STATUS_PENDING


def test_receive_plan_is_shown_only_to_the_receiving_shop():
    owner, _, source, destination = paired_shops()
    variant = ProductVariantFactory(tenant=source)
    StockService.intake(tenant=source, product_variant=variant, quantity=Decimal("2"),
                        cost_price=Decimal("3"), created_by=owner)
    parent = Category.objects.create(tenant=destination, name="Aksessuarlar", kod="AKS", currency="UZS")
    Category.objects.create(tenant=destination, name="Kabellar", kod="KAB", currency="UZS", parent=parent)
    Category.objects.create(tenant=destination, name="Arxiv", kod="ARX", currency="UZS", is_active=False)
    transfer = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{"source_variant_id": variant.id, "quantity": Decimal("2")}],
        note="Ertalab yetkaziladi",
    )
    with pytest.raises(TenantTransfer.DoesNotExist):
        TenantTransferService.receive_plan(transfer_id=transfer.id, destination=source)

    client = APIClient()
    client.force_authenticate(owner)
    url = f"/api/v1/inventory/transfers/{transfer.id}/receive-plan/"
    assert client.get(url, HTTP_X_TENANT_ID=str(source.id)).status_code == 404
    response = client.get(url, HTTP_X_TENANT_ID=str(destination.id))
    assert response.status_code == 200
    data = response.json()
    assert data["source_tenant_name"] == source.name and data["note"] == "Ertalab yetkaziladi"
    assert [(row["name"], row["parent_name"]) for row in data["categories"]] == [
        ("Aksessuarlar", ""), ("Kabellar", "Aksessuarlar"),
    ]
    row = data["items"][0]
    assert row["product_name"] == variant.product.name and row["quantity_sent"] == "2.000"
    assert row["source_category_name"] == variant.product.category.name


def test_receiving_shop_staff_with_the_transfer_right_are_told():
    owner, _, source, destination = paired_shops()
    allowed, plain, sender_staff = StaffFactory(), StaffFactory(), StaffFactory()
    EmployeeFactory(user=allowed, tenant=destination, is_owner=False).permissions.add(
        Permission.objects.get(category="inventory", codename="transfer_stock"),
    )
    EmployeeFactory(user=plain, tenant=destination, is_owner=False)
    EmployeeFactory(user=sender_staff, tenant=source, is_owner=False).permissions.add(
        Permission.objects.get(category="inventory", codename="transfer_stock"),
    )
    variant = ProductVariantFactory(tenant=source)
    StockService.intake(tenant=source, product_variant=variant, quantity=Decimal("2"),
                        cost_price=Decimal("3"), created_by=owner)
    TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=sender_staff, request_key=uuid.uuid4(),
        items=[{"source_variant_id": variant.id, "quantity": Decimal("1")}],
    )
    told = set(Notification.objects.filter(type=Notification.TYPE_TENANT_TRANSFER).values_list("recipient_id", flat=True))
    assert told == {owner.id, allowed.id}
    assert not Notification.objects.filter(tenant=source).exists()


def test_owner_return_also_waits_for_the_first_shop_to_receive_it():
    owner, _, source, destination = paired_shops()
    variant = ProductVariantFactory(tenant=source)
    category = Category.objects.create(tenant=destination, name="Qabul", kod="QAB", currency="UZS")
    StockService.intake(tenant=source, product_variant=variant, quantity=Decimal("5"),
                        cost_price=Decimal("3"), created_by=owner)
    transfer = TenantTransferService.dispatch(
        source=source, destination_id=destination.id, actor=owner, request_key=uuid.uuid4(),
        items=[{"source_variant_id": variant.id, "quantity": Decimal("4")}],
    )
    receive_all(transfer, destination, owner, destination_category_id=category.id)
    line = transfer.items.get()

    returning = TenantTransferService.start_return(
        transfer_id=transfer.id, source=destination, actor=owner, request_key=uuid.uuid4(),
        items=[{"original_item_id": line.id, "quantity": Decimal("1")}],
    )
    assert returning.status == TenantTransfer.STATUS_PENDING
    assert Stock.objects.get(tenant=destination, product_variant=line.destination_variant).quantity == Decimal("3")
    assert Stock.objects.get(tenant=source, product_variant=variant).quantity == Decimal("1")
    assert Notification.objects.filter(tenant=source, recipient=owner, title="Ortga qaytgan tovar keldi").exists()
    plan = TenantTransferService.receive_plan(transfer_id=returning.id, destination=source)
    assert plan["kind"] == TenantTransfer.KIND_RETURN
    assert plan["items"][0]["match"]["variant_id"] == variant.id

    receive_all(returning, source, owner)
    line.refresh_from_db()
    assert Stock.objects.get(tenant=source, product_variant=variant).quantity == Decimal("2")
    assert line.quantity_returned == Decimal("1") and line.quantity_return_in_transit == Decimal("0")
