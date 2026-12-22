from decimal import Decimal

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.accounts.services import deputy_service
from api.pagination import StandardResultsSetPagination, unpaginated
from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.v1.exports import period_text
from api.v1.inventory.document_serializers import SupplierSerializer, SupplierWriteSerializer, money_map
from api.v1.inventory.idempotency import keyed_inventory_mutation
from api.v1.inventory.supplier_ledger_serializers import (
    SupplierCorrectionInputSerializer,
    SupplierLedgerEntrySerializer,
    SupplierPaymentInputSerializer,
)
from apps.accounts.services.deputy_service import acting_name
from apps.accounts.services.permission_service import PermissionService
from apps.core.spreadsheets import INTEGER_FORMAT, MAX_EXPORT_ROWS, MONEY_FORMAT, XLSX_MIME, excel_response
from apps.inventory.models import Supplier, SupplierLedgerEntry
from apps.inventory.services import (
    SupplierLedgerError,
    SupplierLedgerService,
    SupplierService,
    SupplierServiceError,
)
from apps.inventory.services.supplier_ledger_service import (
    balances,
    overdue_by_supplier,
    statement,
    summary,
    turnover,
)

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
        raise PermissionDenied("Ta’minotchi bilan hisob-kitobni ko‘rish uchun asl narxni ko‘rish ruxsati kerak.")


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


ACTIVE_FILTERS = {"true": "Faol", "false": "Arxivlangan", "all": "Hammasi"}
BALANCE_FILTERS = {"owed": "Qarzimiz bor", "advance": "Haqqimiz bor", "overdue": "Muddati o‘tgan qarz bor"}


def filtered_suppliers(view, params):
    """The supplier cards as filtered on the page (and in its Excel file), by name; also the
    balances the balance filter had to read (None when it did not)."""
    suppliers = Supplier.objects.filter(tenant=view.tenant).select_related("created_by")
    active = params.get("active", "true")
    if active in ("true", "false"):
        suppliers = suppliers.filter(is_active=active == "true")
    search = (params.get("search") or "").strip()
    if search:
        suppliers = suppliers.filter(
            Q(name__icontains=search)
            | Q(legal_name__icontains=search)
            | Q(tax_id__icontains=search)
            | Q(phone_number__icontains=search)
        )
    known = None
    wanted = params.get("balance") or "all"
    if wanted not in ("all", *BALANCE_FILTERS):
        raise ValidationError({"balance": "Qiymat all, owed, advance yoki overdue bo‘lsin."})
    if wanted != "all":
        _require_money(view.request, view)
        known = balances(view.tenant)
        if wanted == "overdue":
            late = overdue_by_supplier(view.tenant, known)
            return suppliers.filter(pk__in={pk for pk, _currency in late}).order_by("name", "pk"), known
        sign = 1 if wanted == "owed" else -1
        suppliers = suppliers.filter(
            pk__in=[pk for pk, amounts in known.items() if any(sign * value > 0 for value in amounts.values())]
        )
    return suppliers.order_by("name", "pk"), known


