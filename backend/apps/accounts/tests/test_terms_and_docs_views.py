import pytest
from api.v1.accounts.views import docs_views
from rest_framework import status
from rest_framework.test import APIClient
from tests.factories import OwnerFactory, PlatformAdminFactory, StaffFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def isolated_docs(tmp_path, monkeypatch):
    """Keep documentation GET/PUT tests entirely inside their own temporary files."""
    docs_root = tmp_path / "docs"
    for key, meta in docs_views.DOCS_MAP.items():
        path = docs_root / meta["file"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"# Sun’iy test hujjati: {key}\n", encoding="utf-8")
    monkeypatch.setattr(docs_views, "_get_docs_root", lambda: docs_root)
    return docs_root


def test_accept_terms_requires_authentication():
    client = APIClient()
    response = client.post("/api/v1/auth/accept-terms/")
    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_accept_terms_success():
    user = StaffFactory(terms_accepted=False, terms_accepted_at=None, terms_accepted_ip=None)
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.post("/api/v1/auth/accept-terms/", REMOTE_ADDR="195.158.10.25")
    assert response.status_code == status.HTTP_200_OK
    assert response.data["user"]["terms_accepted"] is True
    assert response.data["user"]["terms_accepted_ip"] == "195.158.10.25"

    user.refresh_from_db()
    assert user.terms_accepted is True
    assert user.terms_accepted_at is not None
    assert user.terms_accepted_ip == "195.158.10.25"


def test_accept_terms_records_the_proxy_address_not_a_forged_one():
    user = StaffFactory(terms_accepted=False, terms_accepted_at=None, terms_accepted_ip=None)
    client = APIClient()
    client.force_authenticate(user=user)

    response = client.post(
        "/api/v1/auth/accept-terms/",
        REMOTE_ADDR="172.31.0.1",
        HTTP_X_FORWARDED_FOR="1.2.3.4, 195.158.10.25",
    )
    assert response.status_code == status.HTTP_200_OK
    user.refresh_from_db()
    assert user.terms_accepted_ip == "195.158.10.25"


def test_docs_list_by_role():
    client = APIClient()

    # Staff list
    staff = StaffFactory()
    client.force_authenticate(user=staff)
    res_staff = client.get("/api/v1/docs/")
    assert res_staff.status_code == status.HTTP_200_OK
    staff_doc_keys = [d["key"] for d in res_staff.data["documents"]]
    assert "staff_qollanma" in staff_doc_keys
    assert "ommaviy_oferta" in staff_doc_keys
    # The phone-app guide is for everyone who signs in to the app.
    assert "telefon_amaliy_qollanma" in staff_doc_keys
    assert "owner_qollanma" not in staff_doc_keys
    assert "platform_admin_qollanma" not in staff_doc_keys

    # Owner list
    owner = OwnerFactory()
    client.force_authenticate(user=owner)
    res_owner = client.get("/api/v1/docs/")
    assert res_owner.status_code == status.HTTP_200_OK
    owner_doc_keys = [d["key"] for d in res_owner.data["documents"]]
    assert "owner_qollanma" in owner_doc_keys
    assert "staff_qollanma" in owner_doc_keys
    assert "telefon_amaliy_qollanma" in owner_doc_keys
    assert "platform_admin_qollanma" not in owner_doc_keys

    # Admin list
    admin = PlatformAdminFactory()
    client.force_authenticate(user=admin)
    res_admin = client.get("/api/v1/docs/")
    assert res_admin.status_code == status.HTTP_200_OK
    admin_doc_keys = [d["key"] for d in res_admin.data["documents"]]
    assert "platform_admin_qollanma" in admin_doc_keys
    assert "owner_qollanma" in admin_doc_keys
    assert "staff_qollanma" in admin_doc_keys
    assert "ommaviy_oferta" in admin_doc_keys


def test_docs_get_detail_permissions():
    client = APIClient()
    staff = StaffFactory()
    owner = OwnerFactory()
    admin = PlatformAdminFactory()

    # Public doc is accessible to all
    res_public = client.get("/api/v1/docs/?doc=ommaviy_oferta")
    assert res_public.status_code == status.HTTP_200_OK
    assert "content" in res_public.data

    # Staff accessing staff doc
    client.force_authenticate(user=staff)
    res_staff_ok = client.get("/api/v1/docs/?doc=staff_qollanma")
    assert res_staff_ok.status_code == status.HTTP_200_OK
    assert res_staff_ok.data["can_edit"] is False

    # Staff accessing owner doc -> 403
    res_staff_forbidden = client.get("/api/v1/docs/?doc=owner_qollanma")
    assert res_staff_forbidden.status_code == status.HTTP_403_FORBIDDEN

    # Staff accessing platform admin doc -> 403
    res_staff_admin_forbidden = client.get("/api/v1/docs/?doc=platform_admin_qollanma")
    assert res_staff_admin_forbidden.status_code == status.HTTP_403_FORBIDDEN

    # Owner accessing admin doc -> 403
    client.force_authenticate(user=owner)
    res_owner_admin_forbidden = client.get("/api/v1/docs/?doc=platform_admin_qollanma")
    assert res_owner_admin_forbidden.status_code == status.HTTP_403_FORBIDDEN

    # Admin accessing admin doc -> 200 with can_edit True
    client.force_authenticate(user=admin)
    res_admin_ok = client.get("/api/v1/docs/?doc=platform_admin_qollanma")
    assert res_admin_ok.status_code == status.HTTP_200_OK
    assert res_admin_ok.data["can_edit"] is True


