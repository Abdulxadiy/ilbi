"""Request checks that apply before any view runs."""

from django.http import JsonResponse


class RejectNulQueryMiddleware:
    """Answer 400 to a query string that carries a NUL character.

    PostgreSQL refuses NUL inside text, so such a value in any search or
    filter parameter would otherwise surface as a server error. No client of
    this API sends one on purpose.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        query = request.META.get("QUERY_STRING", "")
        if "%00" in query or "\x00" in query:
            message = "So‘rov parametrlarida ruxsat etilmagan belgi bor."
            return JsonResponse(
                {"error": {"code": "validation_error", "message": message, "details": None}, "detail": message},
                status=400,
            )
        return self.get_response(request)
