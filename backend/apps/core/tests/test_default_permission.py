"""A view that forgets its permission is closed to guests, not open (audit SEC-19)."""
from django.conf import settings
from django.urls import URLPattern, URLResolver, get_resolver
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory
from rest_framework.views import APIView


class ForgottenView(APIView):
    def get(self, request):
        return Response({"open": True})


def api_views(patterns=None, prefix=""):
    for pattern in get_resolver().url_patterns if patterns is None else patterns:
        if isinstance(pattern, URLResolver):
            yield from api_views(pattern.url_patterns, prefix + str(pattern.pattern))
        elif isinstance(pattern, URLPattern):
            view = getattr(pattern.callback, "cls", None)
            if view is not None and issubclass(view, APIView):
                yield prefix + str(pattern.pattern), view


def test_the_default_permission_asks_for_a_signed_in_user():
    assert settings.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] == ("rest_framework.permissions.IsAuthenticated",)


def test_a_view_without_its_own_permission_refuses_a_guest():
    response = ForgottenView.as_view()(APIRequestFactory().get("/forgotten/"))
    assert response.status_code == 401


def test_every_api_view_still_names_its_permission():
    # Public answers (login, receipts, guest support) are open because they say
    # AllowAny, never because a default happened to be open.
    views = list(api_views())
    assert len(views) > 150
    unnamed = [
        route
        for route, view in views
        if not any("permission_classes" in vars(klass) for klass in view.__mro__ if klass is not APIView)
    ]
    assert unnamed == []
