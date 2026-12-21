from django.urls import path
from api.v1.exports import StockExportView, StockMovementExportView
from .views.batch_views import StockBatchListView, StockSupplierListView
from .views.operation_views import InventoryOperationsCapabilitiesView, InventoryTransferOptionsView

from .views.movement_views import (
    CustomerReturnCreateView,
    StockAdjustCreateView,
    StockBatchIntakeCreateView,
    StockIntakeCreateView,
    StockMovementListView,
    SupplierReturnCreateView,
    WriteOffCreateView,
)
from .views.document_views import (
    WarehouseDocumentCancelView,
    WarehouseDocumentCompleteView,
    WarehouseDocumentDetailView,
    WarehouseDocumentExportView,
    WarehouseDocumentListCreateView,
    WarehouseDocumentListExportView,
)
from .views.intake_sheet_views import IntakeSheetImportView, IntakeSheetTemplateView
from .views.stock_norm_views import PlanningSettingsView, StockNormBulkView, StockNormDetailView
from .views.stock_views import DeficitStockListView, StockDetailView, StockListView
from .views.stocktake_views import (
    OpenStocktakeListView,
    StocktakeCountDetailView,
    StocktakeCountListView,
    StocktakeImportView,
    StocktakeTemplateView,
    StocktakeUncountedView,
    StocktakeZeroUncountedView,
)
from .views.supplier_views import (
    SupplierBalancesExportView,
    SupplierBalanceSummaryView,
    SupplierCorrectionView,
    SupplierDirectoryActiveView,
    SupplierDirectoryDetailView,
    SupplierDirectoryListCreateView,
    SupplierHistoryView,
    SupplierLedgerExportView,
    SupplierLedgerView,
    SupplierPaymentView,
)
from .views.transfer_views import (
    TenantTransferCloseDiscrepancyView,
    TenantTransferListCreateView,
    TenantTransferReceivePlanView,
    TenantTransferReceiveView,
    TenantTransferReturnView,
)

urlpatterns = [
    path("operations/capabilities/", InventoryOperationsCapabilitiesView.as_view(), name="inventory-operations-capabilities"),
    path("operations/transfer-options/", InventoryTransferOptionsView.as_view(), name="inventory-transfer-options"),
    path("stock/export/", StockExportView.as_view(), name="stock-export"),
    path("batches/", StockBatchListView.as_view(), name="stock-batches"),
    path("suppliers/", StockSupplierListView.as_view(), name="stock-suppliers"),
    path("supplier-directory/", SupplierDirectoryListCreateView.as_view(), name="supplier-directory"),
    path("supplier-directory/history/", SupplierHistoryView.as_view(), name="supplier-directory-history"),
    path("supplier-directory/<int:supplier_id>/", SupplierDirectoryDetailView.as_view(), name="supplier-directory-detail"),
    path("supplier-directory/<int:supplier_id>/active/", SupplierDirectoryActiveView.as_view(), name="supplier-directory-active"),
    path("supplier-directory/summary/", SupplierBalanceSummaryView.as_view(), name="supplier-directory-summary"),
    path("supplier-directory/export/", SupplierBalancesExportView.as_view(), name="supplier-directory-export"),
    path("supplier-directory/<int:supplier_id>/ledger/", SupplierLedgerView.as_view(), name="supplier-ledger"),
    path("supplier-directory/<int:supplier_id>/ledger/export/", SupplierLedgerExportView.as_view(), name="supplier-ledger-export"),
    path("supplier-directory/<int:supplier_id>/payments/", SupplierPaymentView.as_view(), name="supplier-payments"),
    path("supplier-directory/<int:supplier_id>/corrections/", SupplierCorrectionView.as_view(), name="supplier-corrections"),
    path("documents/", WarehouseDocumentListCreateView.as_view(), name="warehouse-documents"),
    path("documents/export/", WarehouseDocumentListExportView.as_view(), name="warehouse-documents-export"),
    path("documents/intake-template/", IntakeSheetTemplateView.as_view(), name="intake-sheet-template"),
    path("documents/intake-import/", IntakeSheetImportView.as_view(), name="intake-sheet-import"),
    path("documents/<int:document_id>/", WarehouseDocumentDetailView.as_view(), name="warehouse-document-detail"),
    path("documents/<int:document_id>/complete/", WarehouseDocumentCompleteView.as_view(), name="warehouse-document-complete"),
    path("documents/<int:document_id>/cancel/", WarehouseDocumentCancelView.as_view(), name="warehouse-document-cancel"),
    path("documents/<int:document_id>/export/", WarehouseDocumentExportView.as_view(), name="warehouse-document-export"),
    path("documents/open-stocktakes/", OpenStocktakeListView.as_view(), name="open-stocktakes"),
    path("documents/<int:document_id>/counts/", StocktakeCountListView.as_view(), name="stocktake-counts"),
    path(
        "documents/<int:document_id>/counts/<int:line_id>/",
        StocktakeCountDetailView.as_view(),
        name="stocktake-count-detail",
    ),
    path("documents/<int:document_id>/uncounted/", StocktakeUncountedView.as_view(), name="stocktake-uncounted"),
    path(
        "documents/<int:document_id>/uncounted/zero/",
        StocktakeZeroUncountedView.as_view(),
        name="stocktake-zero-uncounted",
    ),
    path("documents/<int:document_id>/import/", StocktakeImportView.as_view(), name="stocktake-import"),
    path("documents/<int:document_id>/count-template/", StocktakeTemplateView.as_view(), name="stocktake-template"),
    path("stock/", StockListView.as_view(), name="stock-list"),
    path("stock/<int:product_variant_id>/", StockDetailView.as_view(), name="stock-detail"),
    path("deficits/", DeficitStockListView.as_view(), name="deficit-stock-list"),
    path("stock-norms/settings/", PlanningSettingsView.as_view(), name="stock-planning-settings"),
    path("stock-norms/bulk/", StockNormBulkView.as_view(), name="stock-norms-bulk"),
    path("stock-norms/<int:product_variant_id>/", StockNormDetailView.as_view(), name="stock-norm-detail"),

    path("movements/", StockMovementListView.as_view(), name="movement-list"),
    path("movements/export/", StockMovementExportView.as_view(), name="movement-export"),
    path("intake/", StockIntakeCreateView.as_view(), name="stock-intake"),
    path("intake/batch/", StockBatchIntakeCreateView.as_view(), name="stock-batch-intake"),
    path("adjust/", StockAdjustCreateView.as_view(), name="stock-adjust"),
    path("customer-return/", CustomerReturnCreateView.as_view(), name="stock-customer-return"),
    path("supplier-return/", SupplierReturnCreateView.as_view(), name="stock-supplier-return"),
    path("write-off/", WriteOffCreateView.as_view(), name="stock-write-off"),
    path("transfers/", TenantTransferListCreateView.as_view(), name="tenant-transfer-list-create"),
    path("transfers/<int:transfer_id>/receive-plan/", TenantTransferReceivePlanView.as_view(), name="tenant-transfer-receive-plan"),
    path("transfers/<int:transfer_id>/receive/", TenantTransferReceiveView.as_view(), name="tenant-transfer-receive"),
    path("transfers/<int:transfer_id>/return/", TenantTransferReturnView.as_view(), name="tenant-transfer-return"),
    path("transfers/<int:transfer_id>/close-discrepancy/", TenantTransferCloseDiscrepancyView.as_view(), name="tenant-transfer-close-discrepancy"),

]
