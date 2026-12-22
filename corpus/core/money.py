"""Rupee amounts as integer paise, with the grouping conventions Indian issuers use."""

from __future__ import annotations

import re
from dataclasses import dataclass

_ONES = (
    "Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen "
    "Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen"
).split()
_TENS = "_ _ Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split()


def group_indian(value: int) -> str:
    """1234567 -> '12,34,567' (lakh/crore grouping)."""
    digits = str(value)
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    pairs = []
    while len(head) > 2:
        pairs.insert(0, head[-2:])
        head = head[:-2]
    if head:
        pairs.insert(0, head)
    return ",".join(pairs + [tail])


def group_international(value: int) -> str:
    """1234567 -> '1,234,567'."""
    return f"{value:,}"


@dataclass(frozen=True)
class MoneyFormat:
    """How an issuer prints amounts: grouping style plus optional affixes."""

    grouping: str = "indian"
    prefix: str = ""
    suffix: str = ""

    def digits(self, paise: int) -> str:
        if paise < 0:
            raise ValueError("negative amounts are rendered by the caller")
        rupees, rem = divmod(paise, 100)
        grouped = group_indian(rupees) if self.grouping == "indian" else group_international(rupees)
        return f"{grouped}.{rem:02d}"

    def format(self, paise: int) -> str:
        return f"{self.prefix}{self.digits(paise)}{self.suffix}"


_AMOUNT = re.compile(r"(\d[\d,]*)\.(\d{2})")


def parse_amount(text: str) -> int:
    """Parse the first amount in a rendered string back to paise."""
    match = _AMOUNT.search(text)
    if not match:
        raise ValueError(f"no amount in {text!r}")
    return int(match.group(1).replace(",", "")) * 100 + int(match.group(2))


def _below_hundred(n: int) -> str:
    if n < 20:
        return _ONES[n]
    tens, ones = divmod(n, 10)
    return _TENS[tens] + (f"-{_ONES[ones]}" if ones else "")


def _below_thousand(n: int) -> str:
    hundreds, rest = divmod(n, 100)
    parts = []
    if hundreds:
        parts.append(f"{_ONES[hundreds]} Hundred")
    if rest:
        parts.append(_below_hundred(rest))
    return " ".join(parts)


def rupees_in_words(rupees: int) -> str:
    """Indian-system number words: 1234567 -> 'Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven'."""
    if rupees == 0:
        return "Zero"
    parts = []
    crore, rupees = divmod(rupees, 10_000_000)
    lakh, rupees = divmod(rupees, 100_000)
    thousand, rupees = divmod(rupees, 1000)
    if crore:
        parts.append(f"{rupees_in_words(crore)} Crore")
    if lakh:
        parts.append(f"{_below_hundred(lakh)} Lakh")
    if thousand:
        parts.append(f"{_below_hundred(thousand)} Thousand")
    if rupees:
        parts.append(_below_thousand(rupees))
    return " ".join(parts)


def amount_in_words(paise: int, style: str = "rupees-only") -> str:
    rupees, rem = divmod(paise, 100)
    words = rupees_in_words(rupees)
    if style == "inr-only":
        base = f"INR {words}"
    else:
        base = f"Rupees {words}"
    if rem:
        base += f" and {_below_hundred(rem)} Paise"
    return f"{base} Only"
