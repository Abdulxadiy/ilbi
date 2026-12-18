from pathlib import Path
import hashlib
import logging
import os
import tempfile

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from api.exceptions import error_response
from api.schema import DocumentUpdateInputSerializer
from apps.accounts.models import DeputyTerm
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService

logger = logging.getLogger(__name__)

# The longest document in the repository is a few dozen kilobytes.
MAX_DOCUMENT_BYTES = 512 * 1024
# Earlier texts of edited documents, next to the documents themselves.
VERSIONS_FOLDER = ".versions"

DOCS_MAP = {
    "yordam_uz": {
        "file": "qollanmalar/yordam_uz.md", "title": "Boshlash va yordam",
        "roles": ["public", "staff", "owner", "platform_admin"], "category": "practical",
    },

    # 1. Amaliy Vizual Qo'llanmalar (Rasmlar bilan)
    "platform_admin_amaliy_qollanma": {
        "file": "qollanmalar/platform_admin_amaliy_qollanma.md",
        "title": "Platform Admin: Amaliy Vizual Qo'llanma",
        "roles": ["platform_admin"],
        "category": "practical",
    },
    "owner_amaliy_qollanma": {
        "file": "qollanmalar/owner_amaliy_qollanma.md",
        "title": "Do'kon Egasi: Amaliy Vizual Qo'llanma",
        "roles": ["owner", "platform_admin"],
        "category": "practical",
    },
    "staff_amaliy_qollanma": {
        "file": "qollanmalar/staff_amaliy_qollanma.md",
        "title": "Xodimlar: Amaliy Vizual Qo'llanma",
        "roles": ["staff", "owner", "platform_admin"],
        "category": "practical",
    },
    "telefon_amaliy_qollanma": {
        "file": "qollanmalar/telefon_amaliy_qollanma.md",
        "title": "Telefon ilovasi: Amaliy Vizual Qo'llanma",
        "roles": ["staff", "owner", "platform_admin"],
        "category": "practical",
    },
    # 2. Tizim Reglamenti va Me'yoriy Qoidalar
    "platform_admin_qollanma": {
        "file": "qollanmalar/platform_admin_qollanma.md",
        "title": "Platform Admin Reglamenti",
        "roles": ["platform_admin"],
        "category": "manual",
    },
    "owner_qollanma": {
        "file": "qollanmalar/owner_qollanma.md",
        "title": "Do'kon Egasi Reglamenti",
        "roles": ["owner", "platform_admin"],
        "category": "manual",
    },
    "staff_qollanma": {
        "file": "qollanmalar/staff_qollanma.md",
        "title": "Xodimlar Reglamenti",
        "roles": ["staff", "owner", "platform_admin"],
        "category": "manual",
    },
    # 3. Yuridik Hujjatlar
    "ommaviy_oferta": {
        "file": "hujjatlar/ommaviy_oferta.md",
        "title": "Ommaviy Oferta Shartnomasi",
        "roles": ["staff", "owner", "platform_admin", "public"],
        "category": "legal",
    },
    "maxfiylik_siyosati": {
        "file": "hujjatlar/maxfiylik_siyosati.md",
        "title": "Maxfiylik Siyosati",
        "roles": ["staff", "owner", "platform_admin", "public"],
        "category": "legal",
    },
    "foydalanish_qoidalari": {
        "file": "hujjatlar/foydalanish_qoidalari.md",
        "title": "Xizmatdan Foydalanish Qoidalari",
        "roles": ["staff", "owner", "platform_admin", "public"],
        "category": "legal",
    },
}


def _get_docs_root() -> Path:
    """Find docs directory relative to repo root, container /app/docs, or /docs."""
    base_dir = Path(settings.BASE_DIR)

    # 1. Host repo root: base_dir.parent / "docs" (e.g. ilbi/docs when running outside container)
    candidate_parent = base_dir.parent / "docs"
    if candidate_parent.exists() and (candidate_parent / "qollanmalar").exists():
        return candidate_parent

    # 2. Container /app/docs: base_dir / "docs" (inside container)
    candidate_app = base_dir / "docs"
    if candidate_app.exists() and (candidate_app / "qollanmalar").exists():
        return candidate_app

    # 3. Third priority: /docs inside container
    candidate_root = Path("/docs")
    if candidate_root.exists() and (candidate_root / "qollanmalar").exists():
        return candidate_root

    # Fallback to whichever exists
    if candidate_parent.exists():
        return candidate_parent
    return candidate_app


def _keep_previous(docs_root: Path, doc_key: str, file_path: Path, previous: bytes | None, encoded: bytes) -> dict:
    """Describe the change and keep the text that is about to be replaced."""
    change = {
        "file": file_path.relative_to(docs_root).as_posix(),
        "before_sha256": hashlib.sha256(previous).hexdigest() if previous is not None else None,
        "after_sha256": hashlib.sha256(encoded).hexdigest(),
        "before_bytes": len(previous) if previous is not None else 0,
        "after_bytes": len(encoded),
    }
    if previous is not None:
        stamp = timezone.now().strftime("%Y%m%dT%H%M%S%fZ")
        copy = docs_root / VERSIONS_FOLDER / doc_key / f"{stamp}-{change['before_sha256'][:12]}.md"
        copy.parent.mkdir(parents=True, exist_ok=True)
        copy.write_bytes(previous)
        change["previous_copy"] = copy.relative_to(docs_root).as_posix()
    return change


