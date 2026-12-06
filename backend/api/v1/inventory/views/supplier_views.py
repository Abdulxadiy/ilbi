from decimal import Decimal

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from api.pagination import StandardResultsSetPagination, unpaginated
from api.permissions import HasEmployeePermission
from api.v1.inventory.document_serializers import SupplierSerializer, SupplierWriteSerializer, money_map
from api.v1.inventory.idempotency import keyed_inventory_mutation
from api.v1.inventory.supplier_ledger_serializers import (
    SupplierCorrectionInputSerializer,
    SupplierLedgerEntrySerializer,
    SupplierPaymentInputSerializer,
)
from apps.accounts.services.permission_service import PermissionService
from apps.core.spreadsheets import MONEY_FORMAT, excel_response
from apps.inventory.models import Supplier, SupplierLedgerEntry
from apps.inventory.services import (
    SupplierLedgerError,
    SupplierLedgerService,
    SupplierService,
    SupplierServiceError,
)
from apps.inventory.services.supplier_ledger_service import balances, statement, summary

from ._base import InventoryAPIView
from .document_views import _parse_date

COST_PERMISSION = "catalog.view_cost_price"


def _error(exc):
    return Response(exc.errors, status=status.HTTP_400_BAD_REQUEST)


def _allowed(request, view, code):
    return PermissionService.has_permission(request.user, code, tenant=view.tenant, employee=view.employee)


def _require_money(request, view):
    # A balance is a sum of purchase prices, so it is as private as the prices.
    if not _allowed(request, view, COST_PERMISSION):
        raise PermissionDenied("Ta’minotchi bilan hisob-kitobni ko‘rish uchun tannarxni ko‘rish ruxsati kerak.")


def _cards(view, suppliers, known=None):
    """Cards for a list; balances come from one query, and only for a user who may see them."""
    context = {"request": view.request}
    if _allowed(view.request, view, COST_PERMISSION):
        context["supplier_balances"] = (
            known if known is not None else balances(view.tenant, [row.pk for row in suppliers])
        )
    return SupplierSerializer(suppliers, many=True, context=context).data


def render_ledger_entry(entry, request, tenant):
    """A new payment or correction, with the supplier's balance after it."""
    entry = SupplierLedgerEntry.objects.select_related("document", "created_by").get(pk=entry.pk, tenant=tenant)
    data = SupplierLedgerEntrySerializer(entry).data
    data["balances"] = money_map(balances(tenant, [entry.supplier_id]).get(entry.supplier_id, {}))
    return data


class SupplierDirectoryListCreateView(InventoryAPIView):
    """The shop's supplier cards. ``?active=all|true|false``, ``?search=``, ``?page=``."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_supplier", "POST": "inventory.manage_suppliers"}

    @extend_schema(responses={200: SupplierSerializer(many=True)})
    def get(self, request):
        suppliers = Supplier.objects.filter(tenant=self.tenant).select_related("created_by")
        active = request.query_params.get("active", "true")
        if active in ("true", "false"):
            suppliers = suppliers.filter(is_active=active == "true")
        search = (request.query_params.get("search") or "").strip()
        if search:
            suppliers = suppliers.filter(
                Q(name__icontains=search)
                | Q(legal_name__icontains=search)
                | Q(tax_id__icontains=search)
                | Q(phone_number__icontains=search)
            )
        known = None
        wanted = request.query_params.get("balance") or "all"
        if wanted not in ("all", "owed", "advance"):
            raise ValidationError({"balance": "Qiymat all, owed yoki advance bo‘lsin."})
        if wanted != "all":
            _require_money(request, self)
            known = balances(self.tenant)
            sign = 1 if wanted == "owed" else -1
            suppliers = suppliers.filter(
                pk__in=[pk for pk, amounts in known.items() if any(sign * value > 0 for value in amounts.values())]
            )
        suppliers = suppliers.order_by("name", "pk")
        if request.query_params.get("page"):
            paginator = StandardResultsSetPagination()
            page = paginator.paginate_queryset(suppliers, request)
            return paginator.get_paginated_response(_cards(self, page, known))
        return Response(_cards(self, unpaginated(suppliers), known))

    @extend_schema(request=SupplierWriteSerializer, responses={201: SupplierSerializer})
    def post(self, request):
        serializer = SupplierWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            supplier = SupplierService.create(tenant=self.tenant, actor=request.user, data=serializer.validated_data)
        except SupplierServiceError as exc:
            return _error(exc)
        return Response(SupplierSerializer(supplier, context={"request": request}).data, status=status.HTTP_201_CREATED)


class SupplierDirectoryDetailView(InventoryAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_supplier", "PATCH": "inventory.manage_suppliers"}

    def get_supplier(self, supplier_id):
        return get_object_or_404(Supplier.objects.select_related("created_by"), pk=supplier_id, tenant=self.tenant)

    @extend_schema(responses={200: SupplierSerializer})
    def get(self, request, supplier_id):
        return Response(SupplierSerializer(self.get_supplier(supplier_id), context={"request": request}).data)

    @extend_schema(request=SupplierWriteSerializer, responses={200: SupplierSerializer})
    def patch(self, request, supplier_id):
        supplier = self.get_supplier(supplier_id)
        serializer = SupplierWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            supplier = SupplierService.update(supplier, actor=request.user, data=serializer.validated_data)
        except SupplierServiceError as exc:
            return _error(exc)
        return Response(SupplierSerializer(supplier, context={"request": request}).data)


class SupplierActiveSerializer(serializers.Serializer):
    is_active = serializers.BooleanField()


class SupplierDirectoryActiveView(InventoryAPIView):
    """Archive (``is_active: false``) or restore a card. Documents keep their link."""

    permission_classes = [HasEmployeePermission]
    required_permission = "inventory.manage_suppliers"

    @extend_schema(request=SupplierActiveSerializer, responses={200: SupplierSerializer})
    def post(self, request, supplier_id):
        supplier = get_object_or_404(Supplier, pk=supplier_id, tenant=self.tenant)
        serializer = SupplierActiveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        supplier = SupplierService.set_active(
            supplier, actor=request.user, active=serializer.validated_data["is_active"]
        )
        return Response(SupplierSerializer(supplier, context={"request": request}).data)


class SupplierHistoryView(InventoryAPIView):
    """GET names typed into earlier intakes that have no card; POST creates cards for all of them."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_supplier", "POST": "inventory.manage_suppliers"}

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return Response({"names": SupplierService.history_names(self.tenant)})

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        created = SupplierService.import_history(tenant=self.tenant, actor=request.user)
        return Response({"created": len(created), "suppliers": _cards(self, created)})


