from decimal import Decimal

from django.db import transaction

from apps.inventory.models import Stock, StockMovement


class StockServiceError(Exception):
    """
    Raised for invalid Stock/StockMovement operations (e.g.
    insufficient quantity, wrong tenant).
    """


class NotEnoughStockError(StockServiceError):
    """More goes out than the shelf holds. Callers may word it their own way."""

    def __init__(self, product_variant, *, available, requested):
        self.available, self.requested = available, requested
        super().__init__(
            f"{product_variant}: omborda {quantity_text(available)} bor, {quantity_text(requested)} chiqarilmoqda."
        )


def quantity_text(value) -> str:
    """Decimal("3.000") -> "3", Decimal("1.250") -> "1.25"."""
    text = format(Decimal(str(value)).normalize(), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def fractional_pieces(unit, quantity) -> bool:
    """True for a fractional quantity of goods counted in pieces. “Dona” goods are
    counted in whole pieces; kg, litr and metr may be fractional."""
    quantity = quantity if isinstance(quantity, Decimal) else Decimal(str(quantity))
    return unit == "dona" and quantity != quantity.to_integral_value()


def whole_pieces_error(product_variant, quantity, *, remaining=None):
    """The message for a fractional “dona” quantity, or None when the quantity is fine.

    A quantity equal to `remaining` -- all that is left of a line recorded before
    this rule -- passes, so an old fractional line can still be closed."""
    if fractional_pieces(product_variant.unit, quantity) and quantity != remaining:
        return f"{product_variant}: “dona” tovar miqdori butun son bo‘lishi kerak."
    return None


_FIXED_DIRECTION_BY_TYPE = {
    StockMovement.TYPE_KIRIM: StockMovement.DIRECTION_IN,
    StockMovement.TYPE_SOTUV: StockMovement.DIRECTION_OUT,
    StockMovement.TYPE_MIJOZ_QAYTARDI: StockMovement.DIRECTION_IN,
    StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH: StockMovement.DIRECTION_OUT,
    StockMovement.TYPE_ISROFGARCHILIK: StockMovement.DIRECTION_OUT,
    StockMovement.TYPE_SALE_RESTORE: StockMovement.DIRECTION_IN,
    StockMovement.TYPE_BUNDLE_OUT: StockMovement.DIRECTION_OUT,
    StockMovement.TYPE_BUNDLE_IN: StockMovement.DIRECTION_IN,
}


class StockService:
    @staticmethod
    def _get_or_create_locked_stock(tenant, product_variant):
        """Get the Stock row (the catalog opens it at 0 when a card is made;
        a card from before inventory migration 0027 may still lack one, so
        create it then), and lock it for the rest of this transaction so two
        concurrent movements against the same variant can never race each
        other's balance check."""
        stock, _ = Stock.objects.get_or_create(
            tenant=tenant,
            product_variant=product_variant,
            defaults={"quantity": Decimal("0")},
        )
        # get_or_create() doesn't lock on the "got" path -- re-fetch
        # with select_for_update() to guarantee the lock either way.
        stock = Stock.objects.select_for_update().get(pk=stock.pk)
        return stock

    @staticmethod
    def _check_whole_pieces(product_variant, quantity, type, direction, sale, balance):
        """A “dona” movement must be whole. Two kinds may still carry a fraction,
        because they only undo or clear one recorded before this rule: a return
        against a sale (its service bounds it by the sale line), and a stock
        correction or write-off that leaves a whole balance."""
        if sale is not None and direction == StockMovement.DIRECTION_IN:
            return
        if type in (StockMovement.TYPE_TUZATISH, StockMovement.TYPE_ISROFGARCHILIK) and not fractional_pieces(
            product_variant.unit, balance
        ):
            return
        message = whole_pieces_error(product_variant, quantity)
        if message:
            raise StockServiceError(message)

    @classmethod
    @transaction.atomic
    def apply_movement(
        cls,
        *,
        tenant,
        product_variant,
        type: str,
        quantity: Decimal,
        direction: str,
        created_by,
        cost_price: Decimal = None,
        note: str = "",
        sale=None,
        batch_code="", expires_on=None, batch_id=None, batch_manifest=None, return_offset=None,
        supplier: str = "",
    ) -> StockMovement:
        if product_variant.tenant_id != tenant.id:
            raise StockServiceError("Tovar shu do‘konga tegishli emas.")
        if quantity <= 0:
            raise StockServiceError("Miqdor 0 dan katta bo‘lishi kerak.")

        from apps.tenants.models import Tenant
        Tenant.objects.select_for_update().get(pk=tenant.pk)
        stock = cls._get_or_create_locked_stock(tenant, product_variant)
        from apps.inventory.services.batch_service import BatchService
        BatchService.ensure_balance(stock)

        if direction == StockMovement.DIRECTION_OUT:
            if stock.quantity < quantity:
                raise NotEnoughStockError(product_variant, available=stock.quantity, requested=quantity)
            stock.quantity -= quantity
        else:
            stock.quantity += quantity
        cls._check_whole_pieces(product_variant, quantity, type, direction, sale, stock.quantity)

        if type == StockMovement.TYPE_KIRIM or (direction == "in" and cost_price is not None):
            stock.last_cost_price = cost_price
        stock.save(update_fields=["quantity", "last_cost_price", "updated_at"])

        clean_supplier = (supplier or "").strip()
        movement = StockMovement.objects.create(
            tenant=tenant,
            product_variant=product_variant,
            type=type,
            direction=direction,
            quantity=quantity,
            cost_price=cost_price if type == StockMovement.TYPE_KIRIM else None,
            note=note,
            sale=sale,
            created_by=created_by,
            supplier=clean_supplier,
        )

        BatchService.record(
            movement,
            batch_code=batch_code,
            expires_on=expires_on,
            batch_id=batch_id,
            manifest=batch_manifest,
            return_offset=return_offset,
            supplier=clean_supplier,
        )
        return movement

    # -- Public, explicit-verb API -- one method per real-world action,
    # mirroring EmployeeService.hire()/fire() rather than one generic
    # "record_movement(type=...)" entry point. --

    @classmethod
    def intake(
        cls,
        *,
        tenant,
        product_variant,
        quantity,
        cost_price,
        created_by,
        note="",
        sale=None,
        batch_code="",
        expires_on=None,
        batch_manifest=None,
        supplier="",
    ) -> StockMovement:
        """A purchase/restock -- the only movement type that carries a
        cost_price, and the only one gated by `add_stock_intake` rather
        than `adjust_stock` (see api/v1/inventory/views)."""
        if cost_price is None:
            raise StockServiceError("Kirim uchun tannarx kiritilishi kerak.")
        return cls.apply_movement(
            tenant=tenant,
            product_variant=product_variant,
            type=StockMovement.TYPE_KIRIM,
            quantity=quantity,
            direction=_FIXED_DIRECTION_BY_TYPE[StockMovement.TYPE_KIRIM],
            created_by=created_by,
            cost_price=cost_price,
            note=note,
            sale=sale,
            batch_code=batch_code,
            expires_on=expires_on,
            batch_manifest=batch_manifest,
            supplier=supplier,
        )

    @classmethod
    @transaction.atomic
    def batch_intake(
        cls,
        *,
        tenant,
        items: list[dict],
        created_by,
        supplier: str = "",
        faktura_number: str = "",
        common_note: str = "",
    ) -> list[StockMovement]:
        """A batch restock of multiple products in a single atomic transaction.

        Each item dict must contain:
          - product_variant: ProductVariant
          - quantity: Decimal
          - cost_price: Decimal
          - note: optional str
        """
        if not items:
            raise StockServiceError("Kamida bitta tovar kiritilishi shart.")
        if len(items) > 100:
            raise StockServiceError("Bitta partiyada ko'pi bilan 100 ta tovar bo'lishi mumkin.")

        clean_supplier = (supplier or "").strip()
        header_parts = []
        if clean_supplier:
            header_parts.append(f"Ta’minotchi: {clean_supplier}")
        if faktura_number and faktura_number.strip():
            header_parts.append(f"Faktura: {faktura_number.strip()}")
        if common_note and common_note.strip():
            header_parts.append(common_note.strip())
        composite_header = " | ".join(header_parts)

        movements = []
        for it in sorted(items, key=lambda row: row["product_variant"].pk):
            item_note = it.get("note", "").strip() if it.get("note") else ""
            final_note = (
                f"{composite_header} | {item_note}"
                if composite_header and item_note
                else composite_header or item_note
            )

            item_supplier = (it.get("supplier") or clean_supplier).strip()
            movement = cls.intake(
                tenant=tenant,
                product_variant=it["product_variant"],
                quantity=it["quantity"],
                cost_price=it["cost_price"],
                created_by=created_by,
                note=final_note,
                batch_code=it.get("batch_code", ""),
                expires_on=it.get("expires_on"),
                supplier=item_supplier,
            )
            movements.append(movement)

        return movements

    @classmethod
    def customer_return(cls, *, tenant, product_variant, quantity, created_by, note="", sale=None, batch_id=None, return_offset=None) -> StockMovement:
        return cls.apply_movement(
            tenant=tenant, product_variant=product_variant, type=StockMovement.TYPE_MIJOZ_QAYTARDI,
            quantity=quantity, direction=_FIXED_DIRECTION_BY_TYPE[StockMovement.TYPE_MIJOZ_QAYTARDI],
            created_by=created_by, note=note, sale=sale, batch_id=batch_id, return_offset=return_offset,
        )

    @classmethod
    def supplier_return(
        cls, *, tenant, product_variant, quantity, created_by, note="", batch_id=None, supplier=""
    ) -> StockMovement:
        return cls.apply_movement(
            tenant=tenant, product_variant=product_variant,
            type=StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH, quantity=quantity,
            direction=_FIXED_DIRECTION_BY_TYPE[StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH],
            created_by=created_by, note=note, batch_id=batch_id, supplier=supplier,
        )

    @classmethod
    def write_off(cls, *, tenant, product_variant, quantity, created_by, note="", batch_id=None) -> StockMovement:
        """Spoilage/damage/expiry -- goods that leave the shop without
        being sold or returned anywhere."""
        movement = cls.apply_movement(
            tenant=tenant, product_variant=product_variant, type=StockMovement.TYPE_ISROFGARCHILIK,
            quantity=quantity, direction=_FIXED_DIRECTION_BY_TYPE[StockMovement.TYPE_ISROFGARCHILIK],
            created_by=created_by, note=note, batch_id=batch_id,
        )
        from apps.core.models import AuditAction
        from apps.core.services.audit_service import AuditService
        AuditService.log(
            action=AuditAction.STOCK_ADJUSTMENT,
            actor=created_by,
            tenant=tenant,
            target_model="StockMovement",
            target_id=str(movement.id),
            changes={
                "product_variant_id": product_variant.id,
                "type": StockMovement.TYPE_ISROFGARCHILIK,
                "quantity": str(quantity),
                "note": note,
            },
            description=f"Hisobdan chiqarildi (buzilgan): {quantity}, tovar #{product_variant.id}",
        )
        return movement

    @classmethod
    def bundle_out(cls, *, tenant, product_variant, quantity, created_by, note="", batch_id=None) -> StockMovement:
        """What an assembly or a disassembly consumed (F-12): the components of a bundle being
        made, or the bundle being taken apart. The goods stay in the shop, so this is not a
        write-off; the value follows into whatever the document produced."""
        return cls.apply_movement(
            tenant=tenant, product_variant=product_variant, type=StockMovement.TYPE_BUNDLE_OUT,
            quantity=quantity, direction=_FIXED_DIRECTION_BY_TYPE[StockMovement.TYPE_BUNDLE_OUT],
            created_by=created_by, note=note, batch_id=batch_id,
        )

    @classmethod
    def bundle_in(cls, *, tenant, product_variant, quantity, created_by, cost_price=None, note="",
                  batch_code="", expires_on=None) -> StockMovement:
        """What an assembly or a disassembly produced (F-12): the bundle itself, or the components
        it was taken apart into. ``cost_price`` is the value that came with it from the goods the
        document consumed, so the shop's inventory is worth the same before and after."""
        manifest = [{
            "batch_code": batch_code,
            "expires_on": expires_on,
            "quantity": str(quantity),
            "cost_price": cost_price,
            "supplier": "",
        }]
        return cls.apply_movement(
            tenant=tenant, product_variant=product_variant, type=StockMovement.TYPE_BUNDLE_IN,
            quantity=quantity, direction=_FIXED_DIRECTION_BY_TYPE[StockMovement.TYPE_BUNDLE_IN],
            created_by=created_by, cost_price=cost_price, note=note, batch_manifest=manifest,
        )

    @classmethod
    def adjust(cls, *, tenant, product_variant, quantity, direction, created_by, note="", batch_id=None) -> StockMovement:
        """An inventory-count correction -- the one type without a fixed
        direction; the caller (a stocktake) says which way it goes."""
        if direction not in (StockMovement.DIRECTION_IN, StockMovement.DIRECTION_OUT):
            raise StockServiceError("Tuzatish yo‘nalishi kirim yoki chiqim bo‘lishi kerak.")
        movement = cls.apply_movement(
            tenant=tenant, product_variant=product_variant, type=StockMovement.TYPE_TUZATISH,
            quantity=quantity, direction=direction, created_by=created_by, note=note, batch_id=batch_id,
        )
        from apps.core.models import AuditAction
        from apps.core.services.audit_service import AuditService
        AuditService.log(
            action=AuditAction.STOCK_ADJUSTMENT,
            actor=created_by,
            tenant=tenant,
            target_model="StockMovement",
            target_id=str(movement.id),
            changes={
                "product_variant_id": product_variant.id,
                "type": StockMovement.TYPE_TUZATISH,
                "direction": direction,
                "quantity": str(quantity),
                "note": note,
            },
            description=f"Qoldiq tuzatildi ({'kirim' if direction == 'in' else 'chiqim'}): {quantity}, tovar #{product_variant.id}",
        )
        return movement