def _write_whole(file_path: Path, encoded: bytes) -> None:
    """Swap the new text in as one file: a crash or a full disk never leaves half a document."""
    file_path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=file_path.parent, prefix=f".{file_path.name}.", suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as output:
            output.write(encoded)
        if file_path.exists():
            os.chmod(temporary, file_path.stat().st_mode & 0o777)
        os.replace(temporary, file_path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


class DocumentationView(APIView):
    """
    GET /api/v1/docs/?doc=<doc_name>
    Returns list of accessible docs or content of a specific doc according to role.
    
    PUT /api/v1/docs/
    Only platform_admin can edit and save markdown documentation.
    """
    permission_classes = [AllowAny]

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        user = request.user
        role = getattr(user, "role", None) if user.is_authenticated else "public"
        # The owner's deputy (o‘rinbosar) works as the owner, so the owner's guides open too.
        roles = {role}
        if role == "staff" and DeputyTerm.objects.filter(user=user, ended_at__isnull=True, tenant__is_active=True).exists():
            roles.add("owner")
        docs_root = _get_docs_root()

        doc_key = request.query_params.get("doc")
        if not doc_key:
            # Return list of accessible docs for current user
            accessible = []
            for key, meta in DOCS_MAP.items():
                if "public" in meta["roles"] or roles & set(meta["roles"]):
                    accessible.append({
                        "key": key,
                        "title": meta["title"],
                        "category": meta["category"],
                        "can_edit": bool(role == "platform_admin"),
                    })
            return Response({"documents": accessible, "user_role": role}, status=status.HTTP_200_OK)

        if doc_key not in DOCS_MAP:
            return error_response("Bunday hujjat topilmadi.", "document_not_found", status=404)

        meta = DOCS_MAP[doc_key]
        if "public" not in meta["roles"]:
            if not user.is_authenticated or not roles & set(meta["roles"]):
                return error_response("Sizda ushbu qo'llanmani ko'rish huquqi mavjud emas.", "permission_denied", status=403)

        file_path = docs_root / meta["file"]
        if not file_path.exists():
            return error_response("Hujjat fayli tizimda topilmadi.", "document_file_missing", status=404)

        try:
            content = file_path.read_text(encoding="utf-8")
        except Exception as exc:
            logger.error('Document read failed: document=%s error=%s', doc_key, type(exc).__name__)
            return error_response("Hujjatni hozir ochib bo‘lmadi. Keyinroq qayta urinib ko‘ring.", "document_read_failed", status=500)

        return Response(
            {
                "key": doc_key,
                "title": meta["title"],
                "category": meta["category"],
                "content": content,
                "can_edit": bool(role == "platform_admin"),
            },
            status=status.HTTP_200_OK,
        )

    @extend_schema(request=DocumentUpdateInputSerializer, responses={200: OpenApiTypes.OBJECT})
    def put(self, request):
        user = request.user
        if not user.is_authenticated or getattr(user, "role", None) != "platform_admin":
            return error_response("Faqat Platform Administratori qo'llanmalarni o'zgartirishi mumkin.", "permission_denied", status=403)

        doc_key = request.data.get("doc")
        content = request.data.get("content")

        if not doc_key or content is None:
            return error_response("'doc' va 'content' maydonlari majburiy.", "document_fields_required")

        if doc_key not in DOCS_MAP:
            return error_response("Bunday hujjat yo‘q.", "unknown_document")

        if not isinstance(content, str) or "\x00" in content:
            return error_response("'content' matn bo‘lishi kerak.", "content_not_text")
        encoded = content.encode("utf-8", errors="replace")
        if len(encoded) > MAX_DOCUMENT_BYTES:
            return error_response(f"Hujjat hajmi {MAX_DOCUMENT_BYTES // 1024} KB dan oshmasin.", "document_too_large")

        docs_root = _get_docs_root()
        meta = DOCS_MAP[doc_key]
        file_path = docs_root / meta["file"]

        try:
            previous = file_path.read_bytes() if file_path.is_file() else None
            if previous != encoded:
                # Terms and policies are legal texts: who changed which one, and
                # from what to what, has to be answerable later. The record and
                # the new text are saved together or not at all.
                with transaction.atomic():
                    AuditService.log(
                        action=AuditAction.DOCUMENT_UPDATE,
                        actor=user,
                        target_model="Document",
                        target_id=doc_key,
                        changes=_keep_previous(docs_root, doc_key, file_path, previous, encoded),
                        description=f"Hujjat tahrirlandi: {meta['title']}",
                        request=request,
                    )
                    _write_whole(file_path, encoded)
        except Exception as exc:
            logger.error('Document write failed: document=%s error=%s', doc_key, type(exc).__name__)
            return error_response("Hujjatni hozir saqlab bo‘lmadi. Keyinroq qayta urinib ko‘ring.", "document_save_failed", status=500)

        return Response(
            {
                "message": f"'{meta['title']}' hujjati muvaffaqiyatli saqlandi.",
                "doc": doc_key,
            },
            status=status.HTTP_200_OK,
        )


def documentation_image(request, filename):
    """Public, synthetic tutorial crops only; never serve arbitrary repository paths."""
    import re

    from django.http import FileResponse, Http404
    # Guides use WebP (about a fifth of the PNG size); PNG stays allowed for older files.
    match = re.fullmatch(r'[a-z0-9_-]+\.(png|webp)', filename)
    if request.method not in ('GET', 'HEAD') or not match:
        raise Http404
    path = _get_docs_root() / 'rasmlar' / 'focused' / filename
    if not path.is_file():
        raise Http404
    response = FileResponse(path.open('rb'), content_type=f'image/{match.group(1)}')
    response['X-Content-Type-Options'] = 'nosniff'
    response['Cache-Control'] = 'public, max-age=3600'
    return response
