"""Uploaded pictures are bounded, upright and never a server error (audit SEC-16)."""
import io
import struct
import time
import zlib

import pytest
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image
from rest_framework.test import APIClient

from apps.core.utils import image_optimizer
from apps.core.utils.image_optimizer import INVALID_IMAGE, TOO_MANY_PIXELS, optimize_image


def picture(size=(800, 600), fmt="JPEG", mode="RGB", color="red", name=None, **save):
    buffer = io.BytesIO()
    Image.new(mode, size, color).save(buffer, format=fmt, **save)
    return SimpleUploadedFile(name or f"photo.{fmt.lower()}", buffer.getvalue(), content_type=f"image/{fmt.lower()}")


def png_claiming(width, height):
    """A valid PNG header for a huge picture, a few dozen bytes long."""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(b"\x00" * 64)) + chunk(b"IEND", b"")


@pytest.mark.parametrize("size", [(8000, 6251), (30000, 30000), (65535, 65535)])
def test_a_small_file_declaring_a_huge_picture_is_refused_before_decoding(size):
    bomb = SimpleUploadedFile("bomb.png", png_claiming(*size), content_type="image/png")
    assert bomb.size < 1000

    started = time.monotonic()
    with pytest.raises(ValidationError) as refusal:
        optimize_image(bomb)

    assert refusal.value.messages == [TOO_MANY_PIXELS]
    assert time.monotonic() - started < 1


def test_a_full_resolution_phone_photo_is_accepted():
    assert 8160 * 6120 <= image_optimizer.MAX_IMAGE_PIXELS
    result = Image.open(optimize_image(picture((8160, 6120), quality=60)))

    assert max(result.size) == 1600
    assert result.format == "WEBP"


def test_a_phone_photo_is_stored_upright():
    """Orientation 6: the camera was held upright, the sensor rows are sideways."""
    source = Image.new("RGB", (400, 200), "white")
    source.paste("red", (0, 0, 200, 200))  # red on the left as stored
    exif = Image.Exif()
    exif[0x0112] = 6
    buffer = io.BytesIO()
    source.save(buffer, format="JPEG", exif=exif, quality=95)

    result = Image.open(optimize_image(SimpleUploadedFile("phone.jpg", buffer.getvalue(), content_type="image/jpeg")))
    result = result.convert("RGB")

    assert result.size == (200, 400)
    top, bottom = result.getpixel((100, 50)), result.getpixel((100, 350))
    assert top[0] > 200 and top[1] < 60, top          # red ends up on top
    assert min(bottom) > 200, bottom                   # white below
    assert not result.getexif().get(0x0112)            # and no flag left to turn it twice


@pytest.mark.parametrize("fmt, mode", [("PNG", "RGBA"), ("PNG", "P"), ("GIF", "P"), ("BMP", "RGB"), ("WEBP", "RGB"), ("JPEG", "L"), ("JPEG", "CMYK")])
def test_everyday_formats_become_webp(fmt, mode):
    result = Image.open(optimize_image(picture((2000, 1000), fmt=fmt, mode=mode, color=0 if mode == "P" else "blue")))

    assert result.format == "WEBP"
    assert result.size == (1600, 800)


@pytest.mark.parametrize("fmt", ["TIFF", "ICO", "PPM"])
def test_formats_nobody_uploads_are_not_decoded(fmt):
    with pytest.raises(ValidationError) as refusal:
        optimize_image(picture((64, 64), fmt=fmt))

    assert refusal.value.messages == [INVALID_IMAGE]


@pytest.mark.parametrize("data", [
    b"", b"not an image", b"\xff\xd8\xff\xe0" + b"\x00" * 64, b"\x89PNG\r\n\x1a\n" + b"\x00" * 64, b"GIF89a" + b"\xff" * 32,
])
def test_broken_files_are_validation_errors(data):
    with pytest.raises(ValidationError) as refusal:
        optimize_image(SimpleUploadedFile("broken.jpg", data, content_type="image/jpeg"))

    assert refusal.value.messages == [INVALID_IMAGE]


def test_a_truncated_photo_is_a_validation_error():
    whole = picture((1200, 900), quality=90).read()

    with pytest.raises(ValidationError) as refusal:
        optimize_image(SimpleUploadedFile("cut.jpg", whole[: len(whole) // 3], content_type="image/jpeg"))

    assert refusal.value.messages == [INVALID_IMAGE]


def test_the_stored_name_has_no_folders():
    upload = picture()
    upload._name = "../../etc/passwd.jpg"  # bypass the upload class, which already trims folders

    assert optimize_image(upload).name == "passwd.webp"


@pytest.mark.django_db
def test_product_upload_explains_a_refused_picture(tenant, owner):
    from tests.factories import CategoryFactory, ProductFactory

    product = ProductFactory(category=CategoryFactory(tenant=tenant))
    client = APIClient(raise_request_exception=False)
    client.force_authenticate(owner)
    url = f"/api/v1/catalog/products/{product.pk}/images/"
    headers = {"HTTP_X_TENANT_ID": str(tenant.id)}

    bomb = client.post(
        url, {"image": SimpleUploadedFile("bomb.png", png_claiming(30000, 30000), content_type="image/png")},
        format="multipart", **headers,
    )
    good = client.post(url, {"image": picture((2400, 1800))}, format="multipart", **headers)

    assert bomb.status_code == 400, bomb.content
    assert bomb.json()["error"]["message"] == TOO_MANY_PIXELS
    assert good.status_code == 201, good.content


@pytest.mark.django_db
def test_avatar_upload_refuses_a_bomb_with_a_field_error(owner):
    client = APIClient(raise_request_exception=False)
    client.force_authenticate(owner)

    response = client.post(
        "/api/v1/auth/profile/avatar/",
        {"avatar": SimpleUploadedFile("bomb.png", png_claiming(30000, 30000), content_type="image/png")},
        format="multipart",
    )

    assert response.status_code == 400, response.content
