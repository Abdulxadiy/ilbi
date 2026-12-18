from django.urls import path, re_path

from . import views

MONTH = r"(?P<month>\d{4}-\d{2})"

urlpatterns = [
    path("sheet/", views.PayrollSheetView.as_view(), name="payroll-sheet"),
    path("sheet/export/", views.PayrollSheetExportView.as_view(), name="payroll-sheet-export"),
    re_path(rf"^months/{MONTH}/close/$", views.PayrollMonthCloseView.as_view(), name="payroll-month-close"),
    re_path(rf"^months/{MONTH}/reopen/$", views.PayrollMonthReopenView.as_view(), name="payroll-month-reopen"),
    path("employees/", views.PayrollEmployeesView.as_view(), name="payroll-employees"),
    path("employees/<int:employee_id>/", views.PayrollEmployeeDetailView.as_view(), name="payroll-employee"),
    path("employees/<int:employee_id>/terms/", views.PayrollTermView.as_view(), name="payroll-terms"),
    path("employees/<int:employee_id>/days/", views.PayrollWorkedDaysView.as_view(), name="payroll-days"),
    path("employees/<int:employee_id>/adjustments/", views.PayrollAdjustmentView.as_view(), name="payroll-adjustments"),
    path("employees/<int:employee_id>/payments/", views.PayrollPaymentView.as_view(), name="payroll-payments"),
    path("employees/<int:employee_id>/corrections/", views.PayrollCorrectionView.as_view(), name="payroll-corrections"),
    path("terms/<int:term_id>/", views.PayrollTermDeleteView.as_view(), name="payroll-term"),
    path("entries/", views.PayrollEntriesView.as_view(), name="payroll-entries"),
    path("entries/export/", views.PayrollEntriesExportView.as_view(), name="payroll-entries-export"),
    path("me/", views.MyPayView.as_view(), name="payroll-me"),
]
