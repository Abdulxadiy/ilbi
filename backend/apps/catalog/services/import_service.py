from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from apps.accounts.services.permission_service import PermissionService
from apps.catalog.models import Category, Product, ProductVariant
from apps.catalog.models.import_model import CatalogImportJob
from apps.catalog.services import CategoryService, ProductService
from apps.core.spreadsheets import read_import_file
from apps.inventory.services import StockService, fractional_pieces
from apps.tenants.models import Tenant

# The owner's four prices (v2.2.0): asl_narx (what the shop paid, for the opening intake),
# ulgurji_2 (kept only with catalog.view_wholesale2), ulgurji_1 and sotuv_narxi.
HEADERS = {
    "mahsulot": "name",
    "kategoriya": "category",
    "variant": "variant_name",
    "birlik": "unit",
    "shtrix_kod": "barcode",
    "asl_narx": "cost_price",
    "ulgurji_2": "price_min",
    "ulgurji_1": "price_partner",
    "sotuv_narxi": "price_recommended",
    "valyuta": "currency",
    "miqdor": "quantity",
    "partiya": "batch_code",
    "yaroqlilik_sanasi": "expires_on",
}
TEMPLATE_HEADERS = list(HEADERS)
# Files made from the template before v2.2.0.
HEADERS.update({"hamkor_narxi": "price_partner", "tannarx": "cost_price"})
RETIRED_HEADERS = {"minimal_narx"}
# Rows saved per transaction by CatalogImportService.commit.
COMMIT_CHUNK_ROWS = 100


class ImportRowSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    category = serializers.CharField(max_length=150)
    variant_name = serializers.CharField(max_length=150, default="Standart")
    unit = serializers.ChoiceField(choices=ProductVariant.UNIT_CHOICES, default="dona")
    barcode = serializers.CharField(max_length=64, allow_blank=True, default="")
    price_partner = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0, default=0)
    price_min = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0, default=0)
    price_recommended = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0)
    currency = serializers.ChoiceField(choices=["UZS", "USD"], default="UZS")
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=0, default=0)
    cost_price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0, default=0)
    batch_code = serializers.CharField(max_length=80, allow_blank=True, default="")
    expires_on = serializers.DateField(required=False, allow_null=True)


