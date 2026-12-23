"""
Malformed input is the sender's mistake, never the server's (audit BUG-01..07).

Every route is called with methods it does not serve, with JSON bodies that
are not objects and with junk in each query parameter its module reads. Any
5xx answer fails the test and names the request, so a new endpoint is covered
the moment it is added to the URL configuration. So does any JSON error answer
without a ``detail`` sentence and a ``code`` (audit CODE-04, ``api/exceptions.py``).
"""
import inspect
import json
import re
from decimal import Decimal

import pytest
from django.urls import get_resolver
from rest_framework.test import APIClient
from rest_framework.throttling import SimpleRateThrottle

from apps.core.models import WorkspaceReminder
from tests.factories import (
    CategoryFactory,
    CounterpartyFactory,
    EmployeeFactory,
    OwnerFactory,
    PlatformAdminFactory,
    ProductFactory,
    ProductVariantFactory,
    SaleFactory,
    SaleItemFactory,
    StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db

METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
NON_OBJECT_BODIES = ("[]", "[1, 2]", '"text"', "7", "null", "true")
# Each value has broken a filter before: not a number, out of range, a digit
# int() rejects, an impossible date, days at the ends of the calendar, an empty flag, non-finite decimals.
JUNK_QUERY_VALUES = ("abc", "-1", "99999999999999999999999", "²", "2024-13-45", "0001-01-01", "9999-12-31", "", "1e400", "NaN")
MISSING_ID = 999999999
OVERSIZED_ID = 99999999999999999999999
_PARAMETER = re.compile(r"<(?:(\w+):)?(\w+)>")
_ERROR_CODE = re.compile(r"[a-z][a-z0-9_]*")
_QUERY_NAME = re.compile(r"""(?:query_params|GET)(?:\.get|\.getlist)?\(?\[?["'](\w+)["']""")


def _routes(patterns=None, prefix=""):
    for pattern in patterns if patterns is not None else get_resolver().url_patterns:
        route = prefix + str(pattern.pattern)
        if hasattr(pattern, "url_patterns"):
            yield from _routes(pattern.url_patterns, route)
        elif not (route.startswith(("^", "admin/")) or "(?P" in route):
            yield route, pattern.callback


def _url(route, object_id):
    def value(match):
        converter = match.group(1) or "str"
        if converter == "int":
            return str(object_id)
        if converter == "uuid":
            return "00000000-0000-4000-8000-000000000000"
        return "abc"
    return "/" + _PARAMETER.sub(value, route)


def _query_names(callback):
    """Query parameters read by the view itself, its project bases and its module's helpers."""
    view = getattr(callback, "cls", None) or getattr(callback, "view_class", None) or callback
    module = inspect.getmodule(view)
    readers = [base for base in getattr(view, "__mro__", (view,)) if base.__module__.startswith(("api.", "apps."))]
    readers += [
        helper for helper in vars(module).values()
        if inspect.isfunction(helper) and helper.__module__ == module.__name__
    ]
    names = set()
    for reader in readers:
        try:
            names.update(_QUERY_NAME.findall(inspect.getsource(reader)))
        except (OSError, TypeError):
            continue
    return sorted(names)


@pytest.fixture
def api(monkeypatch):
    """Clients for every role around one small shop, with limits and the network off."""
    monkeypatch.setattr(SimpleRateThrottle, "allow_request", lambda self, request, view: True)
    import requests

    def offline(*args, **kwargs):
        raise requests.exceptions.ConnectionError("no network in tests")

    monkeypatch.setattr(requests.sessions.Session, "request", offline)

    admin = PlatformAdminFactory()
    owner = OwnerFactory()
    tenant = TenantFactory(owner=owner)
    EmployeeFactory(user=owner, tenant=tenant, is_owner=True, is_active=True, position="Owner", hired_by=admin)
    staff = StaffFactory()
    EmployeeFactory(user=staff, tenant=tenant, is_owner=False, is_active=True, position="Sotuvchi", hired_by=owner)
    category = CategoryFactory(tenant=tenant)
    variant = ProductVariantFactory(product=ProductFactory(category=category))
    counterparty = CounterpartyFactory(tenant=tenant)
    sale = SaleFactory(tenant=tenant, sold_by=owner, total_amount=Decimal("10000"))
    item = SaleItemFactory(sale=sale, product_variant=variant)

    class Api:
        ids = sorted({
            tenant.id, category.id, variant.product_id, variant.id, counterparty.id, sale.id, item.id,
            owner.id, staff.id, admin.id,
        })
        failures = []

        def __init__(self):
            self.clients = {}
            for role, user in (("owner", owner), ("admin", admin), ("staff", staff), ("anon", None)):
                client = APIClient(raise_request_exception=False)
                if user is not None:
                    client.force_authenticate(user)
                self.clients[role] = client

        def call(self, role, method, url, *, query=None, raw_body=None):
            headers = {"HTTP_X_TENANT_ID": str(tenant.id)} if role in ("owner", "staff") else {}
            client = self.clients[role]
            if method == "GET":
                response = client.get(url, query or {}, **headers)
            else:
                response = client.generic(
                    method, url, raw_body if raw_body is not None else "{}", content_type="application/json", **headers
                )
            request = f"{response.status_code} {role} {method} {url} query={query!r} body={raw_body!r}"
            if response.status_code >= 500:
                self.failures.append(request)
            elif response.status_code >= 400 and "json" in response.get("Content-Type", ""):
                body = response.json()
                if not (
                    isinstance(body, dict)
                    and isinstance(body.get("detail"), str)
                    and body["detail"].strip()
                    and isinstance(body.get("code"), str)
                    and _ERROR_CODE.fullmatch(body["code"])
                ):
                    self.failures.append(f"{request} -> error answer without detail and code: {body!r}"[:400])
            return response

        def assert_clean(self):
            assert not self.failures, (
                f"{len(self.failures)} server errors or misshapen error answers:\n" + "\n".join(self.failures[:40])
            )

    Api.failures = []
    return Api()


def test_every_route_answers_every_method_without_a_server_error(api):
    for route, _ in _routes():
        has_parameters = bool(_PARAMETER.search(route))
        real = [_url(route, object_id) for object_id in api.ids] if has_parameters else [_url(route, 0)]
        junk = [_url(route, MISSING_ID), _url(route, OVERSIZED_ID)] if has_parameters else []
        for role in ("owner", "admin", "staff", "anon"):
            # Only the owner walks every existing object; the other roles
            # need one of them to prove the method handling.
            for url in dict.fromkeys((real if role == "owner" else real[:1]) + junk):
                for method in METHODS:
                    if method == "DELETE" and role != "anon" and url in real and has_parameters:
                        continue  # keep the fixture objects for the remaining calls
                    api.call(role, method, url)

    api.assert_clean()


def test_non_object_json_bodies_are_client_errors(api):
    for route, _ in _routes():
        url = _url(route, api.ids[0])
        for role in ("owner", "admin"):
            for method in ("POST", "PUT", "PATCH"):
                for body in NON_OBJECT_BODIES:
                    api.call(role, method, url, raw_body=body)

    api.assert_clean()


def test_junk_query_values_are_client_errors(api):
    for route, callback in _routes():
        url = _url(route, api.ids[0])
        names = _query_names(callback)
        # A role that is refused outright never reaches the filter code.
        roles = [role for role in ("owner", "admin") if names and api.call(role, "GET", url).status_code not in (401, 403)]
        for name in names:
            for role in roles:
                for value in JUNK_QUERY_VALUES:
                    api.call(role, "GET", url, query={name: value})

    api.assert_clean()


@pytest.mark.parametrize("body", NON_OBJECT_BODIES)
def test_non_object_body_is_reported_as_a_parse_error(api, body):
    response = api.call("owner", "POST", "/api/v1/catalog/categories/", raw_body=body)

    assert response.status_code == 400
    assert "JSON obyekt" in json.dumps(response.json(), ensure_ascii=False)


def test_nul_in_a_query_string_is_refused_before_the_view(api):
    for url in ("/api/v1/catalog/products/", "/api/v1/sales/", "/api/v1/audit/logs/"):
        response = api.call("owner", "GET", url, query={"search": "a\x00b"})
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "validation_error"
    api.assert_clean()


def test_unsupported_method_is_405_for_members_and_strangers(api):
    assert api.call("owner", "DELETE", "/api/v1/sales/").status_code == 405
    assert api.call("owner", "PUT", "/api/v1/cashbox/expenses/").status_code == 405
    assert api.call("anon", "PATCH", "/api/v1/catalog/products/").status_code in (401, 403, 405)
    guest_media = "/api/v1/support/guest/00000000-0000-4000-8000-000000000000/messages/1/voice/"
    assert api.call("anon", "POST", guest_media).status_code == 405


def test_malformed_filters_name_the_offending_field(api):
    for query, field in (
        ({"tenant_id": "abc"}, "tenant_id"),
        ({"actor": "x"}, "actor"),
        ({"start_date": "2024-13-45"}, "start_date"),
        ({"end_date": "yesterday"}, "end_date"),
    ):
        response = api.call("admin", "GET", "/api/v1/audit/logs/", query=query)
        assert response.status_code == 400, query
        assert field in response.json(), query

    assert api.call("admin", "GET", "/api/v1/audit/logs/", query={"start_date": "2024-01-31"}).status_code == 200
    assert api.call("owner", "GET", "/api/v1/sales/", query={"b2b_only": ""}).status_code == 200
    assert api.call("owner", "GET", "/api/v1/cashbox/reports/", query={"search": "²"}).status_code == 200
    assert api.call("admin", "GET", "/api/v1/tenants/current/", query={"tenant_id": "abc"}).status_code == 400
    assert api.call("admin", "GET", "/api/v1/tenants/current/transfer-targets/").json() == []
    for action in ("test-telegram", "send-report-now", "send-low-stock-report-now"):
        response = api.call("admin", "POST", f"/api/v1/tenants/current/{action}/", raw_body='{"tenant_id": ["x"]}')
        assert response.status_code == 400, action


def test_a_reminder_for_an_impossible_day_is_refused_and_not_saved(tenant, owner):
    client = APIClient()
    client.force_authenticate(owner)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    response = client.post("/api/v1/workspace/reminders/", {"title": "x", "due_at": "0001-01-01"}, format="json")
    assert response.status_code == 400
    assert response.json()["detail"] == "Sana ruxsat etilgan oraliqdan tashqarida."
    assert not WorkspaceReminder.objects.exists()


def test_a_variant_id_that_only_looks_like_a_number_is_a_bad_request(tenant, owner):
    product = ProductVariantFactory(tenant=tenant, product__tenant=tenant, product__category__tenant=tenant).product
    client = APIClient()
    client.force_authenticate(owner)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    response = client.patch(f"/api/v1/catalog/products/{product.pk}/", {"variant_id": "²"}, format="json")
    assert response.status_code == 400
