"""O‘rinbosar (deputy): a shop employee who may do everything the owner does, in the owner's name.

Rules (owner's request, 2026-12-08):

* Only the shop's current owner appoints a deputy, after typing their own
  password. The owner or the platform administrator ends the appointment.
* A deputy has every right the owner has in that one shop: all permissions,
  hiring and firing ordinary staff, setting their permissions, exports, the
  audit log, the shop's settings.
* What stays with the owner: appointing or removing deputies, the owner's own
  account and seat, ownership transfer, pausing the shop and the owner's legal
  (seller) profile. A deputy never manages another deputy or the owner.
* Everything a deputy does is shown as "<owner's name> nomidan <deputy>":
  the audit log stores it with the row, receipts store it in the receipt, and
  other lists work it out from the deputy's terms (``DeputyTerm``).
* Firing, archiving or blocking the deputy, or a change of owner, ends the term.
"""

import contextvars

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.accounts.models import DeputyTerm, Employee
from apps.core.models import AuditAction

NOT_OWNER = "O‘rinbosarni faqat do‘kon egasi tayinlaydi."
PAROL_NOTOGRI = "Parol noto‘g‘ri."


def person_name(user):
    """The name people know: first and last name, else the login, else the phone number."""
    if user is None:
        return ""
    return (user.get_full_name() or user.username or user.phone_number or "").strip()


# --- who acts as the owner -------------------------------------------------


def _membership(user, tenant, employee=None):
    tenant_id = getattr(tenant, "pk", tenant)
    if employee is not None and employee.user_id == user.pk and employee.tenant_id == tenant_id:
        return employee
    if tenant_id is None:
        return None
    return Employee.objects.filter(user=user, tenant_id=tenant_id, is_active=True).first()


def is_current_owner(user, tenant, employee=None):
    """The shop's owner, still holding the owner's seat in it."""
    if user is None or not getattr(user, "is_authenticated", False) or user.role != "owner" or tenant is None:
        return False
    owner_id = getattr(tenant, "owner_id", None)
    if owner_id is None:
        from apps.tenants.models import Tenant

        owner_id = Tenant.objects.filter(pk=tenant).values_list("owner_id", flat=True).first()
    if owner_id != user.pk:
        return False
    membership = _membership(user, tenant, employee)
    return bool(membership and membership.is_active and membership.is_owner)


def open_term(employee):
    """The deputy appointment that is running now for this membership, or None."""
    if employee is None or employee.pk is None:
        return None
    cached = getattr(employee, "_deputy_term", False)
    if cached is not False:
        return cached
    term = None
    if employee.is_active and not employee.is_owner and employee.archived_at is None:
        term = DeputyTerm.objects.filter(employee=employee, ended_at__isnull=True).select_related("owner").first()
    employee._deputy_term = term
    return term


def is_deputy(user, tenant, employee=None):
    if user is None or not getattr(user, "is_authenticated", False) or user.role != "staff" or not user.is_active:
        return False
    membership = _membership(user, tenant, employee)
    return bool(membership and membership.is_active and open_term(membership))


def acts_as_owner(user, tenant, employee=None):
    """True for the shop's owner and for the shop's deputy."""
    return is_current_owner(user, tenant, employee) or is_deputy(user, tenant, employee)


def employee_is_deputy(employee):
    return bool(open_term(employee))


# --- appointing ------------------------------------------------------------


def _audit(*, action, actor, employee, changes, request):
    from apps.core.services.audit_service import AuditService

    AuditService.log(
        action=action, actor=actor, tenant=employee.tenant, target_model="Employee",
        target_id=str(employee.pk), changes=changes, request=request,
        description=f"O‘rinbosar: {person_name(employee.user)}",
    )


@transaction.atomic
def appoint(*, employee, actor, password, request=None):
    employee = Employee.objects.select_for_update().select_related("tenant", "user").get(pk=employee.pk)
    tenant = employee.tenant
    if not is_current_owner(actor, tenant) or not tenant.is_active:
        raise PermissionDenied(NOT_OWNER)
    if not isinstance(password, str) or not password or not actor.check_password(password):
        raise ValidationError({"password": PAROL_NOTOGRI})
    user = employee.user
    if employee.is_owner or user.role != "staff":
        raise ValidationError({"detail": "Faqat do‘kon xodimini o‘rinbosar qilish mumkin."})
    if not employee.is_active or employee.archived_at is not None or not user.is_active:
        raise ValidationError({"detail": "Faol bo‘lmagan yoki bloklangan xodim o‘rinbosar bo‘la olmaydi."})
    if not user.has_usable_password():
        raise ValidationError({"detail": "Xodim avval o‘z parolini o‘rnatib, tizimga kirishi kerak."})
    if open_term(employee):
        raise ValidationError({"detail": "Bu xodim allaqachon o‘rinbosar."})
    term = DeputyTerm.objects.create(
        tenant=tenant, employee=employee, user=user, owner=actor, owner_name=person_name(actor),
        started_by=actor,
    )
    employee._deputy_term = term
    # New rights take effect on the next request; the token itself carries no role.
    _audit(
        action=AuditAction.DEPUTY_APPOINT, actor=actor, employee=employee, request=request,
        changes={"deputy": person_name(user), "owner": term.owner_name, "term": term.pk},
    )
    forget_cache()
    return term