class SupplierBalanceSummaryView(InventoryAPIView):
    """What the shop owes all suppliers, advances they hold, and overdue intakes."""

    permission_classes = [HasEmployeePermission]
    required_permission = "inventory.view_supplier"

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        _require_money(request, self)
        result = summary(self.tenant)
        return Response(
            {
                "owed": money_map(result["owed"]),
                "advance": money_map(result["advance"]),
                "suppliers_owed": result["suppliers_owed"],
                "overdue": money_map(result["overdue"]),
                "overdue_documents": result["overdue_documents"],
            }
        )


class _LedgerView(InventoryAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = "inventory.view_supplier"

    def statement(self, request, supplier_id):
        _require_money(request, self)
        supplier = get_object_or_404(Supplier, pk=supplier_id, tenant=self.tenant)
        date_from = _parse_date(request.query_params.get("date_from"), "date_from")
        date_to = _parse_date(request.query_params.get("date_to"), "date_to")
        try:
            result = statement(supplier, date_from, date_to)
        except SupplierLedgerError as exc:
            raise ValidationError(exc.errors) from None
        return supplier, date_from, date_to, result


class SupplierLedgerView(_LedgerView):
    """Reconciliation statement ("akt-sverka"): ``?date_from=&date_to=`` (YYYY-MM-DD, Tashkent days)."""

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request, supplier_id):
        supplier, date_from, date_to, result = self.statement(request, supplier_id)
        rows = []
        for entry, running in result["rows"]:
            entry.balance_after = running
            rows.append(entry)
        return Response(
            {
                "supplier": SupplierSerializer(supplier, context={"request": request}).data,
                "date_from": date_from,
                "date_to": date_to,
                "opening": money_map(result["opening"]),
                "increase": money_map(result["increase"]),
                "decrease": money_map(result["decrease"]),
                "closing": money_map(result["closing"]),
                "rows": SupplierLedgerEntrySerializer(rows, many=True).data,
            }
        )


