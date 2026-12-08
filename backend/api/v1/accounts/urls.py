from django.urls import path

from api.v1.accounts.views import (
    AcceptTermsView,
    AdminLoginSendOTPView,
    AdminLoginTelegramStatusView,
    AdminLoginVerifyOTPView,
    AdminLoginView,
    ChangePasswordView,
    ChangePasswordWithOldView,
    CompleteProfileView,
    DocumentationView,
    LogoutView,
    PasswordResetConfirmView,
    PasswordResetRequestView,
    PasswordResetResumeView,
    PasswordResetVerifyView,
    UnbanView,
    UserAvatarUploadView,
    UserProfileView,
)
from api.v1.accounts.views.token_refresh import RevocableTokenRefreshView
from apps.notifications.views import PushRegistrationView, PushRevokeView

from .views.docs_views import documentation_image
from .views.session_views import MySessionEndView, MySessionsEndOthersView, MySessionsView
from .views.platform_alerts import PlatformAlertSettingsView, PlatformAlertTestView
from .views.platform_views import (
    PlatformAccountDeleteView,
    PlatformAccountSessionsEndView,
    PlatformDeletedAccountsView,
    PlatformUsernameView,
    PlatformAccountSessionsView,
    PlatformAccountStatusView,
    PlatformAccountsView,
    PlatformIdentityView,
    PlatformCentreView,
    PlatformOverviewView,
    PlatformSupportUnreadView,
)

urlpatterns = [
    path('auth/push/installations/', PushRegistrationView.as_view(), name='push-installation-register'),
    path('auth/push/revoke/', PushRevokeView.as_view(), name='push-installation-revoke'),
    path('platform/support-unread/', PlatformSupportUnreadView.as_view()),
    path('platform/overview/', PlatformOverviewView.as_view()),
    path('platform/centre/', PlatformCentreView.as_view()),
    path('platform/alerts/settings/', PlatformAlertSettingsView.as_view()),
    path('platform/alerts/test/', PlatformAlertTestView.as_view()),
    path('platform/accounts/', PlatformAccountsView.as_view()),
    path('platform/accounts/<int:pk>/identity/', PlatformIdentityView.as_view()),
    path('platform/accounts/<int:pk>/status/', PlatformAccountStatusView.as_view()),
    path('platform/accounts/<int:pk>/sessions/', PlatformAccountSessionsView.as_view()),
    path('platform/accounts/<int:pk>/sessions/end/', PlatformAccountSessionsEndView.as_view()),
    path('platform/accounts/<int:pk>/username/', PlatformUsernameView.as_view()),
    path('platform/accounts/<int:pk>/delete/', PlatformAccountDeleteView.as_view()),
    path('platform/accounts/deleted/', PlatformDeletedAccountsView.as_view()),
    path('docs/images/<str:filename>', documentation_image, name='documentation-image'),
    path('auth/token/refresh/', RevocableTokenRefreshView.as_view(), name='token-refresh'),
    path('auth/logout/', LogoutView.as_view(), name='logout'),
    path('auth/sessions/', MySessionsView.as_view(), name='my-sessions'),
    path('auth/sessions/end-others/', MySessionsEndOthersView.as_view(), name='my-sessions-end-others'),
    path('auth/sessions/<int:pk>/end/', MySessionEndView.as_view(), name='my-session-end'),
    path('auth/profile/', UserProfileView.as_view(), name='user-profile'),
    path('auth/me/', UserProfileView.as_view(), name='current-user-profile'),
    path('auth/profile/avatar/', UserAvatarUploadView.as_view(), name='user-avatar-upload'),
    path('auth/change-password/', ChangePasswordView.as_view(), name='change-password'),
    path('auth/complete-profile/', CompleteProfileView.as_view(), name='complete-profile'),
    path('auth/accept-terms/', AcceptTermsView.as_view(), name='accept-terms'),
    path('docs/', DocumentationView.as_view(), name='documentation'),
    path('auth/admin-login/', AdminLoginView.as_view(), name='admin-login'),
    path(
        'auth/admin-login/telegram-status/',
        AdminLoginTelegramStatusView.as_view(),
        name='admin-login-telegram-status',
    ),
    path('auth/admin-login/send-otp/', AdminLoginSendOTPView.as_view(), name='admin-login-send-otp'),
    path('auth/admin-login/verify-otp/', AdminLoginVerifyOTPView.as_view(), name='admin-login-verify-otp'),
    path('auth/unban/', UnbanView.as_view(), name='unban'),

    # Password setup (first login) and reset (forgot password) — both use the
    # same one-time magic-link flow.  See PasswordResetService for details.
    path('auth/password-reset/request/', PasswordResetRequestView.as_view(), name='password-reset-request'),
    path('auth/password-reset/verify/', PasswordResetVerifyView.as_view(), name='password-reset-verify'),
    path('auth/password-reset/confirm/', PasswordResetConfirmView.as_view(), name='password-reset-confirm'),
    path('auth/password-reset/resume/', PasswordResetResumeView.as_view(), name='password-reset-resume'),
    path(
        'auth/password-reset/change-with-old/',
        ChangePasswordWithOldView.as_view(),
        name='password-reset-change-with-old',
    ),
]
