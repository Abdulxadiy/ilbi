"""Platform administrator: rename an account's sign-in name, or delete an account for good.

Both need the administrator's password and a reason, both go to the audit log, and
both sign the person out everywhere.

Deleting an account is decided by what the account left behind:

* an account that owns a shop is never deleted here: the shop is deleted first
  (``apps.tenants.purge``) or given to another owner;
* an account with no trace in any shop's records is removed completely;
* an account that sold, counted stock, recorded money and so on in a shop keeps a
  locked, empty stub row, so that the shop's receipts, reports and audit stay
  correct. Its login, phone, e-mail, Telegram link, photo, password, sessions and
  memberships are removed; the name stays only as the shop's history shows it.

Before anything changes, the account's own rows go to a compressed archive on the
server (``.ochirilgan-hisoblar/`` in media storage, never served, kept for
``ARCHIVE_DAYS`` days).
"""

import gzip
import hashlib
import io
import json
import logging
from datetime import timedelta

from django.apps import apps
from django.core import serializers
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from apps.accounts.models import AuthSession, DeputyTerm, Employee, User
from apps.accounts.services import auth_sessions, deputy_service, login_throttle, otp_services
from apps.accounts.services.password_reset_service import USERNAME_RULE, invalidate_password_links, is_valid_username
from apps.accounts.services.platform_accounts import log_platform_action, verify_admin
from apps.core.models import AuditAction, AuditLog

logger = logging.getLogger(__name__)

ARCHIVE_DIR = ".ochirilgan-hisoblar"
ARCHIVE_DAYS = 30
# The login of a stub left behind by a deletion. Phone numbers start with "+", so no
# real login can look like this, and the accounts list leaves these rows out.
DELETED_PREFIX = "ochirilgan-"

# Links from the account's own rows: removed with the account, never a reason to keep a stub.
PERSONAL = {
    ("accounts.AuthSession", "user"),
    ("accounts.Employee", "user"),
    ("accounts.DeputyTerm", "user"),
    ("admin.LogEntry", "user"),
    ("notifications.PushInstallation", "user"),
    ("sales.Notification", "recipient"),
    ("support.Conversation", "user"),
    ("support.Message", "author"),
    ("tenants.SellerProfile", "owner"),
    ("platform_alerts.PlatformAlertSettings", "admin"),
    ("support.SupportTelegramSettings", "admin"),
    ("core.WorkspaceReminder", "assigned_to"),
    ("core.WorkspaceReminder", "created_by"),
}


def deleted_login(user_id):
    return f"{DELETED_PREFIX}{user_id}"


def is_deleted(user):
    return (user.phone_number or "").startswith(DELETED_PREFIX)


def _session_check(admin, actor):
    if admin.token_version != actor.token_version:
        raise PermissionDenied("Sessiya yangilangan. Qayta kiring.")


def _locked_pair(actor, user_id):
    rows = {row.pk: row for row in User.objects.select_for_update().filter(pk__in=[actor.pk, user_id]).order_by("pk")}
    admin, user = rows.get(actor.pk), rows.get(user_id)
    if admin is None or user is None or is_deleted(user):
        raise NotFound("Hisob topilmadi.")
    return admin, user


def _sign_out(user):
    """Every token of the account stops working and every sign-in is closed."""
    invalidate_password_links(user.pk)
    user.token_version += 1
    auth_sessions.close_all(user, AuthSession.END_BY_ADMIN)


# --- Username -------------------------------------------------------------------------


def change_username(*, actor, user_id, values, request):
    """Give the account a new sign-in name. The person signs in again with it everywhere."""
    new = (values.get("username") or "").strip()
    with transaction.atomic():
        admin, user = _locked_pair(actor, user_id)
        verify_admin(admin, values["admin_password"])
        _session_check(admin, actor)
        old = user.username or ""
        if old != (values.get("expected_username") or ""):
            raise ValidationError({"detail": "Hisob o‘zgargan. Ro‘yxatni yangilab, qayta urinib ko‘ring."})
        if user.role == "platform_admin" and user.pk != admin.pk:
            raise ValidationError({"detail": "Boshqa platforma administratorining nomini bu oynadan o‘zgartirib bo‘lmaydi."})
        if not is_valid_username(new):
            raise ValidationError({"username": USERNAME_RULE})
        if new == old:
            raise ValidationError({"username": "Yangi nom hozirgisi bilan bir xil."})
        # Letter case does not matter at sign-in, so "Ali" and "ali" are the same name.
        if User.objects.filter(username__iexact=new).exclude(pk=user.pk).exists():
            raise ValidationError({"username": "Bu nom boshqa hisobga tegishli."})
        user.username = new
        _sign_out(user)
        user.save(update_fields=["username", "token_version"])
        log_platform_action(
            actor=admin,
            action=AuditAction.ACCOUNT_IDENTITY_UPDATE,
            target_model="User",
            target_id=str(user.pk),
            changes={"operation": "username_change", "old_username": old, "new_username": new, "reason": values["reason"]},
            request=request,
            description="Foydalanuvchi nomi (login) administrator tomonidan o‘zgartirildi",
        )
    return user


