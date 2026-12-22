"""Per-document layout styles, drawn from the issuer's house style plus seeded variation."""

from __future__ import annotations

import random

from ..docs.base import Style
from .fonts import SANS, SERIF, supports

DATE_FORMATS = ("%d-%m-%Y", "%d-%m-%Y", "%d-%m-%Y", "%d/%m/%Y", "%d %b %Y")


def make_style(rng: random.Random, doc_type: str, accent: str) -> Style:
    if doc_type in ("marksheet", "certificate"):
        body = rng.choice(SERIF + SANS[:2])
        heading = rng.choice(SERIF)
    else:
        body = rng.choice(SANS + ("liberation-serif",))
        heading = rng.choice((body,) + SANS + ("noto-serif",))
    numbers = "roboto-mono" if doc_type == "bank-statement" and rng.random() < 0.2 else body
    size = {
        "bank-statement": rng.uniform(7.4, 8.6),
        "salary-slip": rng.uniform(8.4, 9.6),
        "marksheet": rng.uniform(8.6, 9.8),
        "certificate": rng.uniform(11.0, 13.0),
        "invoice": rng.uniform(8.0, 9.2),
    }[doc_type]
    currency = "₹" if supports(body, "₹") and supports(numbers, "₹") and rng.random() < 0.6 else rng.choice(("INR", "Rs."))
    return Style(
        body=body,
        heading=heading,
        numbers=numbers,
        accent=accent,
        table=rng.choice(("grid", "zebra", "rules")),
        size=round(size, 1),
        header_align=rng.choice(("left", "center")),
        variant=rng.randrange(3),
        extras={
            "date_format": rng.choice(DATE_FORMATS),
            "currency": currency,
            "landscape": doc_type == "certificate" and rng.random() < 0.5,
            "tint": rng.choice((0.06, 0.08, 0.10)),
        },
    )