class CatalogImportService:
    @staticmethod
    def check_rows(rows, tenant, user):
        checked = []
        seen_identity, seen_barcodes, seen_products = set(), set(), set()
        allowed = {
            code: PermissionService.has_permission(user, code, tenant=tenant)
            for code in ("catalog.add_category", "catalog.change_product", "inventory.add_stock_intake")
        }
        # Indexed once, so each row costs a lookup instead of a pass over the whole catalog.
        categories, products, variant_names = {}, {}, {}
        for category in Category.objects.filter(tenant=tenant):
            categories.setdefault((category.name.casefold(), category.currency), []).append(category)
        for product in Product.objects.filter(tenant=tenant).only("id", "category_id", "name", "is_active"):
            products.setdefault((product.category_id, product.name.casefold()), []).append(product)
        for product_id, variant_name in ProductVariant.objects.filter(product__tenant=tenant).values_list(
            "product_id", "name"
        ):
            variant_names.setdefault(product_id, set()).add(variant_name.casefold())
        barcodes = set(
            ProductVariant.objects.filter(tenant=tenant)
            .exclude(barcode__isnull=True)
            .exclude(barcode="")
            .values_list("barcode", flat=True)
        )
        for row in rows:
            serializer = ImportRowSerializer(data=row["data"])
            errors = {}
            if not serializer.is_valid():
                errors = {field: " ".join(map(str, messages)) for field, messages in serializer.errors.items()}
                checked.append({**row, "errors": errors})
                continue
            data = serializer.validated_data
            identity = (
                data["category"].casefold(),
                data["currency"],
                data["name"].casefold(),
                data["variant_name"].casefold(),
            )
            if identity in seen_identity:
                errors["name"] = "Bu mahsulot va variant faylda takrorlangan."
            seen_identity.add(identity)
            if data["barcode"]:
                if data["barcode"] in seen_barcodes or data["barcode"] in barcodes:
                    errors["barcode"] = "Shtrix-kod faylda yoki katalogda allaqachon mavjud."
                seen_barcodes.add(data["barcode"])
            matches = categories.get((identity[0], data["currency"]), [])
            if len(matches) > 1:
                errors["category"] = "Bir xil nomli kategoriyalar bor; avval ularning nomlarini farqlang."
            elif matches and not matches[0].is_active:
                errors["category"] = "Kategoriya arxivlangan; avval faol kategoriya tanlang."
            elif not matches and not allowed["catalog.add_category"]:
                errors["category"] = "Yangi kategoriya yaratishga ruxsat yo‘q."
            if identity[:3] in seen_products and not allowed["catalog.change_product"]:
                errors["variant_name"] = "Qo‘shimcha variant uchun tahrirlash ruxsati kerak."
            seen_products.add(identity[:3])
            existing = products.get((matches[0].pk, identity[2]), []) if matches else []
            if len(existing) > 1:
                errors["name"] = "Bir xil nomli mahsulotlar bor; avval ularni farqlang."
            elif existing:
                if not existing[0].is_active or identity[3] in variant_names.get(existing[0].pk, ()):
                    errors["name"] = "Bu mahsulot varianti allaqachon mavjud. Import mavjud tovarlarni o‘zgartirmaydi."
                elif not allowed["catalog.change_product"]:
                    errors["name"] = "Mavjud mahsulotga variant qo‘shishga ruxsat yo‘q."
            if data["quantity"] > 0 and not allowed["inventory.add_stock_intake"]:
                errors["quantity"] = "Boshlang‘ich qoldiq uchun ombor kirimi ruxsati kerak."
            elif fractional_pieces(data["unit"], data["quantity"]):
                errors["quantity"] = "“Dona” tovar miqdori butun son bo‘lishi kerak."
            if data["quantity"] > 0 and "cost_price" not in row["data"]:
                errors["cost_price"] = "Qoldiq kiritilsa asl narxni kiriting (0 ham mumkin)."
            checked.append({**row, "errors": errors})
        return checked

    @classmethod
    def preview(cls, *, upload, tenant, user):
        from apps.catalog import wholesale

        rows = read_import_file(upload)
        headers = [HEADERS.get(str(h).strip().lower().replace(" ", "_"), str(h).strip().lower()) for h in rows[0]]
        sees_wholesale2 = wholesale.user_may(user, tenant)
        if RETIRED_HEADERS.intersection(headers):
            # Only those who may see Ulgurji 2 hear that it exists.
            raise ValidationError(
                "“minimal_narx” ustuni endi yo‘q: narxlar asl_narx, ulgurji_2, ulgurji_1 va sotuv_narxi. "
                "Yangi shablonni yuklab oling."
                if sees_wholesale2
                else "“minimal_narx” ustuni endi yo‘q: faylni yangi shablon bo‘yicha qayta tayyorlang."
            )
        allowed = set(ImportRowSerializer().fields)
        if len(set(headers)) != len(headers) or any(header not in allowed for header in headers):
            raise ValidationError("Ustun nomlari shablonga mos bo‘lishi va takrorlanmasligi kerak.")
        if not {"name", "category", "price_recommended"}.issubset(headers):
            raise ValidationError("mahsulot, kategoriya va sotuv_narxi ustunlari majburiy.")
        parsed = []
        for number, values in enumerate(rows[1:], start=2):
            if not any(str(value).strip() for value in values):
                continue
            if len(values) > len(headers):
                raise ValidationError(f"{number}-qatorda ustunlar soni sarlavhadan ko‘p.")
            data = {
                header: str(value).strip() for header, value in zip(headers, values, strict=False) if str(value).strip()
            }
            for field in ("price_partner", "price_min", "price_recommended", "quantity", "cost_price"):
                if field in data:
                    data[field] = data[field].replace(" ", "").replace("\u00a0", "").replace(",", ".")
            parsed.append({"row_number": number, "data": data})
        if not parsed:
            raise ValidationError("Faylda mahsulot qatorlari yo‘q.")
        if not sees_wholesale2:
            # Ulgurji 2 comes only from those who may see it.
            for row in parsed:
                row["data"].pop("price_min", None)
        checked = cls.check_rows(parsed, tenant, user)
        return CatalogImportJob.objects.create(
            tenant=tenant, created_by=user, rows=checked, expires_at=timezone.now() + timedelta(hours=1)
        )

    @classmethod
    def commit(cls, *, job_id, tenant, user, request=None):
        """Save a checked preview, COMMIT_CHUNK_ROWS rows per transaction.

        The shop lock, which every sale, intake and debt payment of the shop waits for,
        is held for one chunk at a time instead of the whole file. The file is checked as a
        whole before the first chunk, so a file with an error saves nothing; every later
        chunk checks its rows again, since the catalog may change between chunks. The job
        records how far it got: committing it again, after a timeout or an error,
        continues from there and never saves a row twice.
        """
        saved, first = [], True
        while True:
            try:
                result, variant_ids = cls._commit_chunk(
                    job_id=job_id, tenant=tenant, user=user, request=request, first=first
                )
            except Exception:
                if saved:
                    # The chunks before the failed one stay saved, so they get their own entry.
                    cls._log(
                        job_id=job_id,
                        tenant=tenant,
                        user=user,
                        request=request,
                        changes={"saved_count": len(saved), "variant_ids": saved, "completed": False},
                        description="Katalog importi to‘liq tugamadi: qatorlarning bir qismi saqlandi",
                    )
                raise
            saved, first = saved + variant_ids, False
            if result is not None:
                return result

    @staticmethod
    def saved_rows(job):
        """How many rows of an unfinished import are already saved."""
        return 0 if job.completed_at else job.result.get("progress", {}).get("next", 0)

    @classmethod
    @transaction.atomic
    def _commit_chunk(cls, *, job_id, tenant, user, request, first):
        Tenant.objects.select_for_update().get(pk=tenant.pk)
        job = CatalogImportJob.objects.select_for_update().get(pk=job_id, tenant=tenant, created_by=user)
        if job.completed_at:
            return job.result, []
        progress = job.result.get("progress", {"next": 0, "variant_ids": []})
        start = progress["next"]
        # Only when a commit starts: a file that was in time must not expire halfway through.
        if first and job.expires_at <= timezone.now():
            if start:
                raise ValidationError(
                    f"Ko‘rib chiqish muddati tugadi. Dastlabki {start} ta qator saqlangan; "
                    "qolganlarini yangi faylda yuklang."
                )
            raise ValidationError("Ko‘rib chiqish muddati tugadi. Faylni qayta yuklang.")
        if start == 0:
            checked = cls.check_rows(job.rows, tenant, user)
            if any(row["errors"] for row in checked):
                raise ValidationError(
                    {"detail": "Xatoli qatorlar bor. Faylni tuzatib qayta tekshiring.", "rows": checked}
                )
            chunk = checked[:COMMIT_CHUNK_ROWS]
        else:
            chunk = cls.check_rows(job.rows[start : start + COMMIT_CHUNK_ROWS], tenant, user)
            if any(row["errors"] for row in chunk):
                raise ValidationError(
                    {
                        "detail": f"Dastlabki {start} ta qator saqlangan, qolganlarida xato bor. "
                        "Faqat saqlanmagan qatorlarni tuzatib, yangi faylda yuklang.",
                        "rows": cls.check_rows(job.rows[start:], tenant, user),
                    }
                )
        created_ids = [cls._save_row(row, tenant=tenant, user=user, job=job) for row in chunk]
        variant_ids = progress["variant_ids"] + created_ids
        if start + len(chunk) < len(job.rows):
            job.result = {"progress": {"next": start + len(chunk), "variant_ids": variant_ids}}
            job.save(update_fields=["result", "updated_at"])
            return None, created_ids
        job.completed_at = timezone.now()
        job.result = {"created_count": len(variant_ids), "variant_ids": variant_ids}
        job.save(update_fields=["completed_at", "result", "updated_at"])
        cls._log(
            job_id=job.pk,
            tenant=tenant,
            user=user,
            request=request,
            changes=job.result,
            description="Katalog fayldan import qilindi",
        )
        return job.result, created_ids

    @staticmethod
    def _save_row(row, *, tenant, user, job):
        serializer = ImportRowSerializer(data=row["data"])
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        category = Category.objects.filter(
            tenant=tenant, name__iexact=data.pop("category"), currency=data.pop("currency")
        ).first()
        if category is None:
            category = CategoryService.create(
                tenant=tenant, name=row["data"]["category"], currency=row["data"].get("currency", "UZS")
            )
        name = data.pop("name")
        quantity = data.pop("quantity")
        cost_price = data.pop("cost_price")
        batch_code = data.pop("batch_code")
        expires_on = data.pop("expires_on", None)
        variant_name = data.pop("variant_name")
        history = {"actor": user, "price_source": "import", "price_reference": f"Import #{job.pk}"}
        product = Product.objects.filter(tenant=tenant, category=category, name__iexact=name).first()
        if product is None:
            product = ProductService.create(
                tenant=tenant, name=name, category=category, variant_name=variant_name, **data, **history
            )
            variant = product.variants.get()
        else:
            variant = ProductService.add_variant(product=product, name=variant_name, **data, **history)
        if quantity > 0:
            StockService.intake(
                tenant=tenant,
                product_variant=variant,
                quantity=quantity,
                cost_price=cost_price,
                created_by=user,
                note=f"Fayldan import #{job.pk}",
                batch_code=batch_code,
                expires_on=expires_on,
            )
        return variant.pk

    @staticmethod
    def _log(*, job_id, tenant, user, request, changes, description):
        from apps.core.services.audit_service import AuditService

        AuditService.log(
            action="catalog_import",
            actor=user,
            tenant=tenant,
            target_model="CatalogImportJob",
            target_id=str(job_id),
            changes=changes,
            description=description,
            request=request,
        )