# --- Deletion -------------------------------------------------------------------------


def _links_to_users():
    for model in apps.get_models():
        for field in model._meta.concrete_fields:
            if field.many_to_one and field.related_model is User:
                yield model, field


def _links_to_employments():
    """Shop records that name one of the account's employments (staff pay), not the account."""
    for model in apps.get_models():
        if model is DeputyTerm:
            continue
        for field in model._meta.concrete_fields:
            if field.many_to_one and field.related_model is Employee:
                yield model, field


def footprint(user):
    """Rows in shops' records that name the account (``{model name: count}``)."""
    found = {}
    for model, field in _links_to_employments():
        count = model._base_manager.filter(**{f"{field.name}__user": user}).count()
        if count:
            name = str(model._meta.verbose_name)
            found[name] = found.get(name, 0) + count
    for model, field in _links_to_users():
        if (model._meta.label, field.name) in PERSONAL:
            continue
        rows = model._base_manager.filter(**{field.name: user})
        if model is AuditLog:
            # The account's own sign-in and password events are not a shop's history.
            rows = rows.filter(tenant__isnull=False)
        count = rows.count()
        if count:
            name = str(model._meta.verbose_name)
            found[name] = found.get(name, 0) + count
    return found


def _owned_shops(user):
    from apps.tenants.models import Tenant

    return list(Tenant.objects.filter(owner=user).order_by("name").values("id", "name", "is_active"))


def preview(user):
    shops = _owned_shops(user)
    trace = footprint(user)
    blocked = ""
    if user.role == "platform_admin":
        blocked = "Platforma administratori hisobini o‘chirib bo‘lmaydi."
    elif shops:
        blocked = "Bu hisob do‘kon egasi. Avval do‘konni boshqa egaga o‘tkazing yoki do‘konni butunlay o‘chiring."
    return {
        "id": user.pk,
        "name": user.get_full_name(),
        "username": user.username or "",
        "phone_number": user.phone_number,
        "role": user.role,
        "owned_shops": shops,
        "memberships": Employee.objects.filter(user=user).count(),
        "footprint": trace,
        "mode": "stub" if trace else "full",
        "blocked": blocked,
        "can_delete": not blocked,
    }


def _personal_rows(user):
    from apps.support.models import Conversation, Message
    from apps.tg_bot.models import TelegramContact

    rows = {User: [user.pk]}
    for model, field in _links_to_users():
        if (model._meta.label, field.name) not in PERSONAL:
            continue
        ids = list(model._base_manager.filter(**{field.name: user}).values_list("pk", flat=True))
        if ids:
            rows.setdefault(model, []).extend(ids)
    conversations = rows.get(Conversation, [])
    if conversations:
        rows.setdefault(Message, []).extend(
            Message.objects.filter(conversation_id__in=conversations).values_list("pk", flat=True)
        )
    contacts = list(TelegramContact.objects.filter(phone_number=user.phone_number).values_list("pk", flat=True))
    if contacts:
        rows[TelegramContact] = contacts
    return {model: sorted(set(ids)) for model, ids in rows.items()}


def write_archive(user, rows, *, actor, reason, mode):
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as stream:
        meta = {
            "ilbi_account_archive": 1,
            "user": {"id": user.pk, "name": user.get_full_name(), "phone_number": user.phone_number, "username": user.username},
            "mode": mode,
            "deleted_at": timezone.now().isoformat(),
            "deleted_by": actor.pk,
            "reason": reason,
        }
        objects = []
        for model in sorted(rows, key=lambda item: item._meta.label):
            objects.extend(json.loads(serializers.serialize("json", model._base_manager.filter(pk__in=rows[model]))))
        stream.write(json.dumps({"meta": meta, "objects": objects}, ensure_ascii=False, default=str).encode())
    content = buffer.getvalue()
    stamp = timezone.now().strftime("%Y%m%d-%H%M%S")
    name = default_storage.save(f"{ARCHIVE_DIR}/hisob-{user.pk}-{stamp}.json.gz", ContentFile(content))
    return {"path": name, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}


def _forget_old_archives():
    try:
        _dirs, names = default_storage.listdir(ARCHIVE_DIR)
    except (FileNotFoundError, NotImplementedError, OSError):
        return
    limit = timezone.now() - timedelta(days=ARCHIVE_DAYS)
    for name in names:
        path = f"{ARCHIVE_DIR}/{name}"
        try:
            if default_storage.get_modified_time(path) < limit:
                default_storage.delete(path)
        except Exception:
            logger.warning("Old account archive could not be removed: %s", name)


def _remove_file(path):
    if not path:
        return
    try:
        default_storage.delete(path)
    except Exception:
        logger.warning("Account photo could not be removed after deletion")