def test_docs_edit_only_platform_admin(isolated_docs):
    client = APIClient()
    staff = StaffFactory()
    owner = OwnerFactory()
    admin = PlatformAdminFactory()

    # Staff cannot edit
    client.force_authenticate(user=staff)
    res_staff_put = client.put(
        "/api/v1/docs/",
        {"doc": "staff_qollanma", "content": "# Hacked Content"},
        format="json",
    )
    assert res_staff_put.status_code == status.HTTP_403_FORBIDDEN

    # Owner cannot edit
    client.force_authenticate(user=owner)
    res_owner_put = client.put(
        "/api/v1/docs/",
        {"doc": "owner_qollanma", "content": "# Hacked Content"},
        format="json",
    )
    assert res_owner_put.status_code == status.HTTP_403_FORBIDDEN

    # Admin can edit
    client.force_authenticate(user=admin)
    # Read the synthetic fixture through the real API before editing it.
    get_res = client.get("/api/v1/docs/?doc=staff_qollanma")
    assert get_res.status_code == status.HTTP_200_OK
    original_content = get_res.data["content"]
    updated_content = original_content + "\n\n<!-- updated_test_tag -->"

    # Perform edit
    edit_res = client.put(
        "/api/v1/docs/",
        {"doc": "staff_qollanma", "content": updated_content},
        format="json",
    )
    assert edit_res.status_code == status.HTTP_200_OK

    # Verify content updated
    updated_res = client.get("/api/v1/docs/?doc=staff_qollanma")
    assert updated_res.status_code == status.HTTP_200_OK
    assert updated_res.data["content"] == updated_content
    saved_file = isolated_docs / docs_views.DOCS_MAP["staff_qollanma"]["file"]
    assert saved_file.read_text(encoding="utf-8") == updated_content


def _edit(client, doc, content):
    return client.put("/api/v1/docs/", {"doc": doc, "content": content}, format="json")


def test_docs_edit_is_recorded_and_keeps_the_replaced_text(isolated_docs):
    """Who changed which document, from what to what (audit SEC-22)."""
    import hashlib

    from apps.core.models import AuditAction, AuditLog

    admin = PlatformAdminFactory()
    client = APIClient()
    client.force_authenticate(user=admin)
    saved_file = isolated_docs / docs_views.DOCS_MAP["staff_qollanma"]["file"]
    before = saved_file.read_bytes()

    response = _edit(client, "staff_qollanma", "# Yangi matn\n")

    assert response.status_code == status.HTTP_200_OK
    entry = AuditLog.objects.get(action=AuditAction.DOCUMENT_UPDATE)
    assert (entry.actor_id, entry.target_model, entry.target_id) == (admin.id, "Document", "staff_qollanma")
    assert entry.changes["before_sha256"] == hashlib.sha256(before).hexdigest()
    assert entry.changes["after_sha256"] == hashlib.sha256("# Yangi matn\n".encode()).hexdigest()
    assert (entry.changes["before_bytes"], entry.changes["after_bytes"]) == (len(before), len("# Yangi matn\n".encode()))
    # The replaced text is still on disk, where the log entry says it is.
    assert (isolated_docs / entry.changes["previous_copy"]).read_bytes() == before
    assert entry.changes["previous_copy"].startswith(".versions/staff_qollanma/")
    # The text itself is not copied into the log.
    assert "Yangi matn" not in str(entry.changes) + entry.description

    # A second edit adds a second copy; nothing is overwritten.
    _edit(client, "staff_qollanma", "# Uchinchi matn\n")
    copies = sorted((isolated_docs / ".versions" / "staff_qollanma").iterdir())
    assert [copy.read_bytes() for copy in copies] == [before, "# Yangi matn\n".encode()]
    assert AuditLog.objects.filter(action=AuditAction.DOCUMENT_UPDATE).count() == 2
    assert not list(saved_file.parent.glob("*.tmp"))


def test_saving_an_unchanged_document_records_nothing(isolated_docs):
    from apps.core.models import AuditAction, AuditLog

    client = APIClient()
    client.force_authenticate(user=PlatformAdminFactory())
    current = client.get("/api/v1/docs/?doc=staff_qollanma").data["content"]

    assert _edit(client, "staff_qollanma", current).status_code == status.HTTP_200_OK
    assert not AuditLog.objects.filter(action=AuditAction.DOCUMENT_UPDATE).exists()
    assert not (isolated_docs / ".versions").exists()


@pytest.mark.parametrize("content", [["# list"], {"text": "x"}, 7, True, "a\x00b", "x" * (512 * 1024 + 1)])
def test_docs_edit_refuses_what_is_not_a_reasonable_text(isolated_docs, content):
    from apps.core.models import AuditAction, AuditLog

    client = APIClient(raise_request_exception=False)
    client.force_authenticate(user=PlatformAdminFactory())
    saved_file = isolated_docs / docs_views.DOCS_MAP["staff_qollanma"]["file"]
    before = saved_file.read_bytes()

    response = _edit(client, "staff_qollanma", content)

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.content
    assert saved_file.read_bytes() == before
    assert not AuditLog.objects.filter(action=AuditAction.DOCUMENT_UPDATE).exists()


def test_a_failed_save_leaves_the_document_whole(isolated_docs, monkeypatch):
    client = APIClient(raise_request_exception=False)
    client.force_authenticate(user=PlatformAdminFactory())
    saved_file = isolated_docs / docs_views.DOCS_MAP["staff_qollanma"]["file"]
    before = saved_file.read_bytes()

    def full_disk(*args, **kwargs):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(docs_views.os, "replace", full_disk)
    response = _edit(client, "staff_qollanma", "# Yarim yozilgan matn\n")

    from apps.core.models import AuditAction, AuditLog

    assert response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR
    assert saved_file.read_bytes() == before
    assert not list(saved_file.parent.glob(".*.tmp"))
    # No record claims a change that did not happen.
    assert not AuditLog.objects.filter(action=AuditAction.DOCUMENT_UPDATE).exists()