class SupplierDirectoryListCreateView(InventoryAPIView):
    """The shop's supplier cards. ``?active=all|true|false``, ``?search=``, ``?page=``."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_supplier", "POST": "inventory.manage_suppliers"}

    @extend_schema(responses={200: SupplierSerializer(many=True)})
    def get(self, request):
        suppliers, known = filtered_suppliers(self, request.query_params)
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


class SupplierBalancesExportQuerySerializer(serializers.Serializer):
    search = serializers.CharField(required=False, allow_blank=True, help_text="Name, legal name, tax id or phone.")
    active = serializers.ChoiceField(choices=list(ACTIVE_FILTERS), required=False)
    balance = serializers.ChoiceField(choices=["all", *BALANCE_FILTERS], required=False,
                                      help_text="Suppliers by today's balance: owed (we owe), advance (they owe us) "
                                                "or overdue (an unpaid intake is past its due date).")
    date_from = serializers.DateField(required=False, help_text="First Tashkent day of the turnover (YYYY-MM-DD).")
    date_to = serializers.DateField(required=False, help_text="Last Tashkent day of the turnover (YYYY-MM-DD).")

    def validate(self, attrs):
        if attrs.get("date_from") and attrs.get("date_to") and attrs["date_from"] > attrs["date_to"]:
            raise ValidationError({"date_to": "Tugash sanasi boshlanish sanasidan oldin bo‘lmasin."})
        return attrs


def balance_state(amount):
    if amount > 0:
        return "Qarzimiz bor"
    return "Haqqimiz bor" if amount < 0 else "Hisob toza"


class SupplierBalancesExportView(InventoryAPIView):
    """Ta’minotchilar bilan hisob-kitob Excelda: the page's filters, and for any days the balance at
    the start, what raised and lowered it, the balance at the end; overdue intakes as of today."""

    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = "inventory.view_supplier"
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=[SupplierBalancesExportQuerySerializer],
                   responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        query = SupplierBalancesExportQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        _require_money(request, self)
        date_from, date_to = query.validated_data.get("date_from"), query.validated_data.get("date_to")
        suppliers, _known = filtered_suppliers(self, request.query_params)
        if suppliers.count() > MAX_EXPORT_ROWS // 2:
            raise ValidationError("Eksport hajmi oshdi. Qidiruv yoki filtrlarni toraytiring.")
        suppliers = list(suppliers)
        ids = [supplier.pk for supplier in suppliers]
        moved = turnover(self.tenant, ids, date_from, date_to)
        late = overdue_by_supplier(self.tenant, ids)
        empty = {"opening": Decimal("0"), "increase": Decimal("0"), "decrease": Decimal("0"),
                 "closing": Decimal("0"), "last_payment": None}
        rows, states = [], {}
        for supplier in suppliers:
            # Every card of the filter is listed; a card with no money rows yet shows one UZS row of zeros.
            currencies = sorted({currency for (pk, currency) in [*moved, *late] if pk == supplier.pk},
                                key=lambda code: (code != "UZS", code)) or ["UZS"]
            for currency in currencies:
                money = moved.get((supplier.pk, currency), empty)
                state = balance_state(money["closing"])
                states[state] = states.get(state, 0) + 1
                rows.append([
                    supplier.name,
                    supplier.legal_name,
                    supplier.tax_id,
                    supplier.phone_number,
                    currency,
                    money["opening"],
                    money["increase"],
                    money["decrease"],
                    money["closing"],
                    state,
                    late.get((supplier.pk, currency)) or None,
                    timezone.localtime(money["last_payment"]).date() if money["last_payment"] else None,
                    "Faol" if supplier.is_active else "Arxivlangan",
                ])
        params = request.query_params
        period = period_text(date_from, date_to) or "Boshidan bugungacha"
        details = [("Davr", period)]
        if params.get("search"):
            details.append(("Qidiruv", params["search"]))
        details.append(("Kartalar", ACTIVE_FILTERS.get(params.get("active", "true"), "Faol")))
        if params.get("balance") in BALANCE_FILTERS:
            details.append(("Bugungi balans", BALANCE_FILTERS[params["balance"]]))
        details.append(("Ta’minotchilar soni", f"{len(suppliers)} ta"))
        money_columns = ["Davr boshida", "Qarz oshdi", "Qarz kamaydi", "Davr oxirida"]
        return excel_response(
            ["Ta’minotchi", "Yuridik nomi", "STIR", "Telefon", "Valyuta", *money_columns, "Holat",
             "Muddati o‘tgan qarz", "Oxirgi to‘lov", "Karta"],
            rows,
            "ilbi-taminotchilar-hisob-kitobi.xlsx",
            "Ta’minotchilar",
            formats={"STIR": "@", "Telefon": "@", **dict.fromkeys(money_columns, MONEY_FORMAT),
                     "Muddati o‘tgan qarz": MONEY_FORMAT, "Oxirgi to‘lov": "dd.mm.yyyy"},
            widths={"Ta’minotchi": 30, "Yuridik nomi": 28, "STIR": 14, "Telefon": 18, "Davr boshida": 16,
                    "Qarz oshdi": 16, "Qarz kamaydi": 16, "Davr oxirida": 16, "Holat": 16,
                    "Muddati o‘tgan qarz": 18, "Oxirgi to‘lov": 14, "Karta": 12},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Ta’minotchilar bilan hisob-kitob",
                "heading_details": [("Davr", period)],
                "scope": "Joriy filtrlarga mos barcha ta’minotchilar",
                "details": details,
                "groups": [{
                    "title": "Hisob-kitob · valyutalar bo‘yicha",
                    "key": 4,
                    "columns": {5: "Davr boshida", 6: "Qarz oshdi", 7: "Qarz kamaydi", 8: "Davr oxirida",
                                10: "Muddati o‘tgan qarz"},
                }],
                "footer": [0],
                "sections": [{
                    "title": "Davr oxiridagi holat",
                    "value_header": "Qatorlar",
                    "format": INTEGER_FORMAT,
                    "lines": [(state, states[state]) for state in ("Qarzimiz bor", "Haqqimiz bor", "Hisob toza")
                              if state in states],
                }],
                "notes": [
                    ("Davr boshida, Davr oxirida", "Musbat — do‘kon ta’minotchiga qarzdor; manfiy — ta’minotchi "
                                                   "do‘konga qarz (haqqimiz bor). Jami — sof qoldiq."),
                    ("Qarz oshdi", "Kirim hujjatlari, ta’minotchi qaytargan pul va qarzni oshirgan tuzatishlar."),
                    ("Qarz kamaydi", "To‘lovlar, ta’minotchiga qaytarilgan tovar va qarzni kamaytirgan tuzatishlar."),
                    ("Muddati o‘tgan qarz", "To‘lov muddati o‘tgan kirimlarning to‘lanmagan qismi, bugungi holat bo‘yicha."),
                    ("Bugungi balans filtri", "“Qarzimiz bor” / “Haqqimiz bor” ta’minotchini bugungi balansi bo‘yicha "
                                              "tanlaydi; summalar tanlangan davr bo‘yicha."),
                    ("Bitta ta’minotchining batafsil hisobi", "Ta’minotchilar sahifasidagi “Hisob-kitob (akt-sverka)” "
                                                              "oynasidan alohida Excel qilib olinadi."),
                ],
            },
        )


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
    """What the shop owes all suppliers, what they owe the shop, and overdue intakes."""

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
                "suppliers_advance": result["suppliers_advance"],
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
                    acting_name(entry.created_by, entry.tenant_id, entry.created_at) if entry.created_by_id else "",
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
                    ("Qoldiq", "Musbat: do‘kon ta’minotchiga qarzdor. Manfiy: ta’minotchi do‘konga qarz (haqqimiz bor)."),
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
        if not deputy_service.acts_as_owner(request.user, self.tenant, self.employee):
            raise PermissionDenied("Ta’minotchi balansini faqat do‘kon egasi yoki o‘rinbosar tuzatadi.")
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
