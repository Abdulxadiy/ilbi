from apps.core.media_urls import public_media_url
from django.contrib.auth import get_user_model
from rest_framework import serializers

from api.fields import PhoneNumberField
from apps.accounts.models.employee_model import Employee
from apps.accounts.services import deputy_service
from apps.permissions.constants import OWNER_ONLY_PERMISSIONS
from apps.permissions.models import Permission

User = get_user_model()


def membership_permissions(membership) -> list[str]:
    """What a membership may do. The owner: "*". The owner's deputy: "*" and every code,
    so that clients checking one code at a time also let the deputy through."""
    if membership.is_owner:
        return ["*"]
    if deputy_service.employee_is_deputy(membership):
        return ["*", *sorted(f"{row.category}.{row.codename}" for row in Permission.objects.all())]
    return sorted(f"{p.category}.{p.codename}" for p in membership.permissions.all())


def deputy_fields(membership) -> dict:
    term = deputy_service.open_term(membership)
    return {
        "is_deputy": bool(term),
        "deputy_owner_name": deputy_service.owner_label(term) if term else None,
        "deputy_since": term.started_at if term else None,
    }


class CompleteProfileSerializer(serializers.Serializer):
    first_name = serializers.CharField(max_length=100, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=100, required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    date_of_birth = serializers.DateField(required=False, allow_null=True)
    contact_phone = serializers.CharField(max_length=20, required=False, allow_blank=True, allow_null=True)


class UserProfileSerializer(serializers.ModelSerializer):
    role_display = serializers.CharField(source="get_role_display", read_only=True)
    avatar_url = serializers.SerializerMethodField()
    tenants = serializers.SerializerMethodField()
    permissions = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "phone_number",
            "contact_phone",
            "username",
            "email",
            "first_name",
            "last_name",
            "date_of_birth",
            "role",
            "role_display",
            "tenants",
            "permissions",
            "avatar",
            "avatar_url",
            "profile_completed",
            "terms_accepted",
            "terms_accepted_at",
            "terms_accepted_ip",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "phone_number",
            "role",
            "role_display",
            "terms_accepted",
            "terms_accepted_at",
            "terms_accepted_ip",
            "created_at",
        ]

    def get_avatar_url(self, obj) -> str | None:
        if obj.avatar and hasattr(obj.avatar, "url"):
            url = obj.avatar.url
            return public_media_url(url)
        return None

    def get_tenants(self, obj) -> list[dict]:
        return [
            {
                "id": membership.tenant_id,
                "name": membership.tenant.name,
                "is_owner": membership.is_owner,
                **deputy_fields(membership),
                "permissions": membership_permissions(membership),
            }
            for membership in obj.employments.filter(
                is_active=True, tenant__is_active=True
            ).select_related("tenant").prefetch_related("permissions").order_by("tenant__name", "tenant_id")
        ]

    def get_permissions(self, obj) -> list[str]:
        if obj.role == "platform_admin":
            return ["*"]
        memberships = obj.employments.filter(is_active=True, tenant__is_active=True).prefetch_related("permissions")
        request = self.context.get("request")
        tenant_id = request.META.get("HTTP_X_TENANT_ID") if request else None
        if tenant_id:
            if not str(tenant_id).isdigit():
                return []
            employee = memberships.filter(tenant_id=tenant_id).first()
        else:
            employee = memberships.first() if memberships.count() == 1 else None
        if employee is None:
            return []
        return membership_permissions(employee)


