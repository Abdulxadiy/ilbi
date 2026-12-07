from django.urls import path

from api.v1.analytics.views.daily_summary_views import DailySummaryExportView, DailySummaryView
from api.v1.analytics.views.dashboard_views import DashboardView
from api.v1.analytics.views.period_report_views import PeriodReportExportView, PeriodReportView
from api.v1.analytics.views.stock_analysis_views import (
    AbcExportView,
    AbcView,
    BalanceExportView,
    BalanceView,
    FrozenExportView,
    FrozenView,
    OutOfStockExportView,
    OutOfStockView,
    ReorderExportView,
    ReorderView,
    UnsoldExportView,
    UnsoldView,
)

urlpatterns = [
    path('dashboard/', DashboardView.as_view(), name='analytics-dashboard'),
    path('daily-summary/', DailySummaryView.as_view(), name='analytics-daily-summary'),
    path('daily-summary/export/', DailySummaryExportView.as_view(), name='analytics-daily-summary-export'),
    path('period-report/', PeriodReportView.as_view(), name='analytics-period-report'),
    path('period-report/export/', PeriodReportExportView.as_view(), name='analytics-period-report-export'),
    path('stock/reorder/', ReorderView.as_view(), name='analytics-stock-reorder'),
    path('stock/reorder/export/', ReorderExportView.as_view(), name='analytics-stock-reorder-export'),
    path('stock/balance/', BalanceView.as_view(), name='analytics-stock-balance'),
    path('stock/balance/export/', BalanceExportView.as_view(), name='analytics-stock-balance-export'),
    path('stock/abc/', AbcView.as_view(), name='analytics-stock-abc'),
    path('stock/abc/export/', AbcExportView.as_view(), name='analytics-stock-abc-export'),
    path('stock/oos/', OutOfStockView.as_view(), name='analytics-stock-oos'),
    path('stock/oos/export/', OutOfStockExportView.as_view(), name='analytics-stock-oos-export'),
    path('stock/frozen/', FrozenView.as_view(), name='analytics-stock-frozen'),
    path('stock/frozen/export/', FrozenExportView.as_view(), name='analytics-stock-frozen-export'),
    path('stock/unsold/', UnsoldView.as_view(), name='analytics-stock-unsold'),
    path('stock/unsold/export/', UnsoldExportView.as_view(), name='analytics-stock-unsold-export'),
]