class SupplierLedgerExportView(_LedgerView):
    @extend_schema(
        responses={(200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"): OpenApiTypes.BINARY}
    )
    def get(self, request, supplier_id):
        supplier, date_from, date_to, result = self.statement(request, supplier_id)
        headers = ["Sana", "Amal", "Hujjat", "Valyuta", "Qarz oshdi", "Qarz kamaydi", "Qoldiq", "Usul", "Izoh", "Yozdi"]
        currencies = sorted(set(result["opening"]) | set(result["closing"]))

        def rows():
            if date_from:
                for currency in currencies:
                    yield [date_from, "Davr boshidagi qoldiq", "", currency, None, None,
                           result["opening"].get(currency, Decimal("0")), "", "", ""]
            for entry, running in result["rows"]:
                yield [
                    entry.occurred_at,
                    entry.get_kind_display(),
                    entry.document.display_number if entry.document_id else "",
                    entry.currency,
                    entry.amount if entry.amount > 0 else None,
                    -entry.amount if entry.amount < 0 else None,
                    running,
                    entry.get_method_display() if entry.method else "",
                    entry.note,
                    (entry.created_by.get_full_name() or entry.created_by.username) if entry.created_by_id else "",
                ]
            for currency in currencies:
                yield [date_to or timezone.localdate(), "Davr oxiridagi qoldiq", "", currency, None,
                       None, result["closing"].get(currency, Decimal("0")), "", "", ""]

        period = " – ".join(
            [f"{date_from:%d.%m.%Y}" if date_from else "boshidan", f"{date_to:%d.%m.%Y}" if date_to else "bugungacha"]
        )
        details = [("Ta’minotchi", supplier.name)]
        if supplier.tax_id:
            details.append(("STIR / JSHSHIR", supplier.tax_id))
        if supplier.legal_name:
            details.append(("Yuridik nomi", supplier.legal_name))
        details.append(("Davr", period))
        for currency in currencies:
            details.append((f"Davr boshida · {currency}", result["opening"].get(currency, Decimal("0"))))
            details.append((f"Davr oxirida · {currency}", result["closing"].get(currency, Decimal("0"))))
        stamp = (date_to or timezone.localdate()).isoformat()
        return excel_response(
            headers,
            rows(),
            f"ilbi-akt-sverka-{supplier.pk}-{stamp}.xlsx",
            "Akt-sverka",
            formats={"Qarz oshdi": MONEY_FORMAT, "Qarz kamaydi": MONEY_FORMAT, "Qoldiq": MONEY_FORMAT},
            widths={"Sana": 18, "Amal": 26, "Izoh": 36, "Yozdi": 22},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": f"Akt-sverka: {supplier.name}",
                "scope": f"Akt-sverka: {supplier.name}",
                "details": details,
                "heading_details": [("Davr", period)],
                "groups": [
                    {
                        "title": "Davr aylanmasi · valyutalar bo‘yicha",
                        "key": headers.index("Valyuta"),
                        "columns": {4: "Qarz oshdi", 5: "Qarz kamaydi"},
                        "footer_label": "Davr aylanmasi",
                    }
                ],
                "footer": [0],
                "notes": [
                    ("Qoldiq", "Musbat: do‘kon ta’minotchiga qarzdor. Manfiy: ta’minotchida do‘konning avansi bor."),
                    ("Qarz oshdi", "Kirim hujjati, ta’minotchi qaytargan pul yoki tuzatish."),
                    ("Qarz kamaydi", "To‘lov, ta’minotchiga qaytarilgan tovar yoki tuzatish."),
                ],
            },
        )


class SupplierPaymentView(InventoryAPIView):
    """Pay a supplier (``direction: payment``) or record money they gave back (``refund``).

    Cash goes through the open cash shift, so it also needs the cashbox permission.
    """

    permission_classes = [HasEmployeePermission]
    required_permission = "inventory.pay_supplier"

    @extend_schema(request=SupplierPaymentInputSerializer, responses={201: SupplierLedgerEntrySerializer})
    @keyed_inventory_mutation("supplier_entry", "supplier.payment")
    def post(self, request, supplier_id):
        if not _allowed(request, self, "inventory.view_supplier"):
            raise PermissionDenied("Ta’minotchilarni ko‘rish ruxsati kerak.")
        _require_money(request, self)
        supplier = get_object_or_404(Supplier, pk=supplier_id, tenant=self.tenant)
        serializer = SupplierPaymentInputSerializer(data=request.data, context={"tenant": self.tenant})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if data["method"] == SupplierLedgerEntry.METHOD_CASH:
            code = "cashbox.record_expense" if data["direction"] == "payment" else "cashbox.record_income"
            if not _allowed(request, self, code):
                raise PermissionDenied(
                    "Naqd pul kassa orqali o‘tadi: buning uchun kassaga xarajat (qaytgan pul uchun kirim) "
                    "yozish ruxsati kerak."
                )
        try:
            entry = SupplierLedgerService.pay(
                supplier,
                actor=request.user,
                amount=data["amount"],
                currency=data["currency"],
                method=data["method"],
                direction=data["direction"],
                document=data.get("document"),
                note=data.get("note", ""),
            )
        except SupplierLedgerError as exc:
            return _error(exc)
        return Response(render_ledger_entry(entry, request, self.tenant), status=status.HTTP_201_CREATED)


class SupplierCorrectionView(InventoryAPIView):
    """An opening balance or a correction with a reason. Only the shop owner."""

    permission_classes = [HasEmployeePermission]
    required_permission = "inventory.manage_suppliers"

    @extend_schema(request=SupplierCorrectionInputSerializer, responses={201: SupplierLedgerEntrySerializer})
    @keyed_inventory_mutation("supplier_entry", "supplier.correction")
    def post(self, request, supplier_id):
        owner = self.employee is not None and self.employee.is_owner and self.tenant.owner_id == request.user.pk
        if not owner:
            raise PermissionDenied("Ta’minotchi balansini faqat do‘kon egasi tuzatadi.")
        supplier = get_object_or_404(Supplier, pk=supplier_id, tenant=self.tenant)
        serializer = SupplierCorrectionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            entry = SupplierLedgerService.correct(
                supplier,
                actor=request.user,
                amount=data["amount"],
                currency=data["currency"],
                kind=data["kind"],
                note=data["note"],
                occurred_on=data.get("occurred_on"),
            )
        except SupplierLedgerError as exc:
            return _error(exc)
        return Response(render_ledger_entry(entry, request, self.tenant), status=status.HTTP_201_CREATED)
