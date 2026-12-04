"""
api/pagination.py — DRF uchun standart paginatsiya klassi.
"""
from django.conf import settings
from rest_framework import status
from rest_framework.exceptions import APIException
from rest_framework.pagination import PageNumberPagination


class StandardResultsSetPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100


class PaginationRequired(APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_code = "pagination_required"
    default_detail = "Ro‘yxat juda katta. Uni page va page_size parametrlari bilan sahifalab oling."


def unpaginated(queryset):
    """Rows for a legacy list request that carries no ``?page=``.

    Small lists and bounded lookups (``?ids=``, ``?barcodes=``) keep their plain
    array. A list that has outgrown the limit is refused, not cut: a till that
    shows part of a list as the whole list is worse than an error, and reading
    a whole shop history in one request can stall the server for everyone.
    """
    limit = settings.UNPAGINATED_LIST_MAX_ROWS
    rows = list(queryset[: limit + 1])
    if len(rows) > limit:
        raise PaginationRequired()
    return rows
