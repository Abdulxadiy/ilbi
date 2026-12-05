"""Every file under /media/ is open to whoever has its link (audit SEC-21).

That is right for product pictures, and for avatars, whose names are random.
A private file (a contract, a scanned receipt, an export) must not be stored
there: it needs a view that checks who is asking. This test lists every file
field, so storing a new kind of file under /media/ is a deliberate choice.
"""

from django.apps import apps
from django.db.models import FileField

PUBLIC_UPLOADS = {
    ("accounts.User", "avatar"): "accounts/avatars/",
    ("catalog.Product", "image"): "catalog/products/",
    ("catalog.ProductImage", "image"): "catalog/products/gallery/",
    ("catalog.ProductVariant", "image"): "catalog/variants/",
}


def test_only_pictures_meant_to_be_seen_are_stored_under_media():
    stored = {
        (model._meta.label, field.name): field.upload_to
        for model in apps.get_models()
        for field in model._meta.get_fields()
        if isinstance(field, FileField)
    }
    assert stored == PUBLIC_UPLOADS
