"""Decode and encode text for the fonts found in our producers' output.

Covers simple TrueType subsets (ReportLab), Type0/Identity-H CID fonts
(Chromium/Skia) and non-embedded standard-14 fonts. Encoding goes through
the font's own ToUnicode map, so an edit can only use glyphs that are
actually present in the embedded subset, which is the same constraint a
real editor faces.
"""

from __future__ import annotations

from dataclasses import dataclass

import pikepdf
from reportlab.pdfbase import pdfmetrics

from .content import Name, PdfString, parse_operations

STANDARD_14 = {
    "Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique",
    "Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic",
    "Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique",
    "Symbol", "ZapfDingbats",
}


@dataclass(frozen=True)
class Metrics:
    ascent: float
    descent: float
    cap_height: float


def _hex_to_int(raw: bytes) -> int:
    return int.from_bytes(raw, "big") if raw else 0


def _utf16(raw: bytes) -> str:
    return raw.decode("utf-16-be", errors="replace")


def parse_tounicode(data: bytes) -> tuple[dict[bytes, str], list[int]]:
    """Return (code -> text, code byte lengths) from a ToUnicode CMap."""
    mapping: dict[bytes, str] = {}
    lengths: set[int] = set()
    for op in parse_operations(data):
        operands = op.operands
        if op.operator == "endcodespacerange":
            for lo in operands[0::2]:
                if isinstance(lo, PdfString):
                    lengths.add(len(lo.raw))
        elif op.operator == "endbfchar":
            for src, dst in zip(operands[0::2], operands[1::2]):
                if isinstance(src, PdfString) and isinstance(dst, PdfString):
                    mapping[src.raw] = _utf16(dst.raw)
        elif op.operator == "endbfrange":
            for i in range(0, len(operands) - 2, 3):
                lo, hi, dst = operands[i], operands[i + 1], operands[i + 2]
                if not (isinstance(lo, PdfString) and isinstance(hi, PdfString)):
                    continue
                width = len(lo.raw)
                start, stop = _hex_to_int(lo.raw), _hex_to_int(hi.raw)
                for offset, code in enumerate(range(start, stop + 1)):
                    key = code.to_bytes(width, "big")
                    if isinstance(dst, list):
                        if offset < len(dst) and isinstance(dst[offset], PdfString):
                            mapping[key] = _utf16(dst[offset].raw)
                    elif isinstance(dst, PdfString):
                        base = bytearray(dst.raw)
                        value = _hex_to_int(bytes(base[-2:])) + offset
                        mapping[key] = _utf16(bytes(base[:-2]) + value.to_bytes(2, "big"))
    return mapping, sorted(lengths) or [1]


class FontInfo:
    """Encoding, decoding and width lookup for one PDF font dictionary."""

    def __init__(self, font: pikepdf.Dictionary):
        self.subtype = str(font.get("/Subtype", "/Type1"))[1:]
        self.base_font = str(font.get("/BaseFont", "/Unknown"))[1:]
        self.is_type0 = self.subtype == "Type0"
        self.unicode: dict[bytes, str] = {}
        self.code_lengths = [2] if self.is_type0 else [1]
        tounicode = font.get("/ToUnicode")
        if isinstance(tounicode, pikepdf.Stream):
            self.unicode, self.code_lengths = parse_tounicode(tounicode.read_bytes())
            if self.is_type0:
                self.code_lengths = [2]
        self.reverse: dict[str, list[bytes]] = {}
        for code, text in self.unicode.items():
            if text and text != "\x00" and len(text) == 1:
                self.reverse.setdefault(text, []).append(code)
        self._widths: dict[int, float] = {}
        self._default_width = 0.0
        self._standard = None
        descriptor = None
        if self.is_type0:
            descendant = font.DescendantFonts[0]
            descriptor = descendant.get("/FontDescriptor")
            self._default_width = float(descendant.get("/DW", 1000))
            self._load_cid_widths(descendant.get("/W"))
        else:
            descriptor = font.get("/FontDescriptor")
            widths = font.get("/Widths")
            if widths is not None:
                first = int(font.get("/FirstChar", 0))
                for index, width in enumerate(widths):
                    self._widths[first + index] = float(width)
                if descriptor is not None:
                    self._default_width = float(descriptor.get("/MissingWidth", 0))
            elif self.base_font in STANDARD_14:
                self._standard = self.base_font
        self.embedded = descriptor is not None and any(
            key in descriptor for key in ("/FontFile", "/FontFile2", "/FontFile3")
        )
        if descriptor is not None:
            self.metrics = Metrics(
                float(descriptor.get("/Ascent", 750)),
                float(descriptor.get("/Descent", -250)),
                float(descriptor.get("/CapHeight", descriptor.get("/Ascent", 700))),
            )
        else:
            self.metrics = Metrics(718.0, -207.0, 718.0)

    def _load_cid_widths(self, w) -> None:
        if w is None:
            return
        items = list(w)
        i = 0
        while i < len(items):
            first = int(items[i])
            nxt = items[i + 1]
            if isinstance(nxt, pikepdf.Array):
                for offset, width in enumerate(nxt):
                    self._widths[first + offset] = float(width)
                i += 2
            else:
                last, width = int(nxt), float(items[i + 2])
                for cid in range(first, last + 1):
                    self._widths[cid] = width
                i += 3

    def split(self, raw: bytes) -> list[bytes]:
        length = max(self.code_lengths) if self.is_type0 else 1
        return [raw[i : i + length] for i in range(0, len(raw), length)]

    def decode_code(self, code: bytes) -> str:
        if code in self.unicode:
            text = self.unicode[code]
            return "" if text == "\x00" else text
        if self.is_type0:
            return "\ufffd"
        return code.decode("cp1252", errors="replace")

    def decode(self, raw: bytes) -> str:
        return "".join(self.decode_code(code) for code in self.split(raw))

    def width(self, code: bytes) -> float:
        """Glyph advance in 1/1000 text-space units."""
        if self._standard is not None:
            char = code.decode("cp1252", errors="replace")
            return pdfmetrics.stringWidth(char, self._standard, 1000)
        return self._widths.get(_hex_to_int(code), self._default_width)

    def can_encode(self, text: str) -> bool:
        return self.encode(text) is not None

    def encode(self, text: str, prefer: set[bytes] | frozenset[bytes] = frozenset()) -> bytes | None:
        """Encode text with glyphs present in this font, or None if impossible."""
        if self._standard is not None or (not self.unicode and not self.is_type0):
            try:
                return text.encode("cp1252")
            except UnicodeEncodeError:
                return None
        out = bytearray()
        for char in text:
            codes = self.reverse.get(char)
            if not codes:
                return None
            chosen = next((code for code in codes if code in prefer), codes[0])
            out += chosen
        return bytes(out)


def resolve_font(resources: pikepdf.Dictionary, name: str) -> pikepdf.Dictionary | None:
    fonts = resources.get("/Font") if resources is not None else None
    if fonts is None:
        return None
    return fonts.get("/" + name)


def font_name(operand) -> str:
    return operand.value if isinstance(operand, Name) else str(operand)
