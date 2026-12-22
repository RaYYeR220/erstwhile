"""ReportLab drawing toolkit shared by the per-document layouts."""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from datetime import datetime

from reportlab.lib.colors import Color, HexColor, white
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen.canvas import Canvas

from ..docs.base import Style
from .fonts import register_reportlab


@dataclass
class Placement:
    key: str
    page: int
    x: float
    y: float


class _FixedClock:
    """Stands in for ReportLab's TimeStamp so /CreationDate comes from the document, not the wall clock."""

    def __init__(self, moment: datetime):
        offset = moment.utcoffset()
        minutes = int(offset.total_seconds() // 60) if offset else 0
        self.t = moment.timestamp()
        self.lt = moment.timetuple()
        self.YMDhms = (moment.year, moment.month, moment.day, moment.hour, moment.minute, moment.second)
        self.dhh = minutes // 60 if minutes >= 0 else -((-minutes) // 60)
        self.dmm = abs(minutes) % 60
        self.tzname = ""


def tint(hex_color: str, amount: float) -> Color:
    base = HexColor(hex_color)
    return Color(1 - (1 - base.red) * amount, 1 - (1 - base.green) * amount, 1 - (1 - base.blue) * amount)


@dataclass
class Pen:
    canvas: Canvas
    style: Style
    width: float
    height: float
    placements: list[Placement] = field(default_factory=list)
    page: int = 1

    def __post_init__(self):
        for key in {self.style.body, self.style.heading, self.style.numbers}:
            register_reportlab(key)

    def font(self, role: str = "body", bold: bool = False) -> str:
        family = {"body": self.style.body, "heading": self.style.heading, "numbers": self.style.numbers}[role]
        return register_reportlab(family).rl_name(bold)

    def measure(self, text: str, role: str = "body", bold: bool = False, size: float | None = None) -> float:
        return pdfmetrics.stringWidth(text, self.font(role, bold), size or self.style.size)

    def text(self, x: float, y: float, text: str, role: str = "body", bold: bool = False,
             size: float | None = None, color: str | Color = "#111111", align: str = "left") -> float:
        c = self.canvas
        c.setFont(self.font(role, bold), size or self.style.size)
        c.setFillColor(HexColor(color) if isinstance(color, str) else color)
        if align == "right":
            c.drawRightString(x, y, text)
        elif align == "center":
            c.drawCentredString(x, y, text)
        else:
            c.drawString(x, y, text)
        return self.measure(text, role, bold, size)

    def field(self, key: str, x: float, y: float, text: str, role: str = "numbers", bold: bool = False,
              size: float | None = None, color: str | Color = "#111111", align: str = "right") -> float:
        if not text:
            return 0.0
        self.placements.append(Placement(key, self.page, x, y))
        return self.text(x, y, text, role, bold, size, color, align)

    def fit(self, text: str, max_width: float, role: str = "body", bold: bool = False, size: float | None = None) -> str:
        if self.measure(text, role, bold, size) <= max_width:
            return text
        while text and self.measure(text + "..", role, bold, size) > max_width:
            text = text[:-1]
        return text.rstrip() + ".."

    def rule(self, x0: float, y: float, x1: float, width: float = 0.5, color: str | Color = "#999999") -> None:
        c = self.canvas
        c.setStrokeColor(HexColor(color) if isinstance(color, str) else color)
        c.setLineWidth(width)
        c.line(x0, y, x1, y)

    def box(self, x: float, y: float, w: float, h: float, fill: Color | str | None = None,
            stroke: Color | str | None = None, width: float = 0.5) -> None:
        c = self.canvas
        if fill is not None:
            c.setFillColor(HexColor(fill) if isinstance(fill, str) else fill)
        if stroke is not None:
            c.setStrokeColor(HexColor(stroke) if isinstance(stroke, str) else stroke)
            c.setLineWidth(width)
        c.rect(x, y, w, h, stroke=1 if stroke is not None else 0, fill=1 if fill is not None else 0)

    def emblem(self, x: float, y: float, radius: float, initials: str) -> None:
        c = self.canvas
        accent = HexColor(self.style.accent)
        c.setFillColor(accent)
        c.setStrokeColor(accent)
        if self.style.variant == 1:
            c.roundRect(x - radius, y - radius, 2 * radius, 2 * radius, radius * 0.3, stroke=0, fill=1)
        else:
            c.circle(x, y, radius, stroke=0, fill=1)
            c.setStrokeColor(white)
            c.setLineWidth(0.8)
            c.circle(x, y, radius * 0.82, stroke=1, fill=0)
        size = radius * (0.85 if len(initials) <= 2 else 0.62)
        self.text(x, y - size * 0.36, initials, "heading", True, size, white, "center")

    def next_page(self) -> None:
        self.canvas.showPage()
        self.page += 1


def new_canvas(buffer: io.BytesIO, landscape_page: bool, doc) -> tuple[Canvas, float, float]:
    size = landscape(A4) if landscape_page else A4
    canvas = Canvas(buffer, pagesize=size, invariant=1, pageCompression=1)
    canvas._doc._timeStamp = _FixedClock(doc.issued)
    canvas.setTitle(doc.title)
    canvas.setAuthor(doc.author)
    canvas.setCreator(doc.creator)
    canvas.setSubject(doc.doc_type.replace("-", " ").title())
    return canvas, size[0], size[1]


def initials(name: str) -> str:
    words = [w for w in name.replace(".", " ").split() if w[0].isupper() and w.lower() not in ("of", "and", "ltd", "pvt")]
    return "".join(w[0] for w in words[:3])
