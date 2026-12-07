import pytest
from rest_framework.test import APIClient

from apps.core.models import AuditAction, AuditLog
from apps.inventory.models import Supplier
from apps.permissions.models import Permission
from tests.factories import EmployeeFactory, ProductVariantFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

URL = "/api/v1/inventory/supplier-directory/"


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        # Transactional tests elsewhere may flush seeded rows; recreate the one needed.
        permission, _ = Permission.objects.get_or_create(
            category=category, codename=codename, defaults={"name": codename}
        )
        employee.permissions.add(permission)
    return user


@pytest.fixture
def client_for():
    def make(user):
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    return make


def test_owner_creates_a_card_and_the_name_is_unique_ignoring_case(client_for, tenant):
    client = client_for(tenant.owner)
    response = client.post(
        URL,
        {
            "name": "  Baraka   Savdo ",
            "phone_number": "+998 90 123-45-67",
            "tax_id": "301234567",
            "legal_name": "Baraka MChJ",
        },
        format="json",
    )
    assert response.status_code == 201, response.data
    assert response.data["name"] == "Baraka Savdo"
    assert response.data["tax_id"] == "301234567"

    duplicate = client.post(URL, {"name": "baraka savdo"}, format="json")
    assert duplicate.status_code == 400
    assert "name" in duplicate.data
    assert AuditLog.objects.filter(tenant=tenant, action=AuditAction.SUPPLIER_CHANGE).count() == 1


@pytest.mark.parametrize(
    "payload, field",
    [
        ({"name": ""}, "name"),
        ({"name": "A", "tax_id": "12345"}, "tax_id"),
        ({"name": "A", "phone_number": "abc"}, "phone_number"),
    ],
)
def test_invalid_card_fields_are_refused(client_for, tenant, payload, field):
    response = client_for(tenant.owner).post(URL, payload, format="json")
    assert response.status_code == 400
    assert field in response.data


def test_viewing_and_managing_cards_are_separate_permissions(client_for, tenant):
    viewer = client_for(staff_with(tenant, "inventory.view_supplier"))
    assert viewer.post(URL, {"name": "X"}, format="json").status_code == 403
    Supplier.objects.create(tenant=tenant, name="Ko‘rinadigan")
    listed = viewer.get(URL)
    assert listed.status_code == 200
    assert [row["name"] for row in listed.data] == ["Ko‘rinadigan"]

    stranger = client_for(staff_with(tenant, "inventory.view_stock"))
    assert stranger.get(URL).status_code == 403

    manager = client_for(staff_with(tenant, "inventory.view_supplier", "inventory.manage_suppliers"))
    assert manager.post(URL, {"name": "Yangi"}, format="json").status_code == 201


def test_update_archive_and_restore(client_for, tenant):
    client = client_for(tenant.owner)
    supplier = Supplier.objects.create(tenant=tenant, name="Eski nom")
    updated = client.patch(
        f"{URL}{supplier.pk}/", {"name": "Yangi nom", "director_phone": "+998901112233"}, format="json"
    )
    assert updated.status_code == 200
    assert updated.data["name"] == "Yangi nom"

    archived = client.post(f"{URL}{supplier.pk}/active/", {"is_active": False}, format="json")
    assert archived.status_code == 200 and archived.data["is_active"] is False
    assert client.get(URL).data == []
    assert [row["id"] for row in client.get(URL, {"active": "false"}).data] == [supplier.pk]
    restored = client.post(f"{URL}{supplier.pk}/active/", {"is_active": True}, format="json")
    assert restored.data["is_active"] is True
    log = AuditLog.objects.filter(tenant=tenant, action=AuditAction.SUPPLIER_CHANGE, target_id=str(supplier.pk))
    assert [row.changes["operation"] for row in log.order_by("pk")] == ["update", "archive", "restore"]


def test_other_shops_cards_are_invisible(client_for, tenant):
    other = TenantFactory()
    foreign = Supplier.objects.create(tenant=other, name="Begona")
    client = client_for(tenant.owner)
    assert client.get(f"{URL}{foreign.pk}/").status_code == 404
    assert client.patch(f"{URL}{foreign.pk}/", {"name": "X"}, format="json").status_code == 404
    assert client.get(URL).data == []


def test_names_from_earlier_intakes_become_cards_once(client_for, tenant):
    client = client_for(tenant.owner)
    variant = ProductVariantFactory(tenant=tenant)
    for supplier in ("Olma bozori", "olma  bozori", "Nur Trade"):
        response = client.post(
            "/api/v1/inventory/intake/",
            {"product_variant_id": variant.pk, "quantity": "1", "cost_price": "1000", "supplier": supplier},
            format="json",
        )
        assert response.status_code == 201
    Supplier.objects.create(tenant=tenant, name="NUR TRADE")

    history = client.get(f"{URL}history/")
    assert history.data == {"names": ["Olma bozori"]}
    imported = client.post(f"{URL}history/")
    assert imported.data["created"] == 1
    assert client.post(f"{URL}history/").data["created"] == 0
    names = client.get("/api/v1/inventory/suppliers/").data
    assert "NUR TRADE" in names and "Olma bozori" in names
