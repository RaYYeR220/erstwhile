"""Interpret page content streams into positioned text blocks.

A text block is one BT ... ET object. Both producers we use emit one text
object per drawn string (ReportLab's drawString, Skia's text node), which is
the unit an editor works on. Each block carries its byte span in the
decoded stream, its decoded text, and its geometry in default user space.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import pikepdf

from .content import Name, Operation, PdfString, parse_operations
from .fonts import FontInfo, font_name

Matrix = tuple[float, float, float, float, float, float]
IDENTITY: Matrix = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
FILL_COLOR_OPS = {"rg", "g", "k", "sc", "scn"}


def mul(m: Matrix, n: Matrix) -> Matrix:
    a, b, c, d, e, f = m
    A, B, C, D, E, F = n
    return (a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F)


def apply(m: Matrix, x: float, y: float) -> tuple[float, float]:
    a, b, c, d, e, f = m
    return (x * a + y * c + e, x * b + y * d + f)


def translate(tx: float, ty: float) -> Matrix:
    return (1.0, 0.0, 0.0, 1.0, tx, ty)


@dataclass
class Show:
    op: Operation
    text: str
    codes: list[bytes]
    matrix: Matrix
    advance: float
    hex_strings: bool


@dataclass
class TextBlock:
    page: int
    stream: int
    ops: list[Operation]
    shows: list[Show]
    font_resource: str
    font: FontInfo
    size: float
    hscale: float
    char_space: float
    fill_ops: bytes
    ctm: Matrix
    text: str = ""
    bbox: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    origin: tuple[float, float] = (0.0, 0.0)
    end: tuple[float, float] = (0.0, 0.0)
    codes: set[bytes] = field(default_factory=set)

    @property
    def start(self) -> int:
        return self.ops[0].start

    @property
    def stop(self) -> int:
        return self.ops[-1].end

    @property
    def user_matrix(self) -> Matrix:
        """Text-space to default-user-space matrix at the first glyph."""
        return self.shows[0].matrix

    @property
    def scale(self) -> float:
        a, b, *_ = self.user_matrix
        return (a * a + b * b) ** 0.5

    @property
    def em(self) -> float:
        """Effective font size in default user space."""
        return self.size * self.scale

    @property
    def baseline(self) -> float:
        return self.origin[1]


@dataclass
class _TextState:
    char_space: float = 0.0
    word_space: float = 0.0
    hscale: float = 1.0
    leading: float = 0.0
    font: str | None = None
    size: float = 0.0
    rise: float = 0.0


def content_streams(page: pikepdf.Page) -> list[pikepdf.Stream]:
    contents = page.obj.get("/Contents")
    if contents is None:
        return []
    if isinstance(contents, pikepdf.Array):
        return [item for item in contents]
    return [contents]


def _number(value) -> float:
    return float(value)


def _show_items(op: Operation) -> list:
    if op.operator == "TJ":
        return list(op.operands[0])
    if op.operator == '"':
        return [op.operands[2]]
    return [op.operands[0]]


def page_blocks(page: pikepdf.Page, page_index: int) -> list[TextBlock]:
    resources = page.obj.get("/Resources")
    fonts_dict = resources.get("/Font") if resources is not None else None
    font_cache: dict[str, FontInfo] = {}

    def font_for(name: str) -> FontInfo:
        if name not in font_cache:
            font_cache[name] = FontInfo(fonts_dict["/" + name])
        return font_cache[name]

    blocks: list[TextBlock] = []
    ctm: Matrix = IDENTITY
    stack: list[tuple[Matrix, bytes, _TextState]] = []
    fill_ops = b"0 g"
    color_space = b""
    ts = _TextState()
    tm: Matrix = IDENTITY
    tlm: Matrix = IDENTITY
    current: TextBlock | None = None
    block_ops: list[Operation] = []
    block_shows: list[Show] = []

    for stream_index, stream in enumerate(content_streams(page)):
        data = stream.read_bytes()
        for op in parse_operations(data):
            name = op.operator
            if current is not None or name == "BT":
                block_ops.append(op)
            if name == "q":
                stack.append((ctm, fill_ops, _TextState(**vars(ts))))
            elif name == "Q":
                if stack:
                    ctm, fill_ops, ts = stack.pop()
            elif name == "cm":
                ctm = mul(tuple(_number(v) for v in op.operands), ctm)
            elif name in ("cs",):
                color_space = data[op.start : op.end]
            elif name in FILL_COLOR_OPS:
                raw = data[op.start : op.end]
                fill_ops = (color_space + b" " + raw).strip() if name in ("sc", "scn") else raw
            elif name == "BT":
                tm = tlm = IDENTITY
                current = TextBlock(page_index, stream_index, [], [], "", None, 0.0, 1.0, 0.0, fill_ops, ctm)
                block_ops = [op]
                block_shows = []
            elif name == "ET" and current is not None:
                current.ops = block_ops
                current.shows = block_shows
                if block_shows:
                    _finish_block(current)
                    blocks.append(current)
                current = None
            elif name == "Tf":
                ts.font = font_name(op.operands[0])
                ts.size = _number(op.operands[1])
            elif name == "Tc":
                ts.char_space = _number(op.operands[0])
            elif name == "Tw":
                ts.word_space = _number(op.operands[0])
            elif name == "Tz":
                ts.hscale = _number(op.operands[0]) / 100.0
            elif name == "TL":
                ts.leading = _number(op.operands[0])
            elif name == "Ts":
                ts.rise = _number(op.operands[0])
            elif name == "Tm":
                tm = tlm = tuple(_number(v) for v in op.operands)
            elif name in ("Td", "TD"):
                tx, ty = _number(op.operands[0]), _number(op.operands[1])
                if name == "TD":
                    ts.leading = -ty
                tm = tlm = mul(translate(tx, ty), tlm)
            elif name == "T*":
                tm = tlm = mul(translate(0, -ts.leading), tlm)
            elif name in ("Tj", "TJ", "'", '"') and current is not None:
                if name in ("'", '"'):
                    if name == '"':
                        ts.word_space = _number(op.operands[0])
                        ts.char_space = _number(op.operands[1])
                    tm = tlm = mul(translate(0, -ts.leading), tlm)
                font = font_for(ts.font)
                if not block_shows:
                    current.font_resource = ts.font
                    current.font = font
                    current.size = ts.size
                    current.hscale = ts.hscale
                    current.char_space = ts.char_space
                    current.fill_ops = fill_ops
                    current.ctm = ctm
                matrix = mul(mul(translate(0, ts.rise), tm), ctm)
                advance = 0.0
                text = []
                codes: list[bytes] = []
                hex_strings = False
                for item in _show_items(op):
                    if isinstance(item, PdfString):
                        hex_strings = hex_strings or item.hex
                        for code in font.split(item.raw):
                            glyph = font.width(code) / 1000.0 * ts.size + ts.char_space
                            if len(code) == 1 and code == b" ":
                                glyph += ts.word_space
                            advance += glyph * ts.hscale
                            text.append(font.decode_code(code))
                            codes.append(code)
                    elif isinstance(item, (int, float)):
                        advance -= item / 1000.0 * ts.size * ts.hscale
                block_shows.append(Show(op, "".join(text), codes, matrix, advance, hex_strings))
                tm = mul(translate(advance, 0), tm)
    return blocks


def _finish_block(block: TextBlock) -> None:
    font = block.font
    asc = max(font.metrics.cap_height, 600.0) / 1000.0
    desc = -max(abs(font.metrics.descent), 150.0) / 1000.0
    xs: list[float] = []
    ys: list[float] = []
    for show in block.shows:
        size_y = block.size
        for x, y in ((0.0, desc * size_y), (show.advance, desc * size_y), (0.0, asc * size_y), (show.advance, asc * size_y)):
            px, py = apply(show.matrix, x, y)
            xs.append(px)
            ys.append(py)
        block.codes.update(show.codes)
    block.text = "".join(show.text for show in block.shows)
    block.bbox = (min(xs), min(ys), max(xs), max(ys))
    block.origin = apply(block.shows[0].matrix, 0.0, 0.0)
    last = block.shows[-1]
    block.end = apply(last.matrix, last.advance, 0.0)


def document_blocks(pdf: pikepdf.Pdf) -> list[TextBlock]:
    blocks: list[TextBlock] = []
    for index, page in enumerate(pdf.pages):
        blocks.extend(page_blocks(page, index))
    return blocks


def text_width(font: FontInfo, codes: list[bytes], size: float, hscale: float = 1.0, char_space: float = 0.0) -> float:
    return sum((font.width(code) / 1000.0 * size + char_space) * hscale for code in codes)


__all__ = ["TextBlock", "Show", "page_blocks", "document_blocks", "mul", "apply", "translate", "text_width", "Name"]