def delete_account(*, actor, user_id, values, request):
    """Delete the account for good (see the module docstring). Returns what was done."""
    from apps.platform_alerts import kinds
    from apps.platform_alerts.services import local_time_text, notify_on_commit
    from apps.support.models import Conversation
    from apps.tenants.models import SellerProfile
    from apps.tg_bot.formatting import escape_html
    from apps.tg_bot.models import TelegramContact

    with transaction.atomic():
        admin, user = _locked_pair(actor, user_id)
        verify_admin(admin, values["admin_password"])
        _session_check(admin, actor)
        if user.pk == admin.pk:
            raise ValidationError({"detail": "O‘z hisobingizni o‘chira olmaysiz."})
        if (values.get("confirm_login") or "").strip() != user.phone_number:
            raise ValidationError({"confirm_login": "Tasdiqlash uchun hisobning login raqamini aynan yozing."})
        info = preview(user)
        if info["blocked"]:
            raise ValidationError({"detail": info["blocked"], "owned_shops": info["owned_shops"]})

        name = user.get_full_name() or user.username or user.phone_number
        phone, username, reason, mode = user.phone_number, user.username or "", values["reason"], info["mode"]
        rows = _personal_rows(user)
        archive = write_archive(user, rows, actor=admin, reason=reason, mode=mode)
        photo = user.avatar.name if user.avatar else ""
        memberships = list(Employee.objects.filter(user=user).values_list("tenant_id", flat=True))

        deputy_service.end_for_user(user, actor=admin, reason="Hisob o‘chirildi")
        _sign_out(user)
        user.save(update_fields=["token_version"])
        TelegramContact.objects.filter(phone_number=phone).delete()
        conversations = Conversation.objects.filter(user=user)
        conversations.delete()
        otp_services.discard_code(phone)
        login_throttle.register_success(phone)

        if mode == "full":
            SellerProfile.objects.filter(owner=user).delete()
            user.delete()
        else:
            now = timezone.now()
            Employee.objects.filter(user=user, is_active=True).update(is_active=False, fired_at=now)
            Employee.objects.filter(user=user, archived_at__isnull=True).update(archived_at=now)
            AuthSession.objects.filter(user=user).delete()
            for model, field in _links_to_users():
                if (model._meta.label, field.name) in {
                    ("notifications.PushInstallation", "user"), ("sales.Notification", "recipient"),
                }:
                    model._base_manager.filter(**{field.name: user}).delete()
            # The name stays: the shop's receipts and reports say who did what.
            user.phone_number = deleted_login(user.pk)
            user.username = None
            user.email = None
            user.contact_phone = None
            user.date_of_birth = None
            user.avatar = None
            user.is_active = False
            user.is_phone_verified = False
            user.profile_completed = False
            user.terms_accepted_ip = None
            user.set_unusable_password()
            user.save()

        AuditLog.objects.create(
            tenant=None,
            actor=admin,
            action=AuditAction.USER_DELETE,
            target_model="User",
            target_id=str(user_id),
            changes={
                "name": name,
                "phone_number": phone,
                "username": username,
                "reason": reason,
                "mode": mode,
                "footprint": info["footprint"],
                "memberships": memberships,
                "archive": archive,
            },
            description=f"Hisob butunlay o‘chirildi: {name}",
            ip_address=_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", "")[:500] if request else "",
        )
        notify_on_commit(
            kinds.SECURITY,
            "🗑 <b>Hisob butunlay o‘chirildi</b>\n"
            f"Hisob: {escape_html(name)} ({escape_html(phone)})\n"
            f"O‘chirdi: {escape_html(admin.get_full_name() or admin.username or str(admin.pk))}\n"
            f"Sabab: {escape_html(reason)}\n"
            + ("To‘liq o‘chirildi\n" if mode == "full" else "Do‘kon tarixi uchun bo‘sh yozuv qoldi\n")
            + f"Vaqt: {local_time_text()}",
        )
        transaction.on_commit(lambda: _remove_file(photo), robust=True)
        transaction.on_commit(_forget_old_archives, robust=True)
    return {"id": user_id, "name": name, "mode": mode, "archive": {"bytes": archive["bytes"], "sha256": archive["sha256"]}}


def deleted_accounts(limit=50):
    rows = AuditLog.objects.filter(action=AuditAction.USER_DELETE).select_related("actor").order_by("-created_at")
    return [
        {
            "id": row.pk,
            "deleted_at": row.created_at,
            "name": (row.changes or {}).get("name", ""),
            "phone_number": (row.changes or {}).get("phone_number", ""),
            "mode": (row.changes or {}).get("mode", ""),
            "reason": (row.changes or {}).get("reason", ""),
            "archive_kept_until": row.created_at + timedelta(days=ARCHIVE_DAYS),
            "by": (row.actor.get_full_name() or row.actor.username) if row.actor else "",
        }
        for row in rows[:limit]
    ]


def _ip(request):
    if request is None:
        return None
    from apps.core.utils.client_ip import stored_client_ip

    return stored_client_ip(request)