def _close(term, *, actor, reason):
    term.ended_at = timezone.now()
    term.ended_by = actor if getattr(actor, "pk", None) else None
    term.end_reason = (reason or "")[:200]
    term.save(update_fields=["ended_at", "ended_by", "end_reason"])


@transaction.atomic
def revoke(*, employee, actor, reason="", request=None):
    employee = Employee.objects.select_for_update().select_related("tenant", "user").get(pk=employee.pk)
    if actor.role != "platform_admin" and not is_current_owner(actor, employee.tenant):
        raise PermissionDenied("O‘rinbosarlikni faqat do‘kon egasi tugatadi.")
    term = DeputyTerm.objects.select_for_update().filter(employee=employee, ended_at__isnull=True).first()
    if term is None:
        raise ValidationError({"detail": "Bu xodim o‘rinbosar emas."})
    _close(term, actor=actor, reason=reason or "Ega tomonidan tugatildi")
    employee._deputy_term = None
    _audit(
        action=AuditAction.DEPUTY_REVOKE, actor=actor, employee=employee, request=request,
        changes={"deputy": person_name(employee.user), "owner": term.owner_name, "term": term.pk, "reason": reason},
    )
    forget_cache()
    return term


def end_for_employee(employee, *, actor=None, reason, request=None):
    """Firing, archiving or blocking a deputy ends the appointment; call inside the caller's transaction."""
    ended = 0
    for term in DeputyTerm.objects.select_for_update().filter(employee=employee, ended_at__isnull=True):
        _close(term, actor=actor, reason=reason)
        ended += 1
        _audit(
            action=AuditAction.DEPUTY_REVOKE, actor=actor, employee=employee, request=request,
            changes={"deputy": person_name(employee.user), "owner": term.owner_name, "term": term.pk, "reason": reason},
        )
    if ended:
        employee._deputy_term = None
        forget_cache()
    return ended


def end_for_user(user, *, actor=None, reason, request=None):
    for employee in Employee.objects.filter(user=user, deputy_terms__ended_at__isnull=True).distinct():
        end_for_employee(employee, actor=actor, reason=reason, request=request)


def end_for_tenant(tenant, *, actor=None, reason, request=None):
    """A new owner chooses their own deputies."""
    for employee in Employee.objects.filter(tenant=tenant, deputy_terms__ended_at__isnull=True).distinct():
        end_for_employee(employee, actor=actor, reason=reason, request=request)


# --- "<owner> nomidan <deputy>" --------------------------------------------

# Within one request every list asks about the same few people; the terms of a
# shop are loaded once. Outside a request (Celery, scripts) nothing is cached.
_terms_cache = contextvars.ContextVar("deputy_terms_cache", default=None)


def start_cache(*args, **kwargs):
    _terms_cache.set({})


def forget_cache(*args, **kwargs):
    if _terms_cache.get() is not None:
        _terms_cache.set({})


def stop_cache(*args, **kwargs):
    _terms_cache.set(None)


def _terms(tenant_id):
    cache = _terms_cache.get()
    if cache is not None and tenant_id in cache:
        return cache[tenant_id]
    rows = {}
    for term in DeputyTerm.objects.filter(tenant_id=tenant_id).select_related("owner").order_by("started_at", "pk"):
        rows.setdefault(term.user_id, []).append(term)
    if cache is not None:
        cache[tenant_id] = rows
    return rows


def term_at(user, tenant_id, at=None):
    """The deputy term covering ``at`` (default: the open one, else the latest)."""
    user_id = getattr(user, "pk", user)
    tenant_id = getattr(tenant_id, "pk", tenant_id)
    if user_id is None or tenant_id is None:
        return None
    terms = _terms(tenant_id).get(user_id)
    if not terms:
        return None
    if at is None:
        return next((term for term in reversed(terms) if term.ended_at is None), None)
    for term in reversed(terms):
        if term.started_at <= at and (term.ended_at is None or at < term.ended_at):
            return term
    return None


def owner_label(term):
    """The owner's name, as it reads now, or as it was written when the term began."""
    return person_name(term.owner) or term.owner_name


def acting_name(user, tenant_id, at=None, *, fallback="—"):
    """"Abdulxadiy Obidov nomidan Ali Valiyev" for a deputy, the plain name for everybody else."""
    if user is None:
        return fallback
    name = person_name(user) or fallback
    term = term_at(user, tenant_id, at)
    return f"{owner_label(term)} nomidan {name}" if term else name


def on_behalf_record(user, tenant):
    """What the audit log keeps with an action a deputy took: the proof of whose name was used."""
    if user is None or getattr(user, "role", None) != "staff" or tenant is None:
        return None
    term = DeputyTerm.objects.filter(
        tenant_id=getattr(tenant, "pk", tenant), user_id=user.pk, ended_at__isnull=True,
    ).select_related("owner").first()
    if term is None:
        return None
    return {"owner_id": term.owner_id, "owner": owner_label(term), "deputy": person_name(user), "term": term.pk}


def audit_actor_name(row):
    """How an audit row names who did it."""
    if row.actor is None:
        return "Tizim"
    stored = (row.changes or {}).get("nomidan") if isinstance(row.changes, dict) else None
    if isinstance(stored, dict) and stored.get("owner"):
        return f"{stored['owner']} nomidan {stored.get('deputy') or person_name(row.actor)}"
    return person_name(row.actor) or "Tizim"
