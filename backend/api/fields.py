"""Serializer fields shared across API modules."""
from rest_framework import serializers

from apps.accounts.services.phone_utils import PHONE_RULE, canonical_phone_number


class PhoneNumberField(serializers.CharField):
    """Accepts a phone number as people type it and yields its one stored spelling."""

    default_error_messages = {"invalid_phone": PHONE_RULE}

    def __init__(self, **kwargs):
        kwargs.setdefault("max_length", 32)
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        phone = canonical_phone_number(super().to_internal_value(data))
        if phone is None:
            self.fail("invalid_phone")
        return phone
