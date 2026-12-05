"""Request-body parsing shared by every API view."""

from rest_framework.exceptions import ParseError
from rest_framework.parsers import JSONParser


class ObjectJSONParser(JSONParser):
    """Accept a JSON body only when it is an object.

    Every endpoint reads named fields from the body, so an array, a string,
    a number or ``null`` can never be valid input. Refusing it here gives the
    sender a 400 instead of an attribute error deep inside a view. A view that
    really needs another JSON shape can list ``JSONParser`` itself.
    """

    def parse(self, stream, media_type=None, parser_context=None):
        data = super().parse(stream, media_type=media_type, parser_context=parser_context)
        if not isinstance(data, dict):
            raise ParseError("So‘rov tanasi JSON obyekt bo‘lishi kerak.")
        return data
