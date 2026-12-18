from rest_framework import serializers

from apps.payroll.models import PayrollEntry, PayTerm

CURRENCY = serializers.ChoiceField(choices=["UZS", "USD"], default="UZS")


class MonthField(serializers.CharField):
    """``2026-12``."""

    def to_internal_value(self, data):
        from apps.payroll.services.payroll_service import PayrollError, parse_month

        try:
            return parse_month(super().to_internal_value(data))
        except PayrollError as exc:
            raise serializers.ValidationError(exc.errors["month"]) from None


class TermInputSerializer(serializers.Serializer):
    starts_on = serializers.DateField()
    currency = CURRENCY
    monthly_amount = serializers.CharField(required=False, allow_blank=True, default="0")
    daily_rate = serializers.CharField(required=False, allow_blank=True, default="0")
    percent = serializers.CharField(required=False, allow_blank=True, default="0")
    percent_base = serializers.ChoiceField(choices=[row[0] for row in PayTerm.BASE_CHOICES], default=PayTerm.BASE_SALES)
    note = serializers.CharField(required=False, allow_blank=True, max_length=500, default="")


class WorkedDaysInputSerializer(serializers.Serializer):
    month = MonthField()
    days = serializers.IntegerField(allow_null=True, min_value=0, max_value=31)
    note = serializers.CharField(required=False, allow_blank=True, max_length=500, default="")


class AdjustmentInputSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=[PayrollEntry.KIND_BONUS, PayrollEntry.KIND_FINE])
    amount = serializers.CharField()
    currency = CURRENCY
    month = MonthField()
    note = serializers.CharField(required=False, allow_blank=True, max_length=2000, default="")
    request_key = serializers.UUIDField(required=False, allow_null=True)


class PaymentInputSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=list(PayrollEntry.PAID_KINDS))
    amount = serializers.CharField()
    currency = CURRENCY
    method = serializers.ChoiceField(choices=[row[0] for row in PayrollEntry.METHOD_CHOICES])
    month = MonthField()
    note = serializers.CharField(required=False, allow_blank=True, max_length=2000, default="")
    request_key = serializers.UUIDField(required=False, allow_null=True)


class CorrectionInputSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=[PayrollEntry.KIND_OPENING, PayrollEntry.KIND_CORRECTION])
    amount = serializers.CharField()
    currency = CURRENCY
    month = MonthField()
    note = serializers.CharField(max_length=2000)
    request_key = serializers.UUIDField(required=False, allow_null=True)


class ReopenInputSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=2000)


class EntryQuerySerializer(serializers.Serializer):
    date_from = serializers.DateField(required=False)
    date_to = serializers.DateField(required=False)
    employee = serializers.IntegerField(required=False, min_value=1)
    kind = serializers.ChoiceField(choices=["all", "paid", *[row[0] for row in PayrollEntry.KIND_CHOICES]], required=False)

    def validate(self, attrs):
        start, end = attrs.get("date_from"), attrs.get("date_to")
        if start and end and start > end:
            raise serializers.ValidationError({"date_to": "Oxirgi sana boshlanish sanasidan oldin bo‘lmasin."})
        if start and end and (end - start).days > 366:
            raise serializers.ValidationError({"date_to": "Davr bir yildan oshmasin."})
        return attrs
