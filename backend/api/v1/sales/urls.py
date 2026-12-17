from django.urls import path

from api.v1.exports import CounterpartyExportView, SalesExportView
from api.v1.sales.views.b2b_views import (
    B2BAcceptView,
    B2BCapabilitiesView,
    B2BDetailView,
    B2BInboxListView,
    B2BMappingListView,
    B2BOutgoingListView,
    B2BRejectView,
    B2BReturnDiscrepancyCloseView,
    B2BReturnReceiveView,
)
from api.v1.sales.views.counterparty_views import (
    CounterpartyDeleteView,
    CounterpartyDetailView,
    CounterpartyListCreateView,
    CounterpartySalesListView,
    DebtPaymentCorrectionView,
    DebtPaymentListCreateView,
    DebtPaymentQuoteView,
)
from api.v1.sales.views.debt_adjustment_views import DebtAdjustmentCommitView, DebtAdjustmentQuoteView
from api.v1.sales.views.debt_journal_views import DebtPaymentJournalExportView, DebtPaymentJournalView
from api.v1.sales.views.debt_limit_views import CounterpartyDebtLimitView
from api.v1.sales.views.legacy_sale_views import (
    LegacySaleDetailView,
    LegacySaleExportView,
    LegacySaleImportView,
    LegacySaleListView,
)
from api.v1.sales.views.bonus_views import (
    BonusCustomerView,
    BonusReportExportView,
    BonusReportView,
    BonusRuleDetailView,
    BonusRuleListCreateView,
    BonusSettingsView,
    PosBonusView,
)
from api.v1.sales.views.pos_views import CartAlertView, PosSettingsView
from api.v1.sales.views.promotion_views import (
    PosPromotionListView,
    PosPromotionQuoteView,
    PromotionDetailView,
    PromotionListCreateView,
)
from api.v1.sales.views.import_views import (
    CounterpartyImportCommitView,
    CounterpartyImportPreviewView,
    CounterpartyImportTemplateView,
)
from api.v1.sales.views.notification_views import (
    NotificationDetailView,
    NotificationListView,
    NotificationReadAllView,
    NotificationReadView,
)
from api.v1.sales.views.sale_views import (
    PublicReceiptDetailView,
    SaleCapabilitiesView,
    SaleDetailView,
    SaleItemVoidView,
    SaleListCreateView,
    SaleReceiptTokenRotateView,
    SaleVoidView,
)

