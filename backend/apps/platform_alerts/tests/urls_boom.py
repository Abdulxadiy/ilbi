"""A route that fails on purpose, for the server-error alert tests."""

from django.http import HttpResponse
from django.urls import path


def boom(request, pk):
    secret = "parol-1234 mijoz Ali"  # must never reach the message
    raise ZeroDivisionError(secret)


def fine(request):
    return HttpResponse("ok")


urlpatterns = [
    path("api/v1/sales/<int:pk>/boom/", boom),
    path("api/v1/fine/", fine),
]
