import hashlib
import json
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from apps.catalog.models import Category, Product, ProductVariant
from apps.catalog.services import CategoryService, CategoryServiceError, ProductService
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.inventory.models import Stock, StockMovement, TenantTransfer, TenantTransferItem
from apps.tenants.models import Tenant


class TenantTransferError(Exception):
    pass


class TenantTransferService:
    @staticmethod
    def _active_member(user, tenant):
        from apps.accounts.models import Employee
        return Employee.objects.filter(user=user, tenant=tenant, is_active=True).first()

    @classmethod
    def _validate_shared_seller(cls, source, destination):
        """The seller profile the two shops share, or None between one owner's own shops.

        One owner's shops move goods between themselves without a seller profile: the
        stock stays with the same person. Only two different seller profiles (two legal
        sellers) refuse, since goods between them are a sale, not a transfer.
        """
        if source.owner_id != destination.owner_id:
            raise TenantTransferError("Transfer faqat bitta egasining do‘konlari o‘rtasida bo‘ladi.")
        profile = source.seller_profile
        if profile is None or destination.seller_profile_id != profile.id:
            if source.seller_profile_id and destination.seller_profile_id:
                raise TenantTransferError(
                    "Do‘konlar ikki xil sotuvchi profiliga bog‘langan: ular o‘rtasida tovar savdo orqali o‘tadi."
                )
            return None
        if profile.owner_id != source.owner_id:
            raise TenantTransferError("Sotuvchi profilining egasi do‘konlarning egasi bilan mos emas.")
        return profile

    @staticmethod
    def _matching_variant(source_variant, destination):
        """The same goods already in the receiving shop, or None: the same barcode, else the same
        product and variant name. Unit and currency must agree, or the stock would mean another thing."""
        alike = ProductVariant.objects.filter(
            tenant=destination, is_active=True, product__is_active=True,
            unit=source_variant.unit, product__category__currency=source_variant.currency,
        ).select_related("product", "product__category").order_by("pk")
        if source_variant.barcode:
            by_barcode = alike.filter(barcode=source_variant.barcode).first()
            if by_barcode is not None:
                return by_barcode
        return alike.filter(
            product__name__iexact=source_variant.product.name, name__iexact=source_variant.name,
        ).first()

    @staticmethod
    def _suggested_category(source_variant, destination):
        """A category of the sender's name and currency in the receiving shop, offered first."""
        category = source_variant.product.category
        if category is None:
            return None
        return Category.objects.filter(
            tenant=destination, is_active=True, name__iexact=category.name, currency=source_variant.currency,
        ).order_by("pk").first()

    @classmethod
    def _receiving_category(cls, source_variant, destination, *, category_id=None, new_category_name=""):
        """Where new goods go in the receiving shop: the category the receiver chose, or a new one
        they named while receiving. A client that chose nothing gets the sender's category name."""
        if str(new_category_name or "").strip():
            try:
                return CategoryService.for_receipt(
                    tenant=destination, name=new_category_name, currency=source_variant.currency,
                )
            except CategoryServiceError as exc:
                raise TenantTransferError(str(exc)) from exc
        if category_id:
            category = Category.objects.filter(pk=category_id, tenant=destination, is_active=True).first()
            if category is None:
                raise TenantTransferError("Qabul qiluvchi do‘kondagi tanlangan kategoriya topilmadi.")
        else:
            category = cls._suggested_category(source_variant, destination)
            if category is None:
                raise TenantTransferError(
                    f"{source_variant.product.name} / {source_variant.name} bu do‘konda yo‘q. "
                    "Uning uchun kategoriya tanlang yoki yangisini yarating."
                )
        if category.currency != source_variant.currency:
            raise TenantTransferError(
                f"«{category.name}» kategoriyasi {category.currency}da, tovar esa {source_variant.currency}da. "
                "Shu valyutadagi kategoriyani tanlang."
            )
        return category

    @classmethod
    def _target_variant(cls, source_variant, destination, *, target_variant_id=None, category_id=None,
                        new_category_name=""):
        """The receiving shop's card for the goods: the one the receiver pointed at, the same goods
        found by barcode or name, else a new card in the category the receiver chose or named."""
        if target_variant_id:
            variant = ProductVariant.objects.filter(
                pk=target_variant_id, tenant=destination, is_active=True,
            ).select_related("product").first()
            if variant is None:
                raise TenantTransferError("Manzil do‘kondagi tanlangan mahsulot varianti topilmadi.")
            if variant.unit != source_variant.unit or variant.currency != source_variant.currency:
                raise TenantTransferError("Manzil mahsuloti birligi va valyutasi manba mahsulotiga mos bo‘lishi kerak.")
            return variant
        same = cls._matching_variant(source_variant, destination)
        if same is not None:
            return same
        category = cls._receiving_category(
            source_variant, destination, category_id=category_id, new_category_name=new_category_name,
        )
        barcode = source_variant.barcode
        if barcode and ProductVariant.objects.filter(tenant=destination, barcode=barcode).exists():
            barcode = None
        product = Product.objects.create(
            tenant=destination,
            name=source_variant.product.name,
            category=category,
        )
        return ProductService.add_variant(
            product=product,
            name=source_variant.name,
            unit=source_variant.unit,
            barcode=barcode,
            # Both shops belong to one owner: the new card starts with the sender's prices.
            price_partner=source_variant.price_partner or Decimal("0"),
            price_min=source_variant.price_min or Decimal("0"),
            price_recommended=source_variant.price_recommended or Decimal("0"),
            price_reference="Do‘konlararo ko‘chirish",
        )

    @staticmethod
    def _apply(tenant, variant, quantity, direction, movement_type, actor, note, cost_price=None, batch_manifest=None):
        from apps.inventory.services.stock_service import StockService, StockServiceError
        try:
            return StockService.apply_movement(tenant=tenant, product_variant=variant, quantity=Decimal(quantity),
                direction=direction, type=movement_type, created_by=actor, note=note, cost_price=cost_price,
                batch_manifest=batch_manifest)
        except StockServiceError as exc:
            raise TenantTransferError(str(exc)) from exc

    @staticmethod
    def _audit(transfer, actor, action, changes, description):
        tenants = {transfer.source_tenant_id: transfer.source_tenant,
                   transfer.destination_tenant_id: transfer.destination_tenant}
        for tenant in tenants.values():
            AuditService.log(
                action=action,
                actor=actor,
                tenant=tenant,
                target_model="TenantTransfer",
                target_id=str(transfer.id),
                changes=changes,
                description=description,
            )

    @staticmethod
    def _notify_receivers(transfer):
        """The receiving shop learns that goods are on the way: its owner and the staff who may
        receive them get a notice that opens «Filialga o‘tkazish»."""
        from apps.accounts.models import Employee
        from apps.accounts.services.permission_service import PermissionService
        from apps.sales.models import Notification

        destination = transfer.destination_tenant
        lines = transfer.items.count()
        returning = transfer.kind == TenantTransfer.KIND_RETURN
        title = "Ortga qaytgan tovar keldi" if returning else "Filialdan tovar keldi"
        message = (
            f"{transfer.source_tenant.name} → {destination.name}: {lines} xil tovar (#{transfer.id}). "
            "Qabul qilsangiz, omboringizga qo‘shiladi."
        )
        members = Employee.objects.filter(tenant=destination, is_active=True).select_related("user")
        for member in members:
            if not PermissionService.has_permission(
                member.user, "inventory.transfer_stock", tenant=destination, employee=member,
            ):
                continue
            Notification.objects.create(
                tenant=destination, recipient=member.user, type=Notification.TYPE_TENANT_TRANSFER,
                title=title, message=message, link="/inventory/transfers",
            )

    @classmethod
    @transaction.atomic
    def dispatch(cls, *, source, destination_id, actor, request_key, items, note=""):
        """Send goods to another shop of the same owner. Only the goods travel: the stock leaves
        the sender now and reaches the other shop when it receives them, the owner's own
        shops included (2026-12-17). The receiver decides where new goods go in its catalog."""
        locked = {row.pk: row for row in Tenant.objects.select_for_update().filter(
            pk__in=[source.pk, destination_id], is_active=True,
        ).order_by('pk')}
        source = locked.get(source.pk)
        destination = locked.get(destination_id)
        if source is None:
            raise TenantTransferError("Manba do‘kon faol emas.")
        if destination is None or destination.id == source.id:
            raise TenantTransferError("Faol boshqa manzil do‘konni tanlang.")
        profile = cls._validate_shared_seller(source, destination)
        if cls._active_member(actor, source) is None:
            raise TenantTransferError("Jo‘natuvchi do‘konda faol xodimlik talab qilinadi.")

        # The fingerprint keeps the fields older clients send, so their retries still match.
        canonical = json.dumps({
            "source": source.id,
            "destination": destination.id,
            "items": sorted([
                {"variant": int(item["source_variant_id"]), "quantity": str(item["quantity"]),
                 "target_variant": item.get("destination_variant_id"), "category": item.get("destination_category_id")}
                for item in items
            ], key=lambda item: item["variant"]),
            "note": note.strip(),
        }, sort_keys=True)
        fingerprint = hashlib.sha256(canonical.encode()).hexdigest()
        existing = TenantTransfer.objects.select_for_update().filter(request_key=request_key).first()
        if existing:
            if existing.created_by_id != actor.id or existing.request_fingerprint != fingerprint:
                raise TenantTransferError("Idempotency kaliti boshqa so‘rovda ishlatilgan.")
            return existing
        if not items or len(items) > 100:
            raise TenantTransferError("Transferda 1 dan 100 tagacha mahsulot bo‘lishi kerak.")
        variant_ids = [int(item["source_variant_id"]) for item in items]
        if len(variant_ids) != len(set(variant_ids)):
            raise TenantTransferError("Bir mahsulot varianti bir transferda faqat bir marta kiritiladi.")
        variants = {
            item.id: item for item in ProductVariant.objects.filter(
                tenant=source, is_active=True, id__in=variant_ids,
            ).select_related("product", "product__category")
        }
        if len(variants) != len(variant_ids):
            raise TenantTransferError("Manba do‘konga tegishli bo‘lmagan yoki faol bo‘lmagan variant tanlandi.")
        normalized = []
        for item in items:
            quantity = Decimal(str(item["quantity"]))
            if quantity <= 0:
                raise TenantTransferError("Yuboriladigan miqdor noldan katta bo‘lishi kerak.")
            normalized.append((variants[int(item["source_variant_id"])], quantity))

        transfer, created = TenantTransfer.objects.get_or_create(
            request_key=request_key,
            defaults={
                "request_fingerprint": fingerprint,
                "source_tenant": source,
                "destination_tenant": destination,
                "seller_profile": profile,
                "created_by": actor,
                "status": TenantTransfer.STATUS_PENDING,
                "note": note.strip(),
            },
        )
        if not created:
            if transfer.created_by_id != actor.id or transfer.request_fingerprint != fingerprint:
                raise TenantTransferError("Idempotency kaliti boshqa so‘rovda ishlatilgan.")
            return transfer
        lines = [
            TenantTransferItem.objects.create(
                transfer=transfer,
                source_variant=source_variant,
                quantity_sent=quantity,
                unit=source_variant.unit, currency=source_variant.currency,
                quantity_received=Decimal("0"),
            )
            for source_variant, quantity in normalized
        ]

        cls._lock_stocks([(source, line.source_variant) for line in lines])
        for line in lines:
            line.cost_price = Stock.objects.get(tenant=source, product_variant=line.source_variant).last_cost_price
            line.save(update_fields=['cost_price'])

        from apps.inventory.services.batch_service import BatchService
        for line in sorted(lines, key=lambda item: (source.id, item.source_variant_id)):
            outgoing = cls._apply(
                source, line.source_variant, line.quantity_sent,
                StockMovement.DIRECTION_OUT, StockMovement.TYPE_TENANT_TRANSFER_OUT,
                actor, f"Ichki transfer #{transfer.id} → {destination.name}",
            )
            line.batch_manifest = BatchService.manifest(outgoing)
            line.save(update_fields=["batch_manifest"])
        cls._audit(
            transfer, actor, AuditAction.TENANT_TRANSFER_DISPATCH,
            {"source_tenant": source.id, "destination_tenant": destination.id,
             "status": transfer.status, "lines": len(lines)},
            f"Transfer #{transfer.id}: {source.name} → {destination.name}, {len(lines)} xil tovar jo‘natildi.",
        )
        cls._notify_receivers(transfer)
        return transfer

    @staticmethod
    def _lock_stocks(pairs):
        unique = {(tenant.id, variant.id): (tenant, variant) for tenant, variant in pairs}
        stock_ids = []
        for key in sorted(unique):
            tenant, variant = unique[key]
            stock, _ = Stock.objects.get_or_create(
                tenant=tenant, product_variant=variant, defaults={"quantity": Decimal("0")},
            )
            stock_ids.append(stock.id)
        list(
            Stock.objects.select_for_update().filter(pk__in=stock_ids)
            .order_by("tenant_id", "product_variant_id")
        )

    @staticmethod
    def _lock_tenants(transfer_id):
        transfer = TenantTransfer.objects.get(pk=transfer_id)
        list(Tenant.objects.select_for_update().filter(
            pk__in=[transfer.source_tenant_id, transfer.destination_tenant_id],
        ).order_by('pk'))

    @classmethod
    @transaction.atomic
    def receive(cls, *, transfer_id, destination, actor, items):
        from apps.inventory.services.batch_service import BatchService
        cls._lock_tenants(transfer_id)
        transfer = TenantTransfer.objects.select_for_update(of=("self", "source_tenant", "destination_tenant")).select_related(
            "source_tenant", "destination_tenant", "seller_profile"
        ).get(pk=transfer_id)
        if transfer.destination_tenant_id != destination.id:
            raise TenantTransferError("Bu transfer boshqa do‘konga yuborilgan.")
        if cls._active_member(actor, destination) is None:
            raise TenantTransferError("Qabul qiluvchi do‘konda faol xodimlik talab qilinadi.")
        if transfer.status != TenantTransfer.STATUS_PENDING:
            raise TenantTransferError("Faqat kutilayotgan transferni qabul qilish mumkin.")
        cls._validate_shared_seller(transfer.source_tenant, transfer.destination_tenant)
        line_map = {line.id: line for line in transfer.items.select_for_update().select_related("source_variant", "source_variant__product")}
        provided = {int(value["item_id"]): value for value in items}
        if not provided or set(provided) != set(line_map):
            raise TenantTransferError("Har bir transfer qatori uchun qabul miqdorini yuboring.")
        any_discrepancy = False
        accepted = []
        for line_id, line in line_map.items():
            if (line.unit and line.unit != line.source_variant.unit) or (line.currency and line.currency != line.source_variant.currency):
                raise TenantTransferError("Jo‘natilgan mahsulot birligi yoki valyutasi keyin o‘zgargan; avval katalogni moslang.")
            data = provided.get(line_id, {"received_quantity": "0", "discrepancy_reason": ""})
            quantity = Decimal(str(data["received_quantity"]))
            if quantity < 0 or quantity > line.quantity_sent:
                raise TenantTransferError(f"{line.source_variant} uchun qabul miqdori yuborilgan miqdor chegarasidan tashqarida.")
            reason = str(data.get("discrepancy_reason", "")).strip()
            if quantity != line.quantity_sent and not reason:
                raise TenantTransferError("Kamomad yoki ortiqcha farq bo‘yicha sabab kiritilishi shart.")
            target = None
            if quantity > 0:
                if transfer.kind == TenantTransfer.KIND_RETURN:
                    target = line.destination_variant
                    if target is None or target.tenant_id != destination.id:
                        raise TenantTransferError("Qaytish transferining manzil varianti noto‘g‘ri.")
                else:
                    target = cls._target_variant(
                        line.source_variant, destination,
                        target_variant_id=data.get("destination_variant_id") or line.destination_variant_id,
                        category_id=data.get("destination_category_id") or line.destination_category_id,
                        new_category_name=data.get("new_category_name", ""),
                    )
            any_discrepancy |= quantity != line.quantity_sent
            accepted.append((line, quantity, reason, target))
        for line, quantity, reason, target in sorted(accepted, key=lambda row: (destination.id, row[3].id if row[3] else 0)):
            if quantity:
                cls._apply(
                    destination, target, quantity,
                    StockMovement.DIRECTION_IN,
                    StockMovement.TYPE_TENANT_TRANSFER_RETURN_IN if transfer.kind == TenantTransfer.KIND_RETURN else StockMovement.TYPE_TENANT_TRANSFER_IN,
                    actor, f"Ichki transfer #{transfer.id} qabul qilindi",
                    cost_price=line.cost_price, batch_manifest=BatchService.slice_manifest(line.batch_manifest, quantity) or None,
                )
            line.destination_variant = target
            line.quantity_received = quantity
            line.discrepancy_reason = reason
            line.save(update_fields=["destination_variant", "quantity_received", "discrepancy_reason"])
            if transfer.kind == TenantTransfer.KIND_RETURN and line.original_item_id:
                original_line = TenantTransferItem.objects.select_for_update().get(pk=line.original_item_id)
                original_line.quantity_return_in_transit -= line.quantity_sent
                original_line.quantity_returned += quantity
                original_line.save(update_fields=["quantity_return_in_transit", "quantity_returned"])
        transfer.received_by = actor
        transfer.received_at = timezone.now()
        transfer.status = TenantTransfer.STATUS_DISCREPANCY if any_discrepancy else TenantTransfer.STATUS_DELIVERED
        transfer.save(update_fields=["received_by", "received_at", "status", "updated_at"])
        cls._audit(
            transfer, actor,
            AuditAction.TENANT_TRANSFER_DISCREPANCY if any_discrepancy else AuditAction.TENANT_TRANSFER_RECEIVE,
            {"status": transfer.status, "received_by": actor.id,
             "lines": [{"item_id": line.id, "quantity_received": str(qty), "reason": reason} for line, qty, reason, _ in accepted]},
            f"Transfer #{transfer.id} qabul qilindi"
            + (" (tafovut bilan)." if any_discrepancy else "."),
        )
        return transfer

    @classmethod
    def receive_plan(cls, *, transfer_id, destination):
        """What receiving a transfer will do, line by line, before anything changes: goods the
        shop already has are added to them; for the rest the receiver picks one of its own
        categories (the sender's category name comes first) or names a new one."""
        transfer = TenantTransfer.objects.select_related("source_tenant").get(
            pk=transfer_id, destination_tenant=destination,
        )
        rows = []
        lines = transfer.items.select_related(
            "source_variant__product__category", "destination_variant__product__category", "destination_category",
        ).order_by("id")
        for line in lines:
            variant = line.source_variant
            currency = line.currency or variant.currency
            if transfer.kind == TenantTransfer.KIND_RETURN or line.destination_variant_id:
                match = line.destination_variant
            else:
                match = cls._matching_variant(variant, destination)
            suggested = None
            if match is None:
                chosen = line.destination_category
                if chosen is not None and chosen.tenant_id == destination.id and chosen.is_active and chosen.currency == currency:
                    suggested = chosen
                else:
                    suggested = cls._suggested_category(variant, destination)
            rows.append({
                "item_id": line.id,
                "product_name": variant.product.name,
                "variant_name": variant.name,
                "barcode": variant.barcode or "",
                "unit": line.unit or variant.unit,
                "currency": currency,
                "quantity_sent": str(line.quantity_sent),
                "source_category_name": variant.product.category.name if variant.product.category_id else "",
                "match": None if match is None else {
                    "variant_id": match.id,
                    "product_name": match.product.name,
                    "variant_name": match.name,
                    "category_name": match.product.category.name if match.product.category_id else "",
                },
                "suggested_category_id": suggested.id if suggested else None,
            })
        categories = Category.objects.filter(tenant=destination, is_active=True).select_related("parent")
        return {
            "id": transfer.id,
            "kind": transfer.kind,
            "status": transfer.status,
            "source_tenant_name": transfer.source_tenant.name,
            "note": transfer.note,
            "items": rows,
            "categories": sorted((
                {"id": category.id, "name": category.name, "currency": category.currency,
                 "parent_name": category.parent.name if category.parent_id else ""}
                for category in categories
            ), key=lambda row: ((row["parent_name"] or row["name"]).lower(), bool(row["parent_name"]), row["name"].lower())),
        }

    @classmethod
    @transaction.atomic
    def start_return(cls, *, transfer_id, source, actor, request_key, items, note=""):
        cls._lock_tenants(transfer_id)
        original = TenantTransfer.objects.select_for_update(of=("self", "source_tenant", "destination_tenant")).select_related(
            "source_tenant", "destination_tenant", "seller_profile"
        ).get(pk=transfer_id)
        if original.destination_tenant_id != source.id or original.kind != TenantTransfer.KIND_INTERNAL:
            raise TenantTransferError("Qaytish transferi faqat asl qabul qiluvchi do‘kondan boshlanadi.")
        if original.status not in {
            TenantTransfer.STATUS_DELIVERED, TenantTransfer.STATUS_DISCREPANCY, TenantTransfer.STATUS_CLOSED,
            TenantTransfer.STATUS_DELIVERED_OWNER,
        }:
            raise TenantTransferError("Asl transfer qabul qilinishidan oldin qaytarish boshlanmaydi.")
        destination = original.source_tenant
        profile = cls._validate_shared_seller(source, destination)
        if cls._active_member(actor, source) is None:
            raise TenantTransferError("Qaytarayotgan do‘konda faol xodimlik talab qilinadi.")
        if not items:
            raise TenantTransferError("Qaytariladigan mahsulotlarni kiriting.")
        original_lines = {
            line.id: line for line in original.items.select_for_update(of=("self",)).select_related("destination_variant", "source_variant")
        }
        normalized = []
        for payload in items:
            line = original_lines.get(int(payload["original_item_id"]))
            if line is None or line.destination_variant_id is None:
                raise TenantTransferError("Qaytarish uchun asl qabul qilingan qator topilmadi.")
            quantity = Decimal(str(payload["quantity"]))
            available = line.quantity_received - line.quantity_returned - line.quantity_return_in_transit
            if quantity <= 0 or quantity > available:
                raise TenantTransferError(f"Qaytariladigan miqdor mavjud qoldiqdan oshdi (ko‘pi bilan {available}).")
            normalized.append((line, quantity))
        request_fingerprint = hashlib.sha256(json.dumps({
            "original": original.id, "source": source.id,
            "items": sorted([{"id": line.id, "quantity": str(quantity)} for line, quantity in normalized], key=lambda x: x["id"]),
            "note": note.strip(),
        }, sort_keys=True).encode()).hexdigest()
        existing = TenantTransfer.objects.filter(request_key=request_key).first()
        if existing:
            if existing.created_by_id != actor.id or existing.request_fingerprint != request_fingerprint:
                raise TenantTransferError("Idempotency kaliti boshqa so‘rovda ishlatilgan.")
            return existing
        transfer, created = TenantTransfer.objects.get_or_create(
            request_key=request_key,
            defaults={
                "request_fingerprint": request_fingerprint,
                "source_tenant": source,
                "destination_tenant": destination,
                "seller_profile": profile,
                "kind": TenantTransfer.KIND_RETURN,
                # Like any transfer, the goods reach the first shop when it receives them.
                "status": TenantTransfer.STATUS_PENDING,
                "created_by": actor,
                "return_of": original,
                "note": note.strip(),
            },
        )
        if not created:
            if transfer.created_by_id != actor.id or transfer.request_fingerprint != request_fingerprint:
                raise TenantTransferError("Idempotency kaliti boshqa so‘rovda ishlatilgan.")
            return transfer
        return_lines = []
        for original_line, quantity in normalized:
            return_line = TenantTransferItem.objects.create(
                transfer=transfer,
                source_variant=original_line.destination_variant,
                destination_variant=original_line.source_variant,
                quantity_sent=quantity,
                quantity_received=Decimal("0"),
                original_item=original_line, cost_price=original_line.cost_price,
                unit=original_line.unit, currency=original_line.currency,
            )
            original_line.quantity_return_in_transit += quantity
            original_line.save(update_fields=["quantity_return_in_transit", "quantity_returned"])
            return_lines.append(return_line)
        cls._lock_stocks([(source, line.source_variant) for line in return_lines])
        from apps.inventory.services.batch_service import BatchService
        for line in sorted(return_lines, key=lambda row: row.source_variant_id):
            outgoing = cls._apply(
                source, line.source_variant, line.quantity_sent,
                StockMovement.DIRECTION_OUT, StockMovement.TYPE_TENANT_TRANSFER_RETURN_OUT,
                actor, f"Qaytish transferi #{transfer.id} → {destination.name}",
            )
            line.batch_manifest = BatchService.manifest(outgoing)
            line.save(update_fields=["batch_manifest"])
        cls._audit(
            transfer, actor, AuditAction.TENANT_TRANSFER_RETURN,
            {"return_of": original.id, "status": transfer.status, "lines": len(return_lines)},
            f"Qaytish transferi #{transfer.id} boshlandi.",
        )
        cls._notify_receivers(transfer)
        return transfer

    @classmethod
    @transaction.atomic
    def close_discrepancy(cls, *, transfer_id, tenant, actor, reason):
        reason = str(reason or "").strip()
        if not reason:
            raise TenantTransferError("Tafovutni yopish sababi kiritilishi shart.")
        transfer = TenantTransfer.objects.select_for_update().get(pk=transfer_id)
        if transfer.status != TenantTransfer.STATUS_DISCREPANCY:
            raise TenantTransferError("Faqat tafovuti bor transfer yopiladi.")
        if tenant.id != transfer.source_tenant_id or actor.id != transfer.source_tenant.owner_id or cls._active_member(actor, transfer.source_tenant) is None:
            raise TenantTransferError("Tafovutni faqat manba do‘kon egasi yopishi mumkin.")
        transfer.status = TenantTransfer.STATUS_CLOSED
        transfer.discrepancy_closed_by = actor
        transfer.discrepancy_closed_at = timezone.now()
        transfer.discrepancy_resolution = reason
        transfer.save(update_fields=[
            "status", "discrepancy_closed_by", "discrepancy_closed_at", "discrepancy_resolution", "updated_at",
        ])
        cls._audit(
            transfer, actor, AuditAction.TENANT_TRANSFER_DISCREPANCY,
            {"status": transfer.status, "resolution": reason},
            f"Transfer #{transfer.id} tafovuti yopildi.",
        )
        return transfer