urlpatterns = [
    path("legacy-sales/", LegacySaleListView.as_view(), name="legacy-sale-list"),
    path("legacy-sales/import/", LegacySaleImportView.as_view(), name="legacy-sale-import"),
    path("legacy-sales/export/", LegacySaleExportView.as_view(), name="legacy-sale-export"),
    path("legacy-sales/<int:pk>/", LegacySaleDetailView.as_view(), name="legacy-sale-detail"),
    path("export/", SalesExportView.as_view(), name="sales-export"),
    path("counterparties/export/", CounterpartyExportView.as_view(), name="counterparties-export"),
    path("counterparties/import/template/", CounterpartyImportTemplateView.as_view(),
         name="counterparty-import-template"),
    path("counterparties/import/preview/", CounterpartyImportPreviewView.as_view(), name="counterparty-import-preview"),
    path("counterparties/import/<int:job_id>/commit/", CounterpartyImportCommitView.as_view(),
         name="counterparty-import-commit"),
    # Sales
    path("capabilities/", SaleCapabilitiesView.as_view(), name="sales-capabilities"),
    path("", SaleListCreateView.as_view(), name="sale-list-create"),
    path("public/receipt/<str:token>/", PublicReceiptDetailView.as_view(), name="public-receipt-detail"),
    path("<int:pk>/", SaleDetailView.as_view(), name="sale-detail"),
    path("<int:pk>/receipt-token/rotate/", SaleReceiptTokenRotateView.as_view(), name="sale-receipt-token-rotate"),
    path("<int:pk>/void/", SaleVoidView.as_view(), name="sale-void"),
    path("items/<int:pk>/void/", SaleItemVoidView.as_view(), name="sale-item-void"),
    # Counterparties & Debt
    path("counterparties/<int:counterparty_id>/payments/adjustment-quote/",
         DebtAdjustmentQuoteView.as_view(), name="debt-adjustment-quote"),
    path("counterparties/<int:counterparty_id>/payments/adjust/",
         DebtAdjustmentCommitView.as_view(), name="debt-adjustment-commit"),
    path("counterparties/", CounterpartyListCreateView.as_view(), name="counterparty-list-create"),
    path("counterparties/<int:pk>/", CounterpartyDetailView.as_view(), name="counterparty-detail"),
    path("counterparties/<int:pk>/delete/", CounterpartyDeleteView.as_view(), name="counterparty-delete"),
    path(
        "counterparties/<int:counterparty_id>/sales/",
        CounterpartySalesListView.as_view(),
        name="counterparty-sales-list",
    ),
    path(
        'counterparties/<int:counterparty_id>/payments/quote/',
        DebtPaymentQuoteView.as_view(),
        name='debt-payment-quote',
    ),
    path(
        "counterparties/<int:counterparty_id>/payments/",
        DebtPaymentListCreateView.as_view(),
        name="debt-payment-list-create",
    ),
    path(
        "counterparties/<int:counterparty_id>/payments/correct/",
        DebtPaymentCorrectionView.as_view(),
        name="debt-payment-correct",
    ),
    # Nasiya daftari: every customer's payments in one list, and its Excel file.
    path("debt-payments/", DebtPaymentJournalView.as_view(), name="debt-payment-journal"),
    path("debt-payments/export/", DebtPaymentJournalExportView.as_view(), name="debt-payment-journal-export"),
    # Credit limits live in the cloud only: the desktop forwards this prefix live.
    path("debt-limits/<int:counterparty_id>/", CounterpartyDebtLimitView.as_view(), name="counterparty-debt-limit"),
    # Till settings and carts emptied without a sale (F-16): cloud only, like the limits.
    path("pos-settings/", PosSettingsView.as_view(), name="pos-settings"),
    # F-11: the shop's promotions (live only on desktop) and what the till asks about a cart.
    path("promotions/", PromotionListCreateView.as_view(), name="promotion-list-create"),
    path("promotions/<int:pk>/", PromotionDetailView.as_view(), name="promotion-detail"),
    path("pos-promotions/", PosPromotionListView.as_view(), name="pos-promotion-list"),
    path("pos-promotions/quote/", PosPromotionQuoteView.as_view(), name="pos-promotion-quote"),
    # F-10: bonus tiers, the customers' cards and what the till asks. Balances live in the
    # cloud only, so the desktop forwards the whole prefix live.
    path("bonus/rules/", BonusRuleListCreateView.as_view(), name="bonus-rule-list-create"),
    path("bonus/rules/<int:pk>/", BonusRuleDetailView.as_view(), name="bonus-rule-detail"),
    path("bonus/settings/", BonusSettingsView.as_view(), name="bonus-settings"),
    path("bonus/report/", BonusReportView.as_view(), name="bonus-report"),
    path("bonus/report/export/", BonusReportExportView.as_view(), name="bonus-report-export"),
    path("bonus/customer/<int:pk>/", BonusCustomerView.as_view(), name="bonus-customer"),
    path("bonus/pos/", PosBonusView.as_view(), name="bonus-pos"),
    path("cart-alerts/", CartAlertView.as_view(), name="cart-alerts"),
    # B2B
    path("b2b/mapping/<str:kind>/", B2BMappingListView.as_view(), name="b2b-mapping"),
    path("b2b/capabilities/", B2BCapabilitiesView.as_view(), name="b2b-capabilities"),
    path("b2b/outgoing/", B2BOutgoingListView.as_view(), name="b2b-outgoing-list"),
    path("b2b/<int:sale_id>/", B2BDetailView.as_view(), name="b2b-detail"),
    path("b2b/inbox/", B2BInboxListView.as_view(), name="b2b-inbox-list"),
    path("b2b/<int:sale_id>/accept/", B2BAcceptView.as_view(), name="b2b-accept"),
    path("b2b/<int:sale_id>/reject/", B2BRejectView.as_view(), name="b2b-reject"),
    path("b2b/<int:sale_id>/returns/receive/", B2BReturnReceiveView.as_view(), name="b2b-return-receive"),
    path(
        "b2b/<int:sale_id>/returns/close-discrepancy/",
        B2BReturnDiscrepancyCloseView.as_view(),
        name="b2b-return-discrepancy-close",
    ),
    # Notifications
    path("notifications/read-all/", NotificationReadAllView.as_view(), name="notification-read-all"),
    path("notifications/", NotificationListView.as_view(), name="notification-list"),
    path("notifications/<int:pk>/", NotificationDetailView.as_view(), name="notification-detail"),
    path("notifications/<int:pk>/read/", NotificationReadView.as_view(), name="notification-read"),
]
