"""Service layer for Category: creation, owner-driven editing, and
archiving. The 2-level depth cap lives here
(not on the model) -- see Architectures/ilbi-yol-xaritasi.md,
9-bosqich."""

from django.db import transaction
from django.db.models import F

from apps.catalog.models import Category
from apps.inventory.services.minimum_service import UNCHANGED, set_category_minimum


class CategoryServiceError(Exception):
    """Raised for invalid Category operations (e.g. depth violation)."""


class CategoryService:
    @classmethod
    @transaction.atomic
    def create(
        cls, *, tenant, name: str, parent: Category = None, currency: str = "UZS", min_quantity=None, actor=None
    ) -> Category:
        """Create a Category. Subcategories automatically inherit the parent's currency, and its
        minimum stock while they have none of their own."""
        from apps.tenants.models import Tenant
        Tenant.objects.select_for_update().get(pk=tenant.pk)
        if parent is not None:
            if parent.tenant_id != tenant.id:
                raise CategoryServiceError("parent must belong to the same tenant.")
            if parent.parent_id is not None:
                raise CategoryServiceError(
                    "Categories are limited to 2 levels -- the chosen parent is "
                    "already a subcategory."
                )
            currency = parent.currency
        elif currency not in ("UZS", "USD"):
            raise CategoryServiceError("currency must be 'UZS' or 'USD'.")

        category = Category.objects.create(tenant=tenant, name=name, parent=parent, currency=currency)
        if min_quantity is not None:
            set_category_minimum(category, min_quantity, actor=actor)
        return category

    @classmethod
    @transaction.atomic
    def for_receipt(cls, *, tenant, name: str, currency: str) -> Category:
        """The category a receiving shop names while it accepts goods from another shop (a
        branch transfer or a B2B delivery): its own one of that name and currency, else a new
        top-level one. A name the shop already uses in the other currency is refused, so two
        categories of one name never split one shelf between two currencies."""
        clean = " ".join(str(name or "").split())
        if not clean:
            raise CategoryServiceError("Yangi kategoriya nomini yozing.")
        if len(clean) > 150:
            raise CategoryServiceError("Kategoriya nomi 150 belgidan oshmasin.")
        same = Category.objects.filter(tenant=tenant, is_active=True, name__iexact=clean)
        found = same.filter(currency=currency).order_by(F("parent_id").asc(nulls_first=True), "pk").first()
        if found is not None:
            return found
        other = same.order_by("pk").first()
        if other is not None:
            raise CategoryServiceError(
                f"«{other.name}» kategoriyasi {other.currency} valyutasida bor, bu tovar esa {currency}da. "
                "Boshqa nom yozing yoki ro‘yxatdan tanlang."
            )
        return cls.create(tenant=tenant, name=clean, currency=currency)

    @classmethod
    @transaction.atomic
    def update(
        cls,
        category: Category,
        *,
        name: str = None,
        parent: Category = None,
        clear_parent: bool = False,
        currency: str = None,
        min_quantity=UNCHANGED,
        actor=None,
    ) -> Category:
        """Owner-driven edit of name, parent, currency and/or minimum stock (``None`` removes it)."""
        from apps.tenants.models import Tenant
        from apps.catalog.models import ProductVariant
        from django.db.models import Q
        Tenant.objects.select_for_update().get(pk=category.tenant_id)
        category = Category.objects.select_for_update().get(pk=category.pk)
        if parent is not None:
            parent = Category.objects.get(pk=parent.pk)
        next_currency = parent.currency if parent is not None else (currency or category.currency)
        if next_currency != category.currency:
            variants = ProductVariant.objects.filter(Q(product__category=category) | Q(product__category__parent=category))
            if variants.filter(Q(stock__quantity__gt=0) | Q(stock_movements__isnull=False) | Q(sale_items__isnull=False) | Q(transfer_source_lines__isnull=False)).exists():
                raise CategoryServiceError("Harakat tarixi yoki qoldig‘i bor kategoriya valyutasini o‘zgartirib bo‘lmaydi.")
        if name is not None and name.strip():
            category.name = name.strip()

        if clear_parent:
            category.parent = None
        elif parent is not None:
            if parent.pk == category.pk:
                raise CategoryServiceError("Kategoriya o‘ziga o‘zi ota kategoriya bo‘la olmaydi.")
            if parent.tenant_id != category.tenant_id:
                raise CategoryServiceError("parent must belong to the same tenant.")
            if parent.parent_id is not None:
                raise CategoryServiceError(
                    "Categories are limited to 2 levels -- the chosen parent is already a subcategory."
                )
            if category.subcategories.filter(is_active=True).exists():
                raise CategoryServiceError(
                    "Ichida subkategoriyalari bo‘lgan kategoriyani boshqa kategoriyaga bola qilib bo‘lmaydi (maksimal 2 bosqich)."
                )
            category.parent = parent
            category.currency = parent.currency

        if currency is not None and category.parent is None:
            if currency not in ("UZS", "USD"):
                raise CategoryServiceError("currency must be 'UZS' or 'USD'.")
            category.currency = currency
            category.subcategories.update(currency=currency)

        category.save()
        if min_quantity is not UNCHANGED:
            set_category_minimum(category, min_quantity, actor=actor)
        return category

    @classmethod
    @transaction.atomic
    def delete(cls, category: Category) -> bool:
        """
        Delete a Category safely.
        - If active subcategories exist: blocks deletion with informative error.
        - If active products exist: blocks deletion with informative error.
        - If no active items exist:
            - Attempts hard delete from database.
            - If historical protected items reference it, falls back to archive (is_active=False).
        """
        if category.subcategories.filter(is_active=True).exists():
            raise CategoryServiceError(
                "Bu kategoriyada faol subkategoriyalar mavjud. Avval ularni o‘chiring yoki boshqa kategoriyaga ko‘chiring."
            )

        if category.products.filter(is_active=True).exists():
            raise CategoryServiceError(
                "Ushbu kategoriyada faol mahsulotlar mavjud. Avval mahsulotlarni o‘chiring yoki boshqa kategoriyaga ko‘chiring."
            )

        from django.db.models import ProtectedError
        try:
            category.delete()
        except ProtectedError:
            category.is_active = False
            category.save(update_fields=["is_active"])
        return True

    @staticmethod
    @transaction.atomic
    def archive(category: Category) -> Category:
        category.is_active = False
        category.save(update_fields=["is_active"])
        return category
