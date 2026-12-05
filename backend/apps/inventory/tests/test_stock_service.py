from decimal import Decimal

import pytest

from apps.catalog.models import ProductVariant
from apps.inventory.models import Stock, StockMovement
from apps.inventory.services import StockService, StockServiceError
from tests.factories import ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db


class TestIntake:
    def test_intake_creates_stock_row_lazily(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        assert not Stock.objects.filter(product_variant=variant).exists()

        StockService.intake(
            tenant=tenant, product_variant=variant, quantity=Decimal("10"),
            cost_price=Decimal("5000"), created_by=StaffFactory(),
        )

        stock = Stock.objects.get(product_variant=variant)
        assert stock.quantity == Decimal("10.000")
        assert stock.last_cost_price == Decimal("5000.00")

    def test_intake_without_cost_price_is_rejected(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        with pytest.raises(StockServiceError):
            StockService.intake(
                tenant=tenant, product_variant=variant, quantity=Decimal("10"),
                cost_price=None, created_by=StaffFactory(),
            )

    def test_second_intake_updates_last_cost_price_only_to_the_newest(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        user = StaffFactory()
        StockService.intake(tenant=tenant, product_variant=variant, quantity=Decimal("10"), cost_price=Decimal("5000"), created_by=user)
        StockService.intake(tenant=tenant, product_variant=variant, quantity=Decimal("5"), cost_price=Decimal("6000"), created_by=user)

        stock = Stock.objects.get(product_variant=variant)
        assert stock.quantity == Decimal("15.000")
        assert stock.last_cost_price == Decimal("6000.00")  # newest wins, not an average

    def test_intake_writes_an_immutable_movement_row(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        user = StaffFactory()
        movement = StockService.intake(tenant=tenant, product_variant=variant, quantity=Decimal("10"), cost_price=Decimal("5000"), created_by=user)

        assert movement.type == StockMovement.TYPE_KIRIM
        assert movement.direction == StockMovement.DIRECTION_IN
        assert movement.cost_price == Decimal("5000.00")
        assert movement.created_by == user

    def test_variant_from_a_different_tenant_is_rejected(self, tenant):
        foreign_variant = ProductVariantFactory()  # its own fresh tenant
        with pytest.raises(StockServiceError):
            StockService.intake(
                tenant=tenant, product_variant=foreign_variant, quantity=Decimal("1"),
                cost_price=Decimal("1"), created_by=StaffFactory(),
            )


class TestOutgoingMovementsBlockNegativeStock:
    def test_write_off_more_than_available_is_rejected(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        user = StaffFactory()
        StockService.intake(tenant=tenant, product_variant=variant, quantity=Decimal("3"), cost_price=Decimal("1000"), created_by=user)

        with pytest.raises(StockServiceError):
            StockService.write_off(tenant=tenant, product_variant=variant, quantity=Decimal("5"), created_by=user)

        # Rejected atomically -- quantity must be untouched.
        assert Stock.objects.get(product_variant=variant).quantity == Decimal("3.000")

    def test_supplier_return_exactly_at_balance_succeeds(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        user = StaffFactory()
        StockService.intake(tenant=tenant, product_variant=variant, quantity=Decimal("3"), cost_price=Decimal("1000"), created_by=user)

        StockService.supplier_return(tenant=tenant, product_variant=variant, quantity=Decimal("3"), created_by=user)

        assert Stock.objects.get(product_variant=variant).quantity == Decimal("0.000")

    def test_adjust_out_more_than_available_is_rejected(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        user = StaffFactory()
        with pytest.raises(StockServiceError):
            StockService.adjust(
                tenant=tenant, product_variant=variant, quantity=Decimal("1"),
                direction=StockMovement.DIRECTION_OUT, created_by=user,
            )


class TestCustomerReturnAndAdjust:
    def test_customer_return_increases_stock_without_cost_price(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        user = StaffFactory()
        movement = StockService.customer_return(tenant=tenant, product_variant=variant, quantity=Decimal("2"), created_by=user)

        assert movement.cost_price is None
        assert Stock.objects.get(product_variant=variant).quantity == Decimal("2.000")

    def test_adjust_requires_an_explicit_direction(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        with pytest.raises(StockServiceError):
            StockService.adjust(
                tenant=tenant, product_variant=variant, quantity=Decimal("1"),
                direction="sideways", created_by=StaffFactory(),
            )

    def test_adjust_in_direction_increases_stock(self, tenant):
        variant = ProductVariantFactory(tenant=tenant)
        StockService.adjust(
            tenant=tenant, product_variant=variant, quantity=Decimal("4"),
            direction=StockMovement.DIRECTION_IN, created_by=StaffFactory(),
        )
        assert Stock.objects.get(product_variant=variant).quantity == Decimal("4.000")


def legacy_dona(tenant, user, quantity, gone):
    """A “dona” stock holding a fraction recorded before whole pieces were required."""
    variant = ProductVariantFactory(tenant=tenant, unit="kg")
    StockService.intake(tenant=tenant, product_variant=variant, quantity=quantity, cost_price=Decimal("1000"), created_by=user)
    StockService.write_off(tenant=tenant, product_variant=variant, quantity=gone, created_by=user)
    ProductVariant.objects.filter(pk=variant.pk).update(unit="dona")
    variant.refresh_from_db()
    return variant


class TestDonaMovesInWholePieces:
    def test_a_fractional_dona_movement_is_rejected_and_kg_stays_fractional(self, tenant):
        user = StaffFactory()
        dona = ProductVariantFactory(tenant=tenant)
        with pytest.raises(StockServiceError, match="“dona” tovar miqdori butun son"):
            StockService.intake(
                tenant=tenant, product_variant=dona, quantity=Decimal("2.5"), cost_price=Decimal("1000"), created_by=user
            )
        assert not StockMovement.objects.filter(product_variant=dona).exists()
        StockService.intake(
            tenant=tenant, product_variant=dona, quantity=Decimal("2.000"), cost_price=Decimal("1000"), created_by=user
        )
        half = {"tenant": tenant, "product_variant": dona, "quantity": Decimal("0.5"), "created_by": user}
        for move in (
            lambda: StockService.supplier_return(**half),
            lambda: StockService.customer_return(**half),
            lambda: StockService.write_off(**half),
            lambda: StockService.adjust(**half, direction="out"),
            lambda: StockService.adjust(**half, direction="in"),
        ):
            with pytest.raises(StockServiceError, match="butun son"):
                move()
        assert Stock.objects.get(product_variant=dona).quantity == Decimal("2")

        kg = ProductVariantFactory(tenant=tenant, unit="kg")
        StockService.intake(tenant=tenant, product_variant=kg, quantity=Decimal("2.5"), cost_price=Decimal("1000"), created_by=user)
        StockService.write_off(tenant=tenant, product_variant=kg, quantity=Decimal("0.25"), created_by=user)
        assert Stock.objects.get(product_variant=kg).quantity == Decimal("2.25")

    def test_a_fraction_recorded_before_can_be_cleared_by_a_count_or_a_write_off(self, tenant):
        user = StaffFactory()
        counted = legacy_dona(tenant, user, Decimal("3"), Decimal("0.833"))  # 2.167 left
        with pytest.raises(StockServiceError, match="butun son"):
            StockService.adjust(
                tenant=tenant, product_variant=counted, quantity=Decimal("0.5"), direction="out", created_by=user
            )
        StockService.adjust(tenant=tenant, product_variant=counted, quantity=Decimal("0.167"), direction="out", created_by=user)
        assert Stock.objects.get(product_variant=counted).quantity == Decimal("2")

        topped_up = legacy_dona(tenant, user, Decimal("3"), Decimal("0.4"))  # 2.6 left
        StockService.adjust(tenant=tenant, product_variant=topped_up, quantity=Decimal("0.4"), direction="in", created_by=user)
        assert Stock.objects.get(product_variant=topped_up).quantity == Decimal("3")

        written_off = legacy_dona(tenant, user, Decimal("3"), Decimal("0.4"))  # 2.6 left
        with pytest.raises(StockServiceError, match="butun son"):
            StockService.write_off(tenant=tenant, product_variant=written_off, quantity=Decimal("0.5"), created_by=user)
        # Whole pieces still move while the fraction waits; then the fraction goes with a piece.
        StockService.supplier_return(tenant=tenant, product_variant=written_off, quantity=Decimal("1"), created_by=user)
        StockService.write_off(tenant=tenant, product_variant=written_off, quantity=Decimal("1.6"), created_by=user)
        assert Stock.objects.get(product_variant=written_off).quantity == Decimal("0")
