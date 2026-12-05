from decimal import Decimal

import pytest

from apps.core.formatting import NBSP, format_money, format_number, format_quantity, format_usd


@pytest.mark.parametrize(
    "value, expected",
    [
        (16576000, f"16{NBSP}576{NBSP}000"),
        (Decimal("12800.00"), f"12{NBSP}800"),
        (Decimal("1250.50"), f"1{NBSP}250,5"),
        ("999", "999"),
        (Decimal("-4955500"), f"-4{NBSP}955{NBSP}500"),
        (Decimal("0.125"), "0,13"),
        (Decimal("-0.001"), "0"),
        (None, "0"),
        ("not a number", "0"),
        (Decimal("NaN"), "0"),
    ],
)
def test_numbers_use_the_notation_of_the_web_pages(value, expected):
    assert format_number(value) == expected


def test_money_carries_its_currency_in_one_fixed_place():
    assert format_money(Decimal("12000000.00"), "UZS") == f"12{NBSP}000{NBSP}000 UZS"
    assert format_money(Decimal("14500.00")) == f"14{NBSP}500 UZS"
    assert format_money(Decimal("1500"), "USD") == "$1,500.00"
    assert format_usd(Decimal("-7")) == "-$7.00"
    assert format_usd(Decimal("1234567.891")) == "$1,234,567.89"
    assert format_usd(None) == "$0.00"


def test_quantities_keep_three_places_and_drop_empty_ones():
    assert format_quantity(Decimal("5.000"), "dona") == "5 dona"
    assert format_quantity(Decimal("1.375"), "kg") == "1,375 kg"
    assert format_quantity(Decimal("1250.500")) == f"1{NBSP}250,5"
