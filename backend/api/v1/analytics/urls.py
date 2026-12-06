from django.urls import path

from api.v1.analytics.views.daily_summary_views import DailySummaryExportView, DailySummaryView
from api.v1.analytics.views.dashboard_views import DashboardView

urlpatterns = [
    path('dashboard/', DashboardView.as_view(), name='analytics-dashboard'),
    path('daily-summary/', DailySummaryView.as_view(), name='analytics-daily-summary'),
    path('daily-summary/export/', DailySummaryExportView.as_view(), name='analytics-daily-summary-export'),
]
