"""Reading ILBI Excel exports in tests: the table sits under an optional title block."""

import re


def header_row(sheet):
    """The header row number: the row just above the frozen pane."""
    return int(re.sub(r"\D", "", sheet.freeze_panes)) - 1


def table(sheet):
    """(header, data rows) of a data sheet; the rows stop at the blank row above the totals."""
    values = list(sheet.values)
    first = header_row(sheet)
    rows = []
    for row in values[first:]:
        if all(cell is None for cell in row):
            break
        rows.append(row)
    return values[first - 1], rows


def footer(sheet):
    """{label: row} for the totals written under the table."""
    _, rows = table(sheet)
    values = list(sheet.values)[header_row(sheet) + len(rows) + 1:]
    return {row[0]: row for row in values if row and row[0] is not None}
