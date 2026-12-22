"""Deterministic randomness derived from a build seed.

Every random decision in the corpus is drawn from an RNG keyed on the build
seed plus a stable purpose string, so a rebuild with the same arguments
produces byte-identical files regardless of build order.
"""

from __future__ import annotations

import hashlib
import random
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def _digest(parts: tuple[object, ...]) -> bytes:
    material = "\x1f".join(str(part) for part in parts).encode("utf-8")
    return hashlib.sha256(material).digest()


def derive_int(*parts: object) -> int:
    return int.from_bytes(_digest(parts)[:8], "big")


def derive_bytes(length: int, *parts: object) -> bytes:
    out = b""
    counter = 0
    while len(out) < length:
        out += _digest((*parts, counter))
        counter += 1
    return out[:length]


def rng_for(*parts: object) -> random.Random:
    return random.Random(derive_int(*parts))


def pdf_date(moment: datetime) -> str:
    """Format a timezone-aware datetime as a PDF date string."""
    offset = moment.utcoffset() or timedelta(0)
    minutes = int(offset.total_seconds() // 60)
    sign = "+" if minutes >= 0 else "-"
    hh, mm = divmod(abs(minutes), 60)
    return moment.strftime("D:%Y%m%d%H%M%S") + f"{sign}{hh:02d}'{mm:02d}'"


def random_moment(rng: random.Random, start: datetime, end: datetime) -> datetime:
    span = int((end - start).total_seconds())
    return start + timedelta(seconds=rng.randrange(max(span, 1)))
