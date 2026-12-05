import io
import os
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError
from django.core.exceptions import ValidationError
from django.core.files.base import ContentFile

MAX_IMAGE_FILE_SIZE = 10 * 1024 * 1024  # 10 MB limit
MAX_DIMENSION = 1600  # Max width or height
DEFAULT_QUALITY = 90
# A file of a few kilobytes can declare a picture that needs gigabytes once
# decoded. 50 megapixels covers a full-resolution phone photo.
MAX_IMAGE_PIXELS = 50_000_000
# Only the formats shops actually upload; every other Pillow decoder stays unused.
# (Multi-picture JPEGs from phone cameras are opened by the JPEG decoder.)
ALLOWED_FORMATS = ("JPEG", "PNG", "WEBP", "GIF", "BMP")
INVALID_IMAGE = "Yaroqsiz rasm fayli. JPEG, PNG, WebP, GIF yoki BMP rasm yuklang."
TOO_MANY_PIXELS = f"Rasm o‘lchami juda katta. Eng ko‘pi {MAX_IMAGE_PIXELS // 1_000_000} megapiksel bo‘lsin."


def optimize_image(
    file_obj,
    max_dimension: int = MAX_DIMENSION,
    quality: int = DEFAULT_QUALITY,
    output_format: str = "WEBP",
) -> ContentFile:
    """
    Optimizes an uploaded image:
    1. Checks that file size does not exceed 10MB and the picture 50 megapixels.
    2. Turns it the way the camera held it (EXIF orientation).
    3. Resizes proportionally if max(width, height) > max_dimension (1600px).
    4. Compresses to WebP (or JPEG) with quality=90.
    5. Returns a Django ContentFile with .webp extension.

    Anything that is not a readable picture raises ValidationError.
    """
    if hasattr(file_obj, "size") and file_obj.size > MAX_IMAGE_FILE_SIZE:
        raise ValidationError(
            f"Rasm hajmi juda katta ({file_obj.size / (1024 * 1024):.1f}MB). Maksimal ruxsat etilgan hajm: 10MB."
        )

    output = output_format.upper()
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            file_obj.seek(0)
            img = Image.open(file_obj, formats=ALLOWED_FORMATS)
            # The header is enough to know the size; nothing is decoded yet.
            if img.width * img.height > MAX_IMAGE_PIXELS:
                raise ValidationError(TOO_MANY_PIXELS)
            # A JPEG can be decoded straight to a smaller size: less memory, less time.
            img.draft(None, (max_dimension, max_dimension))
            img = ImageOps.exif_transpose(img)

            # Resize proportionally if either dimension exceeds max_dimension
            if img.width > max_dimension or img.height > max_dimension:
                img.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)

            # Convert color mode for target format
            if output == "JPEG" and img.mode != "RGB":
                img = img.convert("RGB")
            elif output == "WEBP" and img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA")

            buffer = io.BytesIO()
            save_kwargs = {"quality": quality}
            if output == "WEBP":
                # method 6 is several times slower for a few percent of size;
                # this runs inside the upload request.
                save_kwargs["method"] = 4
            img.save(buffer, format=output, **save_kwargs)
    except ValidationError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ValidationError(TOO_MANY_PIXELS) from exc
    except (OSError, ValueError, SyntaxError, UnidentifiedImageError) as exc:
        # Truncated, mislabelled or deliberately broken files end here.
        raise ValidationError(INVALID_IMAGE) from exc

    # Determine filename
    original_name = getattr(file_obj, "name", None) or "image.webp"
    base_name, _ = os.path.splitext(os.path.basename(original_name))
    ext = ".webp" if output == "WEBP" else ".jpg"
    new_filename = f"{base_name or 'image'}{ext}"

    return ContentFile(buffer.getvalue(), name=new_filename)
