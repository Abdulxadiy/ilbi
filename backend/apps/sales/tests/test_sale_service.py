import pytest
from decimal import Decimal
from datetime import timedelta
from django.utils import timezone
from django.test import override_settings

from apps.inventory.services import StockService, StockServiceError
from apps.inventory.models import StockMovement
from apps.sales.models import Sale, Notification
from apps.sales.services import SaleService, SaleServiceError
from apps.tenants.models import SellerProfile
from tests.factories import (
    TenantFactory,
    OwnerFactory,
    CategoryFactory,
    ProductFactory,
    ProductVariantFactory,
    CounterpartyFactory,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def uzs_variant(tenant, owner):
    cat = CategoryFactory(tenant=tenant, currency="UZS")
    prod = ProductFactory(tenant=tenant, category=cat)
    var = ProductVariantFactory(
        tenant=tenant,
        product=prod,
        price_partner=Decimal("8000.00"),
        price_min=Decimal("10000.00"),
        price_recommended=Decimal("12000.00"),
    )
    StockService.intake(
        tenant=tenant,
        product_variant=var,
        quantity=Decimal("50.000"),
        cost_price=Decimal("7000.00"),
        created_by=owner,
    )
    return var


@pytest.fixture
def usd_variant(tenant, owner):
    cat = CategoryFactory(tenant=tenant, currency="USD")
    prod = ProductFactory(tenant=tenant, category=cat)
    var = ProductVariantFactory(
        tenant=tenant,
        product=prod,
        price_partner=Decimal("15.00"),
        price_min=Decimal("18.00"),
        price_recommended=Decimal("20.00"),
    )
    StockService.intake(
        tenant=tenant,
        product_variant=var,
        quantity=Decimal("30.000"),
        cost_price=Decimal("12.00"),
        created_by=owner,
    )
    return var


class TestSaleServiceCreation:
    @override_settings(DEBUG=False)
    def test_production_pos_sells_under_an_approved_seller_profile(self, tenant, staff, uzs_variant):
        # The seller profile's approval opens the till; the receipt stays a sale record,
        # the seller's own cash register gives the fiscal receipt.
        sale = SaleService.create_sale(
            tenant=tenant, user=staff,
            items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1"}],
            payment_type="cash",
        )[0]
        assert sale.total_amount == Decimal("12000.00")

    @override_settings(DEBUG=False)
    def test_production_pos_stays_closed_without_an_approved_seller_profile(self, tenant, staff, uzs_variant):
        tenant.seller_profile.status = SellerProfile.STATUS_PENDING
        tenant.seller_profile.save(update_fields=["status"])

        with pytest.raises(SaleServiceError, match="hali tasdiqlanmagan"):
            SaleService.create_sale(
                tenant=tenant, user=staff,
                items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1"}],
                payment_type="cash",
            )

    def test_pos_rejects_tenant_without_seller_profile(self, tenant, staff, uzs_variant):
        tenant.seller_profile = None
        tenant.save(update_fields=["seller_profile"])

        with pytest.raises(SaleServiceError, match="sotuvchi profili biriktirilmagan"):
            SaleService.create_sale(
                tenant=tenant, user=staff,
                items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1"}],
                payment_type="cash",
            )

    def test_pos_requires_a_currently_approved_seller_profile(self, tenant, staff, uzs_variant):
        tenant.seller_profile.status = SellerProfile.STATUS_PENDING
        tenant.seller_profile.save(update_fields=["status"])

        with pytest.raises(SaleServiceError, match="hali tasdiqlanmagan"):
            SaleService.create_sale(
                tenant=tenant, user=staff,
                items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1"}],
                payment_type="cash",
            )

    def test_pos_rejects_expired_seller_profile(self, tenant, staff, uzs_variant):
        tenant.seller_profile.expires_at = timezone.now() - timedelta(seconds=1)
        tenant.seller_profile.save(update_fields=["expires_at"])

        with pytest.raises(SaleServiceError, match="muddati tugagan"):
            SaleService.create_sale(
                tenant=tenant, user=staff,
                items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1"}],
                payment_type="cash",
            )

    def test_sale_cost_is_the_cost_of_the_batches_it_took(self, tenant, staff, owner):
        from apps.inventory.models import StockBatch

        cat = CategoryFactory(tenant=tenant, currency="UZS")
        var = ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=cat))

        def intake(quantity, cost):
            StockService.intake(
                tenant=tenant, product_variant=var, quantity=Decimal(quantity), cost_price=Decimal(cost), created_by=owner
            )

        def sell(quantity):
            sale = SaleService.create_sale(
                tenant=tenant, user=staff, items_data=[{"product_variant_id": var.id, "quantity": quantity}],
                payment_type="cash",
            )[0]
            return sale.items.get().cost_price

        intake("10", "7000")
        intake("10", "9000")
        assert sell("5") == Decimal("7000.00")  # the older batch, not the latest price
        assert sell("8") == Decimal("7750.00")  # 5 x 7 000 + 3 x 9 000
        assert sell("5") == Decimal("9000.00")
        intake("1", "7000")
        assert sell("3") == Decimal("8333.33")  # 2 x 9 000 + 1 x 7 000, rounded to the tiyin
        intake("5", "9500")
        # A batch without a cost (for example from an old adjustment) counts at the last intake price.
        StockBatch.objects.filter(product_variant=var, quantity__gt=0).update(cost_price=None)
        assert sell("2") == Decimal("9500.00")

    def test_dona_goods_are_sold_in_whole_pieces(self, tenant, staff, owner):
        cat = CategoryFactory(tenant=tenant, currency="UZS")
        dona = ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=cat))
        kg = ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=cat), unit="kg")
        for variant in (dona, kg):
            StockService.intake(
                tenant=tenant, product_variant=variant, quantity=Decimal("3"), cost_price=Decimal("1000"), created_by=owner
            )

        def sell(dona_quantity):
            return SaleService.create_sale(
                tenant=tenant, user=staff, payment_type="cash",
                items_data=[
                    {"product_variant_id": kg.id, "quantity": "0.5"},
                    {"product_variant_id": dona.id, "quantity": dona_quantity},
                ],
            )[0]

        with pytest.raises(SaleServiceError, match="“dona” tovar miqdori butun son"):
            sell("0.333")
        assert not Sale.objects.filter(tenant=tenant).exists()
        assert not StockMovement.objects.filter(tenant=tenant, type=StockMovement.TYPE_SOTUV).exists()

        sale = sell("2.000")
        assert sorted(sale.items.values_list("quantity", flat=True)) == [Decimal("0.500"), Decimal("2.000")]

    def test_single_currency_sale_creates_one_receipt(self, tenant, staff, uzs_variant):
        sales = SaleService.create_sale(
            tenant=tenant,
            user=staff,
            items_data=[
                {
                    "product_variant_id": uzs_variant.id,
                    "quantity": "2",
                    "unit_price": "12000.00",
                }
            ],
            payment_type="cash",
        )

        assert len(sales) == 1
        sale = sales[0]
        assert sale.currency == "UZS"
        assert sale.total_amount == Decimal("24000.00")
        assert sale.status == Sale.STATUS_COMPLETED
        assert sale.receipt_number.startswith("POS-")
        assert sale.items.count() == 1

        item = sale.items.first()
        assert item.quantity == Decimal("2.000")
        assert item.unit_price == Decimal("12000.00")
        assert item.cost_price == Decimal("7000.00")
        assert item.total_price == Decimal("24000.00")

        # Check stock movement
        movement = StockMovement.objects.filter(sale=sale).first()
        assert movement is not None
        assert movement.type == StockMovement.TYPE_SOTUV
        assert movement.quantity == Decimal("2.000")
        uzs_variant.stock.refresh_from_db()
        assert uzs_variant.stock.quantity == Decimal("48.000")

    def test_usd_category_goods_sell_on_their_own_dollar_receipt(self, tenant, staff, uzs_variant, usd_variant):
        sales = SaleService.create_sale(
            tenant=tenant,
            user=staff,
            items_data=[
                {"product_variant_id": uzs_variant.id, "quantity": "3", "unit_price": "12000.00"},
                {"product_variant_id": usd_variant.id, "quantity": "1", "unit_price": "20.00"},
            ],
            payment_type="cash",
        )
        assert sorted((sale.currency, sale.total_amount) for sale in sales) == [
            ("USD", Decimal("20.00")), ("UZS", Decimal("36000.00")),
        ]
        assert not any("usd_sale" in sale.receipt_snapshot for sale in sales)
        uzs_variant.stock.refresh_from_db()
        usd_variant.stock.refresh_from_db()
        assert uzs_variant.stock.quantity == Decimal("47.000")
        assert usd_variant.stock.quantity == Decimal("29.000")

    def test_empty_cart_fails(self, tenant, staff):
        with pytest.raises(SaleServiceError, match="kamida bitta tovar"):
            SaleService.create_sale(
                tenant=tenant,
                user=staff,
                items_data=[],
            )

    def test_cart_exceeds_100_items_fails(self, tenant, staff, uzs_variant):
        items = [{"product_variant_id": uzs_variant.id, "quantity": "1"}] * 101
        with pytest.raises(SaleServiceError, match="ko'pi bilan 100 ta tovar"):
            SaleService.create_sale(
                tenant=tenant,
                user=staff,
                items_data=items,
            )

    def test_debt_sale_without_counterparty_fails(self, tenant, staff, uzs_variant):
        with pytest.raises(SaleServiceError, match="kontragent tanlanishi shart"):
            SaleService.create_sale(
                tenant=tenant,
                user=staff,
                items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1"}],
                payment_type="debt",
                counterparty=None,
            )

    def test_debt_sale_updates_uzs_counterparty_balance(self, tenant, staff, uzs_variant):
        cp = CounterpartyFactory(tenant=tenant)
        sales = SaleService.create_sale(
            tenant=tenant,
            user=staff,
            items_data=[
                {"product_variant_id": uzs_variant.id, "quantity": "2", "unit_price": "10000.00"},
            ],
            payment_type="debt",
            counterparty=cp,
        )
        assert len(sales) == 1
        cp.refresh_from_db()
        assert cp.debt_balance_uzs == Decimal("20000.00")
        assert cp.debt_balance_usd == Decimal("0.00")

    def test_partner_sale_enforces_1_narx(self, tenant, staff, uzs_variant):
        # When 1-narx is 0, fails
        uzs_variant.price_partner = Decimal("0.00")
        uzs_variant.save(update_fields=["price_partner"])

        with pytest.raises(SaleServiceError, match="ulgurji narx belgilanmagan"):
            SaleService.create_sale(
                tenant=tenant,
                user=staff,
                items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1"}],
                is_partner_sale=True,
            )

    def test_partner_sale_uses_partner_price(self, tenant, staff, uzs_variant):
        uzs_variant.price_partner = Decimal("8500.00")
        uzs_variant.save(update_fields=["price_partner"])

        sales = SaleService.create_sale(
            tenant=tenant,
            user=staff,
            items_data=[{"product_variant_id": uzs_variant.id, "quantity": "2"}],
            is_partner_sale=True,
        )
        sale = sales[0]
        assert sale.is_partner_sale is True
        assert sale.items.first().unit_price == Decimal("8500.00")
        assert sale.total_amount == Decimal("17000.00")

    def test_insufficient_stock_fails(self, tenant, staff, uzs_variant):
        # Current stock is 50.000, request 100.000
        with pytest.raises(StockServiceError, match="Omborda yetarli mahsulot"):
            SaleService.create_sale(
                tenant=tenant,
                user=staff,
                items_data=[{"product_variant_id": uzs_variant.id, "quantity": "100"}],
            )
        assert Sale.objects.filter(tenant=tenant).count() == 0

    def test_idempotency_key_returns_existing_sales(self, tenant, staff, uzs_variant):
        key = "idemp-key-12345"
        sales1 = SaleService.create_sale(
            tenant=tenant,
            user=staff,
            items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1", "unit_price": "10000"}],
            idempotency_key=key,
        )
        sales2 = SaleService.create_sale(
            tenant=tenant,
            user=staff,
            items_data=[{"product_variant_id": uzs_variant.id, "quantity": "1", "unit_price": "10000"}],
            idempotency_key=key,
        )

        assert len(sales1) == 1
        assert len(sales2) == 1
        assert sales1[0].id == sales2[0].id
        # Stock should only have been deducted ONCE (50 - 1 = 49)
        uzs_variant.stock.refresh_from_db()
        assert uzs_variant.stock.quantity == Decimal("49.000")

    def test_b2b_sale_sets_status_pending_and_notifies_receiver(self, tenant, staff, uzs_variant):
        b_owner = OwnerFactory()
        b_tenant = TenantFactory(owner=b_owner)
        cp = CounterpartyFactory(tenant=tenant, target_tenant=b_tenant)

        sales = SaleService.create_sale(
            tenant=tenant,
            user=staff,
            items_data=[{"product_variant_id": uzs_variant.id, "quantity": "5", "unit_price": "10000"}],
            counterparty=cp,
        )
        sale = sales[0]
        assert sale.status == Sale.STATUS_B2B_PENDING
        assert sale.b2b_target_tenant == b_tenant
        assert sale.b2b_expires_at is not None

        # Notification to B's owner
        notif = Notification.objects.filter(
            tenant=b_tenant,
            recipient=b_owner,
            type=Notification.TYPE_B2B_REQUEST,
        ).first()
        assert notif is not None
        assert "B2B tovar o'tkazmasi" in notif.title
