"""Ulgurji 2: the shop's cheapest wholesale price (``ProductVariant.price_min`` since v2.2.0).

Only a person with ``catalog.view_wholesale2`` sees it, sets it or sells at it; the owner and the
deputy always may. Everyone else gets "0.00" in its place (installed phone apps parse the field)
and never learns a value, and what they send for it is ignored, so an older app that sends back
the "0" it was shown changes nothing.
"""

from decimal import Decimal

PERMISSION = "catalog.view_wholesale2"
HIDDEN = "0.00"
FIELD = "price_min"


def user_may(user, tenant, employee=None) -> bool:
    from apps.accounts.services.permission_service import PermissionService

    if user is None or not getattr(user, "is_authenticated", False):
        return False
    return PermissionService.has_permission(user, PERMISSION, tenant=tenant, employee=employee)


def can_see(request) -> bool:
    """Whether this request's person may see Ulgurji 2 in the shop it works in (one lookup per request)."""
    if request is None:
        return False
    cache = getattr(request, "_wholesale2_permission_cache", None)
    if cache is None:
        cache = request._wholesale2_permission_cache = {}
    tenant = getattr(request, "tenant", None)
    employee = getattr(request, "employee", None)
    key = (getattr(request.user, "pk", None), getattr(tenant, "pk", None), getattr(employee, "pk", None))
    if key not in cache:
        cache[key] = user_may(request.user, tenant, employee)
    return cache[key]


def drop_unless_allowed(data, request, fields=(FIELD,)):
    """``data`` without the Ulgurji 2 fields when this person may not set them (a copy; ``data`` stays)."""
    if can_see(request):
        return data
    return {key: value for key, value in dict(data).items() if key not in fields}


def is_set(value) -> bool:
    return value is not None and Decimal(value) > 0
