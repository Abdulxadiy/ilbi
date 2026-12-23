from datetime import timedelta

from django.db.models import CharField, F, Func, Q, Value
from django.db.models.functions import Right
from django.utils import timezone

from apps.sales.models import Counterparty
from apps.sales.models.counterparty_model import ERASED_PHONE_PREFIX

DUE_SOON_DAYS = 7
DUE_STATUSES = ('overdue', 'today', 'soon', 'future', 'undated')


# A number is stored as it was typed ("+998 90 123 45 67", "901234567"), so numbers are
# compared by their digits: the last nine, a whole Uzbek number without its country code.
PHONE_KEY_LENGTH = 9
PHONE_MIN_DIGITS = 7


def phone_digits(phone) -> str:
    return "".join(char for char in str(phone or "") if char in "0123456789")


def phone_key(phone) -> str:
    return phone_digits(phone)[-PHONE_KEY_LENGTH:]


def _digits(field):
    return Func(
        F(field), Value(r"\D"), Value(""), Value("g"), function="regexp_replace", output_field=CharField(),
    )


def match_by_phone(queryset, phone):
    """The customers with this number, whoever has it as the main one first."""
    key = phone_key(phone)
    # An erased customer's row holds "ochirilgan-<id>", whose id is no phone number.
    matches = queryset.exclude(is_active=False, phone_number__startswith=ERASED_PHONE_PREFIX).annotate(
        main_phone_key=Right(_digits("phone_number"), PHONE_KEY_LENGTH),
        second_phone_key=Right(_digits("phone_number_2"), PHONE_KEY_LENGTH),
        is_main_phone=Q(main_phone_key=key),
    ).filter(Q(main_phone_key=key) | Q(second_phone_key=key)).order_by("-is_main_phone", "-is_active", "pk")
    # Too short to tell two people apart: nobody, but with the same columns to filter by.
    return matches if len(key) >= PHONE_MIN_DIGITS else matches.none()


def search_counterparties(queryset, search):
    """By name, note or either number, however the number was spaced."""
    found = Q(name__icontains=search) | Q(note__icontains=search)
    found |= Q(phone_number__icontains=search) | Q(phone_number_2__icontains=search)
    digits = phone_digits(search)
    if len(digits) >= 3 and not any(char.isalpha() for char in search):
        queryset = queryset.annotate(main_digits=_digits("phone_number"), second_digits=_digits("phone_number_2"))
        found |= Q(main_digits__contains=digits) | Q(second_digits__contains=digits)
    return queryset.filter(found)


def counterparty_business_date():
    # Business rules follow the configured shop timezone, never the caller's clock.
    return timezone.localdate(timezone=timezone.get_default_timezone())


def filtered_counterparties(tenant, params, *, today=None):
    # A customer deleted for good never shows again, not even under "all" or the archive.
    qs = Counterparty.objects.filter(tenant=tenant).exclude(
        is_active=False, phone_number__startswith=ERASED_PHONE_PREFIX,
    )
    active = (params.get('active') or 'true').lower()
    if active == 'true':
        qs = qs.filter(is_active=True)
    elif active == 'false':
        qs = qs.filter(is_active=False)
    search = (params.get('search') or '').strip()
    if search:
        qs = search_counterparties(qs, search)
    balance = params.get('balance_status')
    if balance == 'debtors' or params.get('has_debt', '').lower() in ('true', '1'):
        qs = qs.filter(Q(debt_balance_uzs__gt=0) | Q(debt_balance_usd__gt=0))
    elif balance == 'credit':
        qs = qs.filter(Q(debt_balance_uzs__lt=0) | Q(debt_balance_usd__lt=0))
    elif balance == 'settled':
        qs = qs.filter(debt_balance_uzs=0, debt_balance_usd=0)
    due = params.get('due_status')
    if due in DUE_STATUSES:
        today = today or counterparty_business_date()
        qs = qs.filter(Q(debt_balance_uzs__gt=0) | Q(debt_balance_usd__gt=0))
        if due == 'overdue':
            qs = qs.filter(debt_due_date__lt=today)
        elif due == 'today':
            qs = qs.filter(debt_due_date=today)
        elif due == 'soon':
            qs = qs.filter(debt_due_date__gt=today, debt_due_date__lte=today + timedelta(days=DUE_SOON_DAYS))
        elif due == 'future':
            qs = qs.filter(debt_due_date__gt=today + timedelta(days=DUE_SOON_DAYS))
        else:
            qs = qs.filter(debt_due_date__isnull=True)
    if params.get('ordering') == 'recent':
        # The till's customer picker: whoever bought here last comes first, then by name.
        from django.db.models import OuterRef, Subquery

        from apps.sales.models import Sale

        last_sale = Sale.objects.filter(tenant=tenant, counterparty=OuterRef('pk')).order_by('-created_at').values('created_at')[:1]
        return qs.annotate(last_sale_at=Subquery(last_sale)).order_by(F('last_sale_at').desc(nulls_last=True), 'name', 'pk')
    return qs.order_by('name', 'pk')
