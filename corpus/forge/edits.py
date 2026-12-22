"""Low-level edit primitives shared by the tampering techniques.

* ``splice_block``: rewrite the glyphs of an existing text object inside its
  content stream (what a PDF editor's "edit text" does).
* ``overlay_ops``: paint a background-coloured box over a figure and draw a
  replacement on top (white-out and retype).
"""

from __future__ import annotations

from dataclasses import dataclass

from ..pdf.content import PdfString, encode_string
from ..pdf.fonts import FontInfo
from ..pdf.locate import BoundField
from ..pdf.textruns import TextBlock, text_width

POSITIONING_OPS = {"Td", "TD", "T*", "Tc", "Tw", "Tz", "TL", "Ts", "Tj", "TJ"}


class EditError(RuntimeError):
    """The requested edit cannot be expressed faithfully (missing glyphs, unusual text object)."""


def fmt(value: float) -> str:
    text = f"{value:.4f}".rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def rgb_ops(rgb: tuple[float, float, float], stroke: bool = False) -> bytes:
    op = "RG" if stroke else "rg"
    return f"{fmt(rgb[0])} {fmt(rgb[1])} {fmt(rgb[2])} {op}".encode("ascii")


@dataclass
class Splice:
    start: int
    stop: int
    data: bytes


def apply_splices(data: bytes, splices: list[Splice]) -> bytes:
    ordered = sorted(splices, key=lambda s: s.start, reverse=True)
    for previous, current in zip(ordered, ordered[1:]):
        if current.stop > previous.start:
            raise EditError("overlapping edits in one content stream")
    for splice in ordered:
        data = data[: splice.start] + splice.data + data[splice.stop :]
    return data


def old_extent(block: TextBlock) -> float:
    """Advance of the existing text object, in its own text-space units."""
    a = block.user_matrix[0] or 1.0
    return (block.end[0] - block.origin[0]) / a


def anchor_shift(align: str, old: float, new: float) -> float:
    if align == "right":
        return old - new
    if align == "center":
        return (old - new) / 2
    return 0.0


def _check_simple_block(block: TextBlock) -> None:
    first, last = block.shows[0].op, block.shows[-1].op
    inside = [op for op in block.ops if first.start <= op.start and op.end <= last.end]
    for op in inside:
        if op.operator not in POSITIONING_OPS:
            raise EditError(f"text object mixes {op.operator} between glyphs")


def splice_block(
    block: TextBlock,
    forged: str,
    align: str,
    mode: str,
    substitute: tuple[str, FontInfo] | None = None,
) -> list[Splice]:
    """Replace the glyphs of a text object.

    ``mode='inplace'`` swaps glyph codes one for one and leaves every position
    untouched (a byte-level edit). ``mode='reflow'`` rewrites the run as one
    show operator and moves its start so the column alignment is kept, the way
    an editor re-sets an edited line.
    """
    _check_simple_block(block)
    font = substitute[1] if substitute else block.font
    encoded = font.encode(forged, prefer=frozenset() if substitute else frozenset(block.codes))
    if encoded is None:
        raise EditError(f"{forged!r} needs glyphs missing from {font.base_font}")
    codes = font.split(encoded)
    hex_form = block.shows[0].hex_strings
    if mode == "inplace" and substitute is None:
        total = sum(len(show.codes) for show in block.shows)
        if total != len(codes):
            raise EditError("in-place edit needs the same glyph count")
        splices = []
        cursor = 0
        for show in block.shows:
            chunk = b"".join(codes[cursor : cursor + len(show.codes)])
            cursor += len(show.codes)
            splices.append(Splice(show.op.start, show.op.end, _show_bytes(show.op, chunk, hex_form)))
        return splices
    new_advance = text_width(font, codes, block.size, block.hscale, block.char_space)
    shift = anchor_shift(align, old_extent(block), new_advance)
    parts = []
    if substitute:
        parts.append(f"/{substitute[0]} {fmt(block.size)} Tf".encode("ascii"))
    if abs(shift) > 1e-4:
        parts.append(f"{fmt(shift)} 0 Td".encode("ascii"))
    parts.append(encode_string(encoded, hex_form if not substitute else False) + b" Tj")
    if substitute:
        parts.append(f"/{block.font_resource} {fmt(block.size)} Tf".encode("ascii"))
    first, last = block.shows[0].op, block.shows[-1].op
    return [Splice(first.start, last.end, b"\n".join(parts))]


def _show_bytes(op, chunk: bytes, hex_form: bool) -> bytes:
    if op.operator == "TJ":
        items = []
        remaining = chunk
        for item in op.operands[0]:
            if isinstance(item, PdfString):
                take, remaining = remaining[: len(item.raw)], remaining[len(item.raw) :]
                items.append(encode_string(take, hex_form))
            else:
                items.append(fmt(float(item)).encode("ascii"))
        return b"[" + b" ".join(items) + b"] TJ"
    return encode_string(chunk, hex_form) + b" Tj"


def cover_padding(em: float) -> tuple[float, float]:
    """Margins that keep anti-aliased glyph edges from peeking past a cover box."""
    return max(0.6, em * 0.08), max(0.8, em * 0.14)


@dataclass
class Overlay:
    ops: bytes
    cover: tuple[float, float, float, float]
    text_origin: tuple[float, float]


def overlay_ops(
    target: BoundField,
    forged: str,
    align: str,
    background: tuple[float, float, float],
    font_resource: str | None = None,
    font: FontInfo | None = None,
) -> Overlay:
    """Content that hides ``target`` under a filled box and draws ``forged`` in its place."""
    block = target.block
    same_font = font is None
    font = font or block.font
    font_resource = font_resource or block.font_resource
    encoded = font.encode(forged, prefer=frozenset(block.codes) if same_font else frozenset())
    if encoded is None:
        raise EditError(f"{forged!r} needs glyphs missing from {font.base_font}")
    codes = font.split(encoded)
    a, b, c, d, _, _ = block.user_matrix
    new_user = text_width(font, codes, block.size, block.hscale, block.char_space) * a
    old_user = block.end[0] - block.origin[0]
    x = block.origin[0] + anchor_shift(align, old_user, new_user)
    y = block.origin[1]
    pad_x, pad_y = cover_padding(block.em)
    x0 = min(block.bbox[0], x) - pad_x
    x1 = max(block.bbox[2], x + new_user) + pad_x
    y0 = block.bbox[1] - pad_y
    y1 = block.bbox[3] + pad_y
    hex_form = block.shows[0].hex_strings if same_font else False
    lines = [
        b"q",
        rgb_ops(background),
        f"{fmt(x0)} {fmt(y0)} {fmt(x1 - x0)} {fmt(y1 - y0)} re f".encode("ascii"),
        b"Q",
        b"q",
        block.fill_ops,
        b"BT",
        f"/{font_resource} {fmt(block.size)} Tf".encode("ascii"),
        f"{fmt(a)} {fmt(b)} {fmt(c)} {fmt(d)} {fmt(x)} {fmt(y)} Tm".encode("ascii"),
        encode_string(encoded, hex_form) + b" Tj",
        b"ET",
        b"Q",
    ]
    return Overlay(b"\n".join(lines) + b"\n", (x0, y0, x1, y1), (x, y))
