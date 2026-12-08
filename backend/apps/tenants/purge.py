"""Deleting a shop for good. Platform administrator only.

Pausing a shop (``apps.tenants.pause``) keeps everything. This removes the shop
and every row that belongs to it, after these locks:

* the shop must already be paused, the administrator types their password,
  the shop's exact name and a reason;
* if another shop's records point at this shop (B2B sales, transfers between
  shops), nothing is deleted: their history must not break;
* before anything is removed, all rows are written to a compressed archive on
  the server (``.ochirilgan-dokonlar/`` in media storage, never served over the
  web, kept for ``ARCHIVE_DAYS`` days), and its checksum goes to the audit log;
* everything happens in one transaction. PostgreSQL checks the foreign keys
  when it commits, so if anything still points at a removed row the whole
  deletion is rolled back and nothing is lost.

Accounts are people, not shop data: they stay. Everyone who worked in the shop
is signed out, and an account left with no shop at all can no longer sign in.
"""

import gzip
import hashlib
import io
import json
import logging
from collections import defaultdict
from datetime import timedelta

from django.apps import apps
from django.core import serializers
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import connection, models, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import Employee, User
from apps.accounts.models.session_model import AuthSession
from apps.core.models import AuditAction, AuditLog
from apps.tenants.models import Tenant

logger = logging.getLogger(__name__)

ARCHIVE_DIR = ".ochirilgan-dokonlar"
ARCHIVE_DAYS = 30
CHUNK = 2000

# Links marked SET_NULL are unlinked (support conversations keep their history with no shop).
# Rows that only exist because of the shop even though their link says SET_NULL.
DELETE_ANYWAY = {("core", "auditlog")}

NOT_PAUSED = "Avval do‘konni to‘xtating (pauza), keyin o‘chiring."
NAME_MISMATCH = "Do‘kon nomi mos kelmadi. Nomni aynan ro‘yxatdagidek yozing."


class PurgeBlocked(ValidationError):
    pass


def _relations():
    """For every model: the foreign keys that point at it, from every model."""
    refs = defaultdict(list)
    for model in apps.get_models(include_auto_created=True):
        if model._meta.proxy or not model._meta.managed:
            continue
        for field in model._meta.concrete_fields:
            if field.is_relation and (field.many_to_one or field.one_to_one):
                refs[field.remote_field.model._meta.concrete_model].append((model, field))
    return refs


def _deletes(model, field):
    """Does removing the target remove the row (CASCADE, PROTECT, RESTRICT)?"""
    if (model._meta.app_label, model._meta.model_name) in DELETE_ANYWAY:
        return True
    rule = field.remote_field.on_delete
    return rule in (models.CASCADE, models.PROTECT, models.RESTRICT)


def _chunks(values):
    values = sorted(values)
    for start in range(0, len(values), CHUNK):
        yield values[start:start + CHUNK]


def plan(tenant):
    """Every row that goes with the shop, rows to unlink, and other shops' rows in the way."""
    refs = _relations()
    rows = defaultdict(set)
    rows[Tenant].add(tenant.pk)
    frontier = {Tenant: {tenant.pk}}
    unlink = defaultdict(set)  # (model, field) -> pks of rows outside the shop to set to NULL
    while frontier:
        found = defaultdict(set)
        for target, pks in frontier.items():
            for model, field in refs.get(target, ()):
                for chunk in _chunks(pks):
                    ids = set(
                        model._base_manager.filter(**{f"{field.attname}__in": chunk}).values_list("pk", flat=True)
                    )
                    if not ids:
                        continue
                    if _deletes(model, field):
                        new = ids - rows[model]
                        if new:
                            rows[model] |= new
                            found[model] |= new
                    else:
                        unlink[(model, field)] |= ids
        frontier = found
    # A row being deleted anyway needs no unlinking.
    unlink = {key: ids - rows.get(key[0], set()) for key, ids in unlink.items()}
    unlink = {key: ids for key, ids in unlink.items() if ids}

    foreign = defaultdict(int)
    for model, ids in rows.items():
        if model is Tenant:
            continue
        tenant_field = next(
            (f for f in model._meta.concrete_fields if f.is_relation and f.remote_field.model is Tenant
             and f.name == "tenant"),
            None,
        )
        if tenant_field is None:
            continue
        for chunk in _chunks(ids):
            other = model._base_manager.filter(pk__in=chunk).exclude(tenant_id=tenant.pk)
            if (model._meta.app_label, model._meta.model_name) in DELETE_ANYWAY:
                other = other.exclude(tenant__isnull=True)
            count = other.count()
            if count:
                foreign[str(model._meta.verbose_name)] += count
    return {"rows": rows, "unlink": unlink, "foreign": dict(foreign)}


