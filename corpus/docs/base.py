"""Shared document model: rendered field strings, forgeries and arithmetic checks."""

from __future__ import annotations

import random
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from typing import ClassVar, Iterator


@dataclass(frozen=True)
class Change:
    """One rendered string that differs between the genuine and the forged document."""

    field: str
    original: str
    forged: str


@dataclass(frozen=True)
class Forgery:
    """A candidate edit: the targeted field first, then any recomputed totals."""

    changes: tuple[Change, ...]
    consistent: bool

    @property
    def primary(self) -> Change:
        return self.changes[0]

    def forged_texts(self, texts: dict[str, str]) -> dict[str, str]:
        out = dict(texts)
        for change in self.changes:
            out[change.field] = change.forged
        return out


@dataclass
class Style:
    """Layout knobs shared by both renderers so one document looks alike in each."""

    body: str
    heading: str
    numbers: str
    accent: str
    table: str
    size: float
    header_align: str = "left"
    variant: int = 0
    extras: dict = field(default_factory=dict)


class Document(ABC):
    doc_type: ClassVar[str]
    code: ClassVar[str]

    doc_id: str
    issued: datetime
    style: Style

    @abstractmethod
    def texts(self) -> dict[str, str]:
        """Every registered field string, keyed by field name."""

    @abstractmethod
    def alignment(self, key: str) -> str:
        """'left', 'right' or 'center': how the renderer anchors this field."""

    @abstractmethod
    def primary_candidates(self, rng: random.Random, consistent: bool) -> Iterator[tuple[str, object]]:
        """Yield (field, new numeric value) proposals for the targeted edit."""

    @abstractmethod
    def with_value(self, key: str, value: object) -> "Document":
        """A copy with one input changed and every dependent figure recomputed."""

    @abstractmethod
    def format_value(self, key: str, value: object) -> str:
        """Render a proposed value exactly as this issuer would print it in that field."""

    @abstractmethod
    def is_consistent(self, texts: dict[str, str]) -> bool:
        """Do the printed figures still add up?"""

    @property
    @abstractmethod
    def title(self) -> str:
        """Document title as the issuer's system would set it in /Info."""

    @property
    @abstractmethod
    def creator(self) -> str:
        """The issuing application as recorded in /Info /Creator."""

    @property
    def author(self) -> str:
        return ""

    def forgeries(self, rng: random.Random, consistent: bool) -> Iterator[Forgery]:
        texts = self.texts()
        for key, value in self.primary_candidates(rng, consistent):
            forged_primary = self.format_value(key, value)
            if forged_primary == texts[key]:
                continue
            if consistent:
                other = self.with_value(key, value).texts()
                changes = [Change(key, texts[key], other[key])]
                changes += [
                    Change(name, texts[name], other[name])
                    for name in texts
                    if name != key and other.get(name) != texts[name]
                ]
                forgery = Forgery(tuple(changes), True)
            else:
                forgery = Forgery((Change(key, texts[key], forged_primary),), False)
            if self.is_consistent(forgery.forged_texts(texts)) == consistent:
                yield forgery


def bump_leading_digit(rng: random.Random, digits: str, up: bool) -> str:
    """Replace the most significant digit, the classic one-keystroke inflation."""
    lead = int(digits[0])
    choices = [d for d in range(1, 10) if (d > lead if up else d < lead)]
    if not choices:
        return digits
    return str(rng.choice(choices)) + digits[1:]


def inflate_paise(rng: random.Random, paise: int) -> list[int]:
    """Plausible forged values for an amount someone wants to look larger."""
    rupees, rem = divmod(paise, 100)
    digits = str(rupees)
    options = []
    bumped = bump_leading_digit(rng, digits, up=True)
    if bumped != digits:
        options.append(int(bumped) * 100 + rem)
    if len(digits) >= 2:
        second = list(digits)
        second[1] = str(rng.choice([d for d in range(10) if d != int(digits[1])]))
        candidate = int("".join(second))
        if candidate > rupees:
            options.append(candidate * 100 + rem)
    options.append(int(str(rng.randint(1, 4)) + digits) * 100 + rem)
    rng.shuffle(options)
    return options


def deflate_paise(rng: random.Random, paise: int) -> list[int]:
    """Plausible forged values for an amount someone wants to look smaller."""
    rupees, rem = divmod(paise, 100)
    digits = str(rupees)
    options = []
    bumped = bump_leading_digit(rng, digits, up=False)
    if bumped != digits:
        options.append(int(bumped) * 100 + rem)
    if len(digits) >= 3:
        options.append(int(digits[1:]) * 100 + rem)
    rng.shuffle(options)
    return [value for value in options if value > 0]
