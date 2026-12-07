from django.urls import path

from api.v1.cashbox.views.cashbox_views import (
    CashboxCapabilitiesView,
    CashExpenseListCreateView,
    CashIncomeListCreateView,
    CurrentShiftStatusView,
    DailyCashReportDetailView,
    DailyCashReportListView,
    ShiftCloseView,
    ShiftOpenView,
)
from api.v1.cashbox.views.export_views import (
    CashExpenseExportView,
    CashIncomeExportView,
    DailyCashReportExportView,
)

urlpatterns = [
    path('capabilities/', CashboxCapabilitiesView.as_view(), name='cashbox-capabilities'),
    path('expenses/', CashExpenseListCreateView.as_view(), name='cashbox-expenses'),
    path('expenses/export/', CashExpenseExportView.as_view(), name='cashbox-expenses-export'),
    path('income/', CashIncomeListCreateView.as_view(), name='cashbox-income'),
    path('income/export/', CashIncomeExportView.as_view(), name='cashbox-income-export'),
    path('shift/current/', CurrentShiftStatusView.as_view(), name='cashbox-shift-current'),
    path('shift/open/', ShiftOpenView.as_view(), name='cashbox-shift-open'),
    path('shift/close/', ShiftCloseView.as_view(), name='cashbox-shift-close'),
    path('reports/', DailyCashReportListView.as_view(), name='cashbox-reports-list'),
    path('reports/export/', DailyCashReportExportView.as_view(), name='cashbox-reports-export'),
    path('reports/<int:pk>/', DailyCashReportDetailView.as_view(), name='cashbox-reports-detail'),
]
