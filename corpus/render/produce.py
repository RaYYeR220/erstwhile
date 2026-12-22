"""Produce genuine PDFs through the three issuer pipelines.

* ``reportlab``: ReportLab canvas with embedded TrueType subsets.
* ``chromium``: HTML printed by headless Chromium (Skia PDF backend).
* ``pikepdf``: ReportLab output re-serialised by qpdf with object streams,
  as an issuer's optimisation step would.
"""

from __future__ import annotations

import io
from dataclasses import dataclass

import pikepdf

from ..pdf.locate import normalize
from ..pdf.textruns import document_blocks
from . import html_layouts, rl_layouts
from .chromium import ChromiumPrinter, pin_dates

PRODUCERS = ("reportlab", "chromium", "pikepdf")


@dataclass
class Produced:
    data: bytes
    keys: list[str]
    html: str | None = None
    form_field: bool = False


def objstm_resave(data: bytes) -> bytes:
    with pikepdf.open(io.BytesIO(data)) as pdf:
        out = io.BytesIO()
        pdf.save(out, object_stream_mode=pikepdf.ObjectStreamMode.generate, compress_streams=True, deterministic_id=True)
        return out.getvalue()


def add_verified_field(data: bytes, label: str, size: float) -> bytes:
    """Add an empty 'Verified by' text field next to its printed label (issuer post-processing)."""
    with pikepdf.open(io.BytesIO(data)) as pdf:
        block = next(b for b in document_blocks(pdf) if normalize(b.text) == label)
        page = pdf.pages[block.page]
        x0 = block.bbox[2] + 6
        rect = [x0, block.baseline - 3, x0 + 170, block.baseline + size + 3]
        helv = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1,
                                                    BaseFont=pikepdf.Name.Helvetica, Encoding=pikepdf.Name.WinAnsiEncoding))
        appearance = pdf.make_stream(b"/Tx BMC EMC", Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form,
                                     BBox=[0, 0, rect[2] - rect[0], rect[3] - rect[1]])
        widget = pdf.make_indirect(pikepdf.Dictionary(
            Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Widget, FT=pikepdf.Name.Tx,
            T=pikepdf.String("verified_by"), TU=pikepdf.String("Verified by"), Rect=rect, F=4,
            P=page.obj, DA=pikepdf.String(f"/Helv {size:g} Tf 0.04 0.24 0.57 rg"), V=pikepdf.String(""),
            AP=pikepdf.Dictionary(N=appearance),
        ))
        page.obj.Annots = pdf.make_indirect(pikepdf.Array([widget]))
        pdf.Root.AcroForm = pdf.make_indirect(pikepdf.Dictionary(
            Fields=pikepdf.Array([widget]), DA=pikepdf.String("/Helv 0 Tf 0 g"),
            DR=pikepdf.Dictionary(Font=pikepdf.Dictionary(Helv=helv)),
        ))
        out = io.BytesIO()
        pdf.save(out, object_stream_mode=pikepdf.ObjectStreamMode.disable, compress_streams=True, deterministic_id=True)
        return out.getvalue()


def render_html(doc, texts: dict[str, str], form_field: bool = False) -> str:
    return html_layouts.render(doc, texts, form_field)


def print_html(printer: ChromiumPrinter, doc, html: str, *, form_field: bool, printed_at=None) -> tuple[bytes, list[str]]:
    data, keys = printer.print(html)
    data = pin_dates(data, printed_at or doc.issued)
    if form_field:
        data = add_verified_field(data, html_layouts.VERIFIED_LABEL, doc.style.size)
    return data, keys


def produce(doc, producer: str, printer: ChromiumPrinter | None, *, form_field: bool = False,
            texts: dict[str, str] | None = None) -> Produced:
    texts = texts or doc.texts()
    if producer == "chromium":
        if printer is None:
            raise ValueError("the chromium producer needs a running printer")
        html = render_html(doc, texts, form_field)
        data, keys = print_html(printer, doc, html, form_field=form_field)
        return Produced(data, keys, html, form_field)
    data, placements = rl_layouts.render(doc, texts, form_field)
    keys = [placement.key for placement in placements]
    if producer == "pikepdf":
        data = objstm_resave(data)
    return Produced(data, keys, None, form_field)