def counts(rows):
    return {
        model._meta.label: len(ids)
        for model, ids in sorted(rows.items(), key=lambda item: item[0]._meta.label)
        if ids and not model._meta.auto_created
    }


def _summary_counts(rows):
    by_label = counts(rows)
    keys = {
        "sales.Sale": "sotuvlar",
        "catalog.Product": "tovarlar",
        "sales.Counterparty": "mijozlar",
        "accounts.Employee": "xodimlar",
        "inventory.StockMovement": "ombor_harakatlari",
        "inventory.WarehouseDocument": "ombor_hujjatlari",
        "cashbox.CashShift": "smenalar",
    }
    return {name: by_label.get(label, 0) for label, name in keys.items()}


def write_archive(tenant, rows, *, actor, reason):
    """All rows as Django fixtures in one gzip file; returns where it is and its checksum."""
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as stream:
        meta = {
            "ilbi_tenant_archive": 1,
            "tenant": {"id": tenant.pk, "name": tenant.name, "public_code": tenant.public_code},
            "owner_id": tenant.owner_id,
            "deleted_at": timezone.now().isoformat(),
            "deleted_by": actor.pk,
            "reason": reason,
            "counts": counts(rows),
        }
        stream.write(b'{"meta": ' + json.dumps(meta, ensure_ascii=False).encode() + b', "objects": [')
        first = True
        for model in sorted(rows, key=lambda item: item._meta.label):
            for chunk in _chunks(rows[model]):
                data = json.loads(serializers.serialize("json", model._base_manager.filter(pk__in=chunk)))
                for item in data:
                    stream.write((b"" if first else b",\n") + json.dumps(item, ensure_ascii=False).encode())
                    first = False
        stream.write(b"]}")
    content = buffer.getvalue()
    stamp = timezone.now().strftime("%Y%m%d-%H%M%S")
    name = default_storage.save(f"{ARCHIVE_DIR}/{tenant.public_code}-{tenant.pk}-{stamp}.json.gz", ContentFile(content))
    return {"path": name, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}


def _media_files(rows):
    files = []
    for model, ids in rows.items():
        fields = [f for f in model._meta.concrete_fields if isinstance(f, models.FileField)]
        if not fields:
            continue
        for chunk in _chunks(ids):
            for values in model._base_manager.filter(pk__in=chunk).values_list(*[f.attname for f in fields]):
                files.extend(value for value in values if value)
    return files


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
            logger.warning("Old shop archive could not be removed: %s", name)


def _remove_files(paths):
    for path in paths:
        try:
            default_storage.delete(path)
        except Exception:
            logger.warning("Shop file could not be removed after deletion")


def preview(tenant):
    """What deleting would remove, for the confirmation dialog."""
    result = plan(tenant)
    people = Employee.objects.filter(tenant=tenant).values("user_id").distinct().count()
    return {
        "id": tenant.pk,
        "name": tenant.name,
        "public_code": tenant.public_code,
        "is_active": tenant.is_active,
        "counts": _summary_counts(result["rows"]),
        "rows_total": sum(len(ids) for ids in result["rows"].values()),
        "people": people,
        "blocked_by": result["foreign"],
        "can_delete": not tenant.is_active and not result["foreign"],
    }


