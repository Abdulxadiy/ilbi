from django.urls import path

from api.v1.analytics.views.daily_summary_views import DailySummaryExportView, DailySummaryView
from api.v1.analytics.views.dashboard_views import DashboardView
from api.v1.analytics.views.period_report_views import PeriodReportExportView, PeriodReportView

urlpatterns = [
    path('dashboard/', DashboardView.as_view(), name='analytics-dashboard'),
    path('daily-summary/', DailySummaryView.as_view(), name='analytics-daily-summary'),
    path('daily-summary/export/', DailySummaryExportView.as_view(), name='analytics-daily-summary-export'),
    path('period-report/', PeriodReportView.as_view(), name='analytics-period-report'),
    path('period-report/export/', PeriodReportExportView.as_view(), name='analytics-period-report-export'),
]
