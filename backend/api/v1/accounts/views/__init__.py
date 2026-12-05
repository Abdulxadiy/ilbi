"""The sign-in and account views that urls.py takes from this package.

Other views are imported from their own modules (for example
``employee_views`` in ``api/v1/tenants/urls.py``).
"""
from .admin_login import (
    AdminLoginSendOTPView,
    AdminLoginTelegramStatusView,
    AdminLoginVerifyOTPView,
    AdminLoginView,
)
from .complete_profile import CompleteProfileView
from .docs_views import DocumentationView
from .logout import LogoutView
from .password_reset import (
    ChangePasswordWithOldView,
    PasswordResetConfirmView,
    PasswordResetRequestView,
    PasswordResetResumeView,
    PasswordResetVerifyView,
)
from .profile_views import ChangePasswordView, UserAvatarUploadView, UserProfileView
from .terms_views import AcceptTermsView
from .unban import UnbanView

__all__ = [
    "AcceptTermsView",
    "AdminLoginSendOTPView",
    "AdminLoginTelegramStatusView",
    "AdminLoginVerifyOTPView",
    "AdminLoginView",
    "ChangePasswordView",
    "ChangePasswordWithOldView",
    "CompleteProfileView",
    "DocumentationView",
    "LogoutView",
    "PasswordResetConfirmView",
    "PasswordResetRequestView",
    "PasswordResetResumeView",
    "PasswordResetVerifyView",
    "UnbanView",
    "UserAvatarUploadView",
    "UserProfileView",
]