def purge(tenant_id, *, actor, confirm_name, reason, request=None):
    """Remove the shop. The caller has checked the administrator's password."""
    from apps.accounts.services import auth_sessions
    from apps.accounts.services.password_reset_service import invalidate_password_links
    from apps.platform_alerts import kinds
    from apps.platform_alerts.services import local_time_text, notify_on_commit
    from apps.tg_bot.formatting import escape_html

    with transaction.atomic():
        tenant = Tenant.objects.select_for_update().select_related("owner").get(pk=tenant_id)
        if tenant.is_active:
            raise ValidationError({"detail": NOT_PAUSED})
        if (confirm_name or "").strip() != tenant.name.strip():
            raise ValidationError({"confirm_name": NAME_MISMATCH})
        result = plan(tenant)
        if result["foreign"]:
            listed = ", ".join(f"{name}: {count}" for name, count in sorted(result["foreign"].items()))
            raise PurgeBlocked({
                "detail": (
                    "Boshqa do‘konlarning yozuvlari bu do‘konga bog‘langan (" + listed + "). "
                    "Ularning tarixi buzilmasligi uchun do‘kon o‘chirilmadi; uni to‘xtatilgan holda qoldiring."
                ),
                "blocked_by": result["foreign"],
            })
        rows = result["rows"]
        name, code = tenant.name, tenant.public_code
        owner = tenant.owner
        people = set(Employee.objects.filter(tenant=tenant).values_list("user_id", flat=True)) | {tenant.owner_id}
        archive = write_archive(tenant, rows, actor=actor, reason=reason)
        files = _media_files(rows)
        summary = _summary_counts(rows)
        total = sum(len(ids) for ids in rows.values())

        for (model, field), ids in result["unlink"].items():
            for chunk in _chunks(ids):
                model._base_manager.filter(pk__in=chunk).update(**{field.attname: None})
        # Raw deletes: the shop's own guards (immutable logs, protected links) are
        # exactly what this operation is allowed to override. Foreign keys are
        # still checked by PostgreSQL at commit.
        for model in sorted(rows, key=lambda item: item._meta.label):
            for chunk in _chunks(rows[model]):
                queryset = model._base_manager.filter(pk__in=chunk)
                queryset._raw_delete(queryset.db)

        # Check every foreign key now, not at commit: a row still pointing at a
        # removed one raises here and the whole deletion is rolled back.
        if connection.vendor == "postgresql":
            with connection.cursor() as cursor:
                cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")

        # Everyone who worked here signs in again; an account left with no shop cannot.
        signed_out = 0
        for user in User.objects.select_for_update().filter(pk__in=people - {None}).exclude(role="platform_admin"):
            fields = ["token_version"]
            user.token_version += 1
            if not Employee.objects.filter(user=user, is_active=True).exists():
                invalidate_password_links(user.pk)
                user.set_unusable_password()
                fields.append("password")
            user.save(update_fields=fields)
            auth_sessions.close_all(user, AuthSession.END_BY_ADMIN)
            signed_out += 1

        AuditLog.objects.create(
            tenant=None,
            actor=actor,
            action=AuditAction.TENANT_DELETE,
            target_model="Tenant",
            target_id=str(tenant_id),
            changes={
                "name": name,
                "public_code": code,
                "owner_id": owner.pk if owner else None,
                "owner": (owner.get_full_name() or owner.phone_number) if owner else "",
                "reason": reason,
                "rows": total,
                "counts": summary,
                "archive": archive,
                "signed_out": signed_out,
            },
            description=f"Do‘kon butunlay o‘chirildi: {name} ({code})",
            ip_address=_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", "")[:500] if request else "",
        )
        notify_on_commit(
            kinds.SECURITY,
            "🗑 <b>Do‘kon butunlay o‘chirildi</b>\n"
            f"Do‘kon: {escape_html(name)} ({escape_html(code)})\n"
            f"Egasi: {escape_html((owner.get_full_name() or owner.phone_number) if owner else '—')}\n"
            f"O‘chirdi: {escape_html(actor.get_full_name() or actor.username or str(actor.pk))}\n"
            f"Sabab: {escape_html(reason)}\n"
            f"Yozuvlar: {total}, arxiv: {archive['bytes'] // 1024} KB\n"
            f"Vaqt: {local_time_text()}",
        )
        transaction.on_commit(lambda: _remove_files(files), robust=True)
        transaction.on_commit(_forget_old_archives, robust=True)
    return {"id": tenant_id, "name": name, "public_code": code, "rows": total, "counts": summary,
            "archive": {"bytes": archive["bytes"], "sha256": archive["sha256"]}, "signed_out": signed_out}


def _ip(request):
    if request is None:
        return None
    from apps.core.utils.client_ip import stored_client_ip

    return stored_client_ip(request)


def deleted_shops(limit=50):
    """The latest deletions, for the administrator's page."""
    rows = AuditLog.objects.filter(action=AuditAction.TENANT_DELETE).select_related("actor").order_by("-created_at")
    return [
        {
            "id": row.pk,
            "deleted_at": row.created_at,
            "name": (row.changes or {}).get("name", ""),
            "public_code": (row.changes or {}).get("public_code", ""),
            "owner": (row.changes or {}).get("owner", ""),
            "reason": (row.changes or {}).get("reason", ""),
            "rows": (row.changes or {}).get("rows", 0),
            "archive_bytes": ((row.changes or {}).get("archive") or {}).get("bytes"),
            "archive_kept_until": row.created_at + timedelta(days=ARCHIVE_DAYS),
            "by": (row.actor.get_full_name() or row.actor.username) if row.actor else "",
        }
        for row in rows[:limit]
    ]
