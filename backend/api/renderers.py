"""api/renderers.py — the JSON renderer of the whole API."""
from rest_framework.renderers import JSONRenderer

from .exceptions import complete_error_body


class ApiJSONRenderer(JSONRenderer):
    """Plain JSON; every error answer leaves with ``detail`` and ``code``.

    Raised exceptions already have them (``api.exceptions``). This covers the
    error answers views build themselves, so apps can rely on one shape.
    """

    def render(self, data, accepted_media_type=None, renderer_context=None):
        response = (renderer_context or {}).get("response")
        if response is not None and response.status_code >= 400:
            data = complete_error_body(data, response.status_code)
        return super().render(data, accepted_media_type, renderer_context)
