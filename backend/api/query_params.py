from rest_framework import serializers


def positive_id(value, field):
    if value in (None, ''):
        return None
    try:
        return serializers.IntegerField(min_value=1).run_validation(value)
    except serializers.ValidationError as exc:
        raise serializers.ValidationError({field: exc.detail}) from exc


def nonnegative_price(value, field):
    try:
        return serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0).run_validation(value)
    except serializers.ValidationError as exc:
        raise serializers.ValidationError({field: exc.detail}) from exc


def day_param(params, name):
    """A YYYY-MM-DD day from the query, or None; an unreadable day is a 400 on that field."""
    if not params.get(name):
        return None
    try:
        return serializers.DateField().run_validation(params[name])
    except serializers.ValidationError as exc:
        raise serializers.ValidationError({name: exc.detail}) from exc


def day_range(params):
    """(date_from, date_to) shop days from the query, either may be None; a reversed range is a 400."""
    date_from, date_to = day_param(params, "date_from"), day_param(params, "date_to")
    if date_from and date_to and date_from > date_to:
        raise serializers.ValidationError({"date_to": "Tugash sanasi boshlanish sanasidan oldin bo‘lmasin."})
    return date_from, date_to