class UserProfileUpdateSerializer(serializers.Serializer):
    first_name = serializers.CharField(max_length=50, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=50, required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    date_of_birth = serializers.DateField(required=False, allow_null=True)
    contact_phone = serializers.CharField(max_length=20, required=False, allow_blank=True, allow_null=True)


class EmployeeHireSerializer(serializers.Serializer):
    """Validates input for hiring a new staff member."""

    phone_number = PhoneNumberField(required=False)
    email = serializers.EmailField(required=False, allow_blank=True)
    first_name = serializers.CharField(max_length=50, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=50, required=False, allow_blank=True)
    # Resolved by the view against the shop: an ID may only name somebody who
    # works or worked there, and an unknown ID gets the same answer as a stranger's.
    target_user_id = serializers.IntegerField(min_value=1, required=False)
    position = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")
    permission_ids = serializers.PrimaryKeyRelatedField(
        queryset=Permission.objects.all(), many=True, required=False, source="permissions"
    )
    role = serializers.CharField(read_only=True, default="staff")

    def validate_permission_ids(self, permissions):
        if any(permission.full_code in OWNER_ONLY_PERMISSIONS for permission in permissions):
            raise serializers.ValidationError("Faqat do‘kon egasiga tegishli ruxsatlarni xodimga berib bo‘lmaydi.")
        return permissions

    def validate(self, attrs):
        if not attrs.get("phone_number") and attrs.get("target_user_id") is None:
            raise serializers.ValidationError(
                "Either phone_number or target_user_id must be provided."
            )
        return attrs


class EmployeeFireSerializer(serializers.Serializer):
    """Validates input for firing a staff member."""

    target_user_id = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.all(), source="target_user"
    )


class EmployeeOutputSerializer(serializers.ModelSerializer):
    """Represents an Employee record in API response."""

    phone_number = serializers.CharField(source="user.phone_number", read_only=True)
    contact_phone = serializers.CharField(source="user.contact_phone", read_only=True, allow_null=True)

    class Meta:
        model = Employee
        fields = [
            "id",
            "user",
            "phone_number",
            "contact_phone",
            "tenant",
            "position",
            "is_active",
            "hired_at",
            "fired_at",
        ]
        read_only_fields = fields


class EmployeeListSerializer(EmployeeOutputSerializer):
    """Minimal account details needed to manage one tenant's team."""

    first_name = serializers.CharField(source="user.first_name", read_only=True)
    last_name = serializers.CharField(source="user.last_name", read_only=True)
    username = serializers.CharField(source="user.username", read_only=True, allow_null=True)
    email = serializers.EmailField(source="user.email", read_only=True, allow_null=True)
    role = serializers.SerializerMethodField()
    account_active = serializers.BooleanField(source="user.is_active", read_only=True)
    password_set = serializers.SerializerMethodField()
    actions = serializers.SerializerMethodField()
    permission_ids = serializers.PrimaryKeyRelatedField(source='permissions', many=True, read_only=True)
    deputy = serializers.SerializerMethodField()

    class Meta(EmployeeOutputSerializer.Meta):
        fields = EmployeeOutputSerializer.Meta.fields + [
            "first_name", "last_name", "username", "email", "role",
            "is_owner", "account_active", "password_set",
            "archived_at", "actions", "permission_ids", "deputy",
        ]
        read_only_fields = fields

    def get_role(self, obj) -> str:
        if obj.is_owner:
            return "owner"
        return "deputy" if deputy_service.employee_is_deputy(obj) else "staff"

    def get_deputy(self, obj) -> dict | None:
        term = deputy_service.open_term(obj)
        if term is None:
            return None
        return {"since": term.started_at, "owner_name": deputy_service.owner_label(term)}

    def get_password_set(self, obj) -> bool:
        return obj.user.has_usable_password()

    def get_actions(self, obj) -> dict[str, bool]:
        from apps.accounts.services.employee_management_service import EmployeeManagementService

        request = self.context.get("request")
        if request is None:
            return {}
        return EmployeeManagementService.allowed_actions(request.user, obj)


