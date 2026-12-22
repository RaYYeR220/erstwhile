"""Bind registered document fields to the text objects that render them."""

from __future__ import annotations

import io
import unicodedata
from collections import Counter
from dataclasses import dataclass

import pikepdf

from .textruns import TextBlock, document_blocks


class LocateError(RuntimeError):
    pass


@dataclass
class BoundField:
    key: str
    text: str
    block: TextBlock

    @property
    def page(self) -> int:
        return self.block.page


def normalize(text: str) -> str:
    """Compare text the way a reader sees it: ligatures expanded, whitespace collapsed."""
    return " ".join(unicodedata.normalize("NFKC", text).split())


def bind_fields(data: bytes, keys: list[str], texts: dict[str, str]) -> dict[str, BoundField]:
    """Walk text objects in paint order and pair each registered field with its object.

    Raises when a field string occurs in more text objects than there are fields
    carrying it, because the pairing would then be ambiguous.
    """
    with pikepdf.open(io.BytesIO(data)) as pdf:
        blocks = document_blocks(pdf)
    texts_in_order = [normalize(texts[key]) for key in keys if texts.get(key)]
    wanted = Counter(texts_in_order)
    present = Counter(normalize(block.text) for block in blocks if normalize(block.text) in wanted)
    for text, count in wanted.items():
        if present.get(text, 0) != count:
            raise LocateError(f"{text!r} drawn {present.get(text, 0)} times but registered {count} times")
    bound: dict[str, BoundField] = {}
    pointer = 0
    for key in keys:
        target = normalize(texts.get(key, ""))
        if not target:
            continue
        index = pointer
        while index < len(blocks) and normalize(blocks[index].text) != target:
            index += 1
        if index == len(blocks):
            raise LocateError(f"field {key}={target!r} not found in paint order")
        bound[key] = BoundField(key, texts[key], blocks[index])
        pointer = index + 1
    return bound