class EmployeeEditSerializer(serializers.Serializer):
    """Editable directory fields; authentication identity and roles stay protected."""

    first_name = serializers.CharField(max_length=50, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=50, required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    contact_phone = serializers.RegexField(
        r"^\+?[0-9][0-9\s()-]{5,19}$", max_length=20, required=False, allow_blank=True,
    )
    position = serializers.CharField(max_length=100, required=False, allow_blank=True)
    permission_ids = serializers.PrimaryKeyRelatedField(queryset=Permission.objects.all(), many=True, source='permissions', required=False)

    def to_internal_value(self, data):
        if isinstance(data, dict) and set(data) - set(self.fields):
            raise serializers.ValidationError({"non_field_errors": [
                "Faqat ism, familiya, email, aloqa raqami va lavozimni tahrirlash mumkin."
            ]})
        return super().to_internal_value(data)

    def validate_email(self, value):
        employee = self.context["employee"]
        if value and value.casefold() != (employee.user.email or "").casefold() and User.objects.filter(
            email__iexact=value,
        ).exclude(pk=employee.user_id).exists():
            raise serializers.ValidationError("Bu email boshqa hisobga biriktirilgan.")
        return value

    def validate_permission_ids(self, permissions):
        if any(permission.full_code in OWNER_ONLY_PERMISSIONS for permission in permissions):
            raise serializers.ValidationError("Faqat do‘kon egasiga tegishli ruxsatlarni xodimga berib bo‘lmaydi.")
        return permissions


class EmployeeActionReasonSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


class EmployeeBlockSerializer(EmployeeActionReasonSerializer):
    blocked = serializers.BooleanField()


class AdminLoginSerializer(serializers.Serializer):
    """Step 1 of admin-login: username + password."""
    username = serializers.CharField()
    password = serializers.CharField(write_only=True)


class AdminLoginVerifyOTPSerializer(serializers.Serializer):
    """Final login step: the verified login ticket and Telegram OTP."""
    login_ticket = serializers.CharField(max_length=128)
    verification_code = serializers.CharField(max_length=6, min_length=6)


class AdminLoginTicketSerializer(serializers.Serializer):
    """The proof returned after a valid password or account setup link."""
    login_ticket = serializers.CharField(max_length=128)


class UnbanSerializer(serializers.Serializer):
    """Validates input for restoring a permanently-banned user's access.
        Uses target_user_id (not username) so this also works for customers,
        who never have a username -- see UnbanView."""
    target_user_id = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.all(),
        source="target_user"
    )


class PasswordResetRequestSerializer(serializers.Serializer):
    """Step 1 of the magic-link password flow: supply the login identifier (or e-mail address).

    The response is always HTTP 200 to prevent user enumeration — the caller
    can never tell whether the address exists in the system.
    """

    email = serializers.EmailField(required=False, allow_null=True)
    login = serializers.CharField(required=False, allow_blank=True)

    def validate(self, attrs):
        email = (attrs.get("email") or "").strip()
        login = (attrs.get("login") or "").strip()
        if not email and not login:
            raise serializers.ValidationError("Foydalanuvchi nomi, telefon raqam yoki email kiritilishi shart.")
        attrs["identifier"] = login or email
        return attrs


class ChangePasswordWithOldSerializer(serializers.Serializer):
    """Change password using old password verification when email is not available."""

    login = serializers.CharField()
    old_password = serializers.CharField(write_only=True)
    new_password = serializers.CharField(write_only=True, min_length=8)
    # Sent on the second call: the code the first call delivered through Telegram.
    verification_code = serializers.RegexField(r"^[0-9]{6}$", required=False, write_only=True)


class PasswordResetConfirmSerializer(serializers.Serializer):
    """Step 2 of the magic-link password flow: consume the token and set a password.

    Fields
    ------
    token       -- The opaque one-time token from the magic link URL.
    new_password -- The password the user wants to set.
    username    -- Optional.  The sign-in name chosen while accepting an
                   invitation; it must follow the rule in
                   ``password_reset_service.is_valid_username``.  Ignored for
                   a plain password-reset link.
    """

    token = serializers.CharField()
    new_password = serializers.CharField(write_only=True, min_length=8)
    username = serializers.CharField(required=False, allow_blank=True, default="")


class InvitationResumeSerializer(serializers.Serializer):
    """A pending invitation link can resume Telegram verification only."""

    token = serializers.CharField(max_length=128)
