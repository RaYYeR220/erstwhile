"""Tampering techniques T1-T7, each reproducing a real-world way a PDF gets altered."""

from __future__ import annotations

import io
import random
from dataclasses import dataclass, field
from datetime import datetime, timedelta

import pikepdf
from pypdf import PdfReader
from pypdf.generic import ArrayObject, DictionaryObject, FloatObject, NameObject, NumberObject, TextStringObject
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen.canvas import Canvas

from ..core.seeding import pdf_date
from ..docs.base import Change, Forgery
from ..pdf.fonts import FontInfo
from ..pdf.locate import BoundField, bind_fields
from ..pdf.raster import PageRaster
from ..pdf.textruns import content_streams
from ..pdf import writers
from ..render.fonts import FAMILIES, register_reportlab
from ..render.produce import Produced, print_html, render_html
from . import signing
from .edits import EditError, Splice, apply_splices, cover_padding, fmt, overlay_ops, rgb_ops, splice_block

ACROBAT = ("Adobe Acrobat Pro (64-bit) 25.1.20432", "Adobe Acrobat Pro (64-bit) 24.5.20320", "Adobe Acrobat Pro DC (64-bit) 23.8.20555")
DESKTOP_EDITORS = ("Foxit PDF Editor 13.1.4", "PDF-XChange Editor 10.4.2", "Nitro PDF Pro 14.26", "Wondershare PDFelement 11.2")
ONLINE_EDITORS = ("iLovePDF", "Smallpdf.com", "Sejda")


@dataclass
class Specimen:
    """A genuine document ready to be altered or put through a benign workflow."""

    doc: object
    producer: str
    genuine: Produced
    texts: dict[str, str]
    seed: str
    rng: random.Random

    def later(self, low_days: float = 1.5, high_days: float = 45.0) -> datetime:
        return self.doc.issued + timedelta(seconds=self.rng.randrange(int(low_days * 86400), int(high_days * 86400)))

    def bind(self) -> dict[str, BoundField]:
        return bind_fields(self.genuine.data, self.genuine.keys, self.texts)


@dataclass
class Outcome:
    data: bytes
    changes: list[Change]
    details: dict = field(default_factory=dict)


def _targets(spec: Specimen, forgery: Forgery, bound: dict[str, BoundField]) -> list[tuple[Change, BoundField, str]]:
    return [(change, bound[change.field], spec.doc.alignment(change.field)) for change in forgery.changes]


def _single_stream(pdf: pikepdf.Pdf, page_index: int) -> bytes:
    streams = content_streams(pdf.pages[page_index])
    if len(streams) != 1:
        raise EditError("expected a single content stream on the page")
    return streams[0].read_bytes()


def content_edit(data: bytes, targets, mode: str, substitute=None) -> dict[int, bytes]:
    """Splice every target in its page content stream; returns new stream bytes per page."""
    by_page: dict[int, list[Splice]] = {}
    for change, bound, align in targets:
        by_page.setdefault(bound.page, []).extend(splice_block(bound.block, change.forged, align, mode, substitute))
    out = {}
    with pikepdf.open(io.BytesIO(data)) as pdf:
        for page_index, splices in by_page.items():
            out[page_index] = apply_splices(_single_stream(pdf, page_index), splices)
    return out


def _stamp(writer, spec: Specimen, producer: str | None, moment: datetime) -> None:
    entries = {"ModDate": pdf_date(moment)}
    if producer:
        entries["Producer"] = producer
    writers.set_info(writer, **entries)
    writers.set_file_id(writer, spec.seed)


FALLBACK_RESOURCE = "Helv0"


def helvetica_info() -> FontInfo:
    return FontInfo(pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1,
                                       BaseFont=pikepdf.Name.Helvetica, Encoding=pikepdf.Name.WinAnsiEncoding))


def _install_font(writer, pages, resource: str, font_object) -> None:
    font_ref = writers.register(writer, font_object)
    for page_index in sorted(set(pages)):
        resources = writer.pages[page_index]["/Resources"].get_object()
        resources["/Font"].get_object()[NameObject("/" + resource)] = font_ref


# --------------------------------------------------------------------------- T1

def t1_content_edit(spec: Specimen, forgery: Forgery, *, base: bytes | None = None, mode: str | None = None,
                    fallback: bool = False) -> Outcome:
    """Edit the figure inside the content stream.

    With ``fallback`` the embedded subset lacks a needed glyph, so the edited run is re-set in
    Helvetica, which is what Acrobat does in that situation.
    """
    data = base if base is not None else spec.genuine.data
    bound = bind_fields(data, spec.genuine.keys, spec.texts)
    targets = _targets(spec, forgery, bound)
    writer = writers.incremental(data)
    if fallback:
        mode = "reflow"
        streams = content_edit(data, targets, mode, substitute=(FALLBACK_RESOURCE, helvetica_info()))
        _install_font(writer, streams, FALLBACK_RESOURCE, writers.helvetica())
    else:
        same_length = all(len(c.original) == len(c.forged) for c, _, _ in targets)
        if mode is None:
            mode = "inplace" if same_length and spec.rng.random() < 0.5 else "reflow"
        try:
            streams = content_edit(data, targets, mode)
        except EditError:
            mode = "reflow"
            streams = content_edit(data, targets, mode)
    for page_index, stream in streams.items():
        writers.replace_page_content(writer, page_index, stream)
    producer = spec.rng.choice(ACROBAT)
    moment = spec.later()
    _stamp(writer, spec, producer, moment)
    details = {"editMode": mode, "saveMode": "incremental", "editor": producer, "editedAt": moment.isoformat()}
    if fallback:
        details["retypeFont"] = "Helvetica (subset lacked glyphs)"
    return Outcome(writers.finish(writer), list(forgery.changes), details)


# --------------------------------------------------------------------------- overlays (T2, T3, T5)

def _overlay_stream(spec: Specimen, data: bytes, targets, font_resource=None, font=None) -> dict[int, bytes]:
    raster = PageRaster(data)
    try:
        by_page: dict[int, list[bytes]] = {}
        for change, bound, align in targets:
            background = raster.background(bound.page, bound.block.bbox)
            overlay = overlay_ops(bound, change.forged, align, background, font_resource, font)
            by_page.setdefault(bound.page, []).append(overlay.ops)
        return {page: b"".join(ops) for page, ops in by_page.items()}
    finally:
        raster.close()


def _append_overlay(writer, page_index: int, ops: bytes) -> None:
    page = writer.pages[page_index]
    existing = page.raw_get("/Contents")
    resolved = existing.get_object()
    parts = list(resolved) if isinstance(resolved, ArrayObject) else [existing]
    opening = writers.register(writer, writers.flate_stream(b"q\n"))
    closing = writers.register(writer, writers.flate_stream(b"Q\n" + ops))
    page[NameObject("/Contents")] = ArrayObject([opening, *parts, closing])


def _retype_font(fallback: bool):
    return (FALLBACK_RESOURCE, helvetica_info()) if fallback else (None, None)


def t2_whiteout_incremental(spec: Specimen, forgery: Forgery, *, fallback: bool = False) -> Outcome:
    data = spec.genuine.data
    targets = _targets(spec, forgery, spec.bind())
    overlays = _overlay_stream(spec, data, targets, *_retype_font(fallback))
    writer = writers.incremental(data)
    if fallback:
        _install_font(writer, overlays, FALLBACK_RESOURCE, writers.helvetica())
    for page_index, ops in overlays.items():
        _append_overlay(writer, page_index, ops)
    producer = spec.rng.choice(ACROBAT + DESKTOP_EDITORS)
    moment = spec.later()
    _stamp(writer, spec, producer, moment)
    details = {"saveMode": "incremental", "editor": producer, "editedAt": moment.isoformat()}
    if fallback:
        details["retypeFont"] = "Helvetica (subset lacked glyphs)"
    return Outcome(writers.finish(writer), list(forgery.changes), details)


def t3_whiteout_rewrite(spec: Specimen, forgery: Forgery, *, orphan: bool, serializer: str = "pypdf",
                        fallback: bool = False) -> Outcome:
    data = spec.genuine.data
    targets = _targets(spec, forgery, spec.bind())
    overlays = _overlay_stream(spec, data, targets, *_retype_font(fallback))
    with pikepdf.open(io.BytesIO(data)) as pdf:
        originals = {page: b"".join(s.read_bytes() for s in content_streams(pdf.pages[page])) for page in overlays}
    writer = writers.rewrite(data)
    if fallback:
        _install_font(writer, overlays, FALLBACK_RESOURCE, writers.helvetica())
    for page_index, ops in overlays.items():
        merged = b"q\n" + originals[page_index] + b"\nQ\n" + ops
        writer.pages[page_index][NameObject("/Contents")] = writers.register(writer, writers.flate_stream(merged))
    producer = spec.rng.choice(ONLINE_EDITORS)
    moment = spec.later()
    _stamp(writer, spec, producer, moment)
    if not orphan and serializer == "pypdf":
        writer.compress_identical_objects(remove_duplicates=False, remove_unreferenced=True)
    out = writers.finish(writer)
    if not orphan and serializer == "pikepdf":
        out = _qpdf_rewrite(out, object_streams=spec.rng.random() < 0.5)
    details = {
        "saveMode": "rewrite", "editor": producer, "orphanOriginalStream": orphan,
        "serializer": serializer, "editedAt": moment.isoformat(),
    }
    if fallback:
        details["retypeFont"] = "Helvetica (subset lacked glyphs)"
    return Outcome(out, list(forgery.changes), details)


def _qpdf_rewrite(data: bytes, object_streams: bool) -> bytes:
    with pikepdf.open(io.BytesIO(data)) as pdf:
        out = io.BytesIO()
        mode = pikepdf.ObjectStreamMode.generate if object_streams else pikepdf.ObjectStreamMode.disable
        pdf.save(out, object_stream_mode=mode, compress_streams=True, recompress_flate=True, deterministic_id=True)
        return out.getvalue()


# --------------------------------------------------------------------------- T4

def _freetext(rect, text: str, em: float, background, text_x: float, baseline: float, moment: datetime,
              author: str, fill: bool, writer) -> DictionaryObject:
    x0, y0, x1, y1 = rect
    width, height = x1 - x0, y1 - y0
    lines = []
    if fill:
        lines += [b"q", rgb_ops(background), f"0 0 {fmt(width)} {fmt(height)} re f".encode(), b"Q"]
    lines += [b"/Tx BMC", b"q", b"BT", b"0 g", f"/Helv {fmt(em)} Tf".encode(),
              f"{fmt(text_x - x0)} {fmt(baseline - y0)} Td".encode(),
              b"(" + text.encode("cp1252") + b") Tj", b"ET", b"Q", b"EMC"]
    resources = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/Helv"): writers.register(writer, writers.helvetica())})})
    appearance = writers.register(writer, writers.form_xobject(b"\n".join(lines), (0, 0, width, height), resources))
    annotation = DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/FreeText"),
        NameObject("/Rect"): ArrayObject([writers.num(v) for v in rect]),
        NameObject("/Contents"): TextStringObject(text),
        NameObject("/DA"): TextStringObject(f"0 g /Helv {fmt(em)} Tf"),
        NameObject("/DS"): TextStringObject(f"font: Helvetica {fmt(em)}pt; text-align:right; color:#000000"),
        NameObject("/Q"): NumberObject(2),
        NameObject("/F"): NumberObject(4),
        NameObject("/IT"): NameObject("/FreeTextTypeWriter"),
        NameObject("/BS"): DictionaryObject({NameObject("/W"): NumberObject(0)}),
        NameObject("/T"): TextStringObject(author),
        NameObject("/M"): TextStringObject(pdf_date(moment)),
        NameObject("/CreationDate"): TextStringObject(pdf_date(moment)),
        NameObject("/AP"): DictionaryObject({NameObject("/N"): appearance}),
    })
    if fill:
        annotation[NameObject("/C")] = ArrayObject([FloatObject(round(v, 4)) for v in background])
    return annotation


def _square(rect, background, moment: datetime, author: str, writer) -> DictionaryObject:
    x0, y0, x1, y1 = rect
    content = b"\n".join([b"q", rgb_ops(background), f"0 0 {fmt(x1 - x0)} {fmt(y1 - y0)} re f".encode(), b"Q"])
    appearance = writers.register(writer, writers.form_xobject(content, (0, 0, x1 - x0, y1 - y0)))
    color = ArrayObject([FloatObject(round(v, 4)) for v in background])
    return DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/Square"),
        NameObject("/Rect"): ArrayObject([writers.num(v) for v in rect]),
        NameObject("/C"): color,
        NameObject("/IC"): color,
        NameObject("/BS"): DictionaryObject({NameObject("/W"): NumberObject(0)}),
        NameObject("/F"): NumberObject(4),
        NameObject("/T"): TextStringObject(author),
        NameObject("/M"): TextStringObject(pdf_date(moment)),
        NameObject("/AP"): DictionaryObject({NameObject("/N"): appearance}),
    })


def t4_freetext(spec: Specimen, forgery: Forgery, *, style: str | None = None) -> Outcome:
    data = spec.genuine.data
    targets = _targets(spec, forgery, spec.bind())
    style = style or spec.rng.choice(("freetext", "square+freetext"))
    moment = spec.later()
    author = spec.rng.choice(("User", "admin", "Owner", "PC"))
    raster = PageRaster(data)
    writer = writers.incremental(data)
    try:
        for change, bound, align in targets:
            block = bound.block
            background = raster.background(bound.page, block.bbox)
            em = block.em
            width = pdfmetrics.stringWidth(change.forged, "Helvetica", em)
            old_user = block.end[0] - block.origin[0]
            shift = {"right": old_user - width, "center": (old_user - width) / 2}.get(align, 0.0)
            text_x = block.origin[0] + shift
            pad_x, pad_y = cover_padding(em)
            rect = (min(block.bbox[0], text_x) - pad_x, block.bbox[1] - pad_y,
                    max(block.bbox[2], text_x + width) + pad_x, block.bbox[3] + pad_y)
            if style == "square+freetext":
                writer.add_annotation(bound.page, _square(rect, background, moment, author, writer))
            writer.add_annotation(bound.page, _freetext(rect, change.forged, em, background, text_x, block.origin[1],
                                                        moment, author, style == "freetext", writer))
    finally:
        raster.close()
    producer = spec.rng.choice((None, None) + ACROBAT)
    _stamp(writer, spec, producer, moment)
    return Outcome(writers.finish(writer), list(forgery.changes),
                   {"saveMode": "incremental", "annotationStyle": style, "editor": producer or "unchanged",
                    "editedAt": moment.isoformat()})


# --------------------------------------------------------------------------- T5

def _substitute_font(spec: Specimen, embedded: bool, text: str):
    """Return (pikepdf FontInfo, pypdf font dictionary source) for the retyping font."""
    if not embedded:
        return helvetica_info(), None, "Helvetica"
    used = {spec.doc.style.body, spec.doc.style.numbers, spec.doc.style.heading}
    family = next(key for key in ("dejavu-sans", "liberation-serif", "noto-sans", "source-sans") if key not in used)
    register_reportlab(family)
    buffer = io.BytesIO()
    canvas = Canvas(buffer, invariant=1)
    canvas.setFont(FAMILIES[family].rl_name(False), 10)
    canvas.drawString(10, 10, text)
    canvas.save()
    mini = buffer.getvalue()
    with pikepdf.open(io.BytesIO(mini)) as pdf:
        fonts = pdf.pages[0].Resources.Font
        name = next(k for k, v in fonts.items() if str(v.get("/Subtype")) == "/TrueType")
        info = FontInfo(fonts[name])
    reader = PdfReader(io.BytesIO(mini))
    source = reader.pages[0]["/Resources"]["/Font"][name]
    return info, source, FAMILIES[family].css_name


def t5_glyph_substitution(spec: Specimen, forgery: Forgery, *, variant: str, embedded: bool, save: str) -> Outcome:
    data = spec.genuine.data
    targets = _targets(spec, forgery, spec.bind())
    font_info, font_source, family = _substitute_font(spec, embedded, "".join(c.forged for c, _, _ in targets))
    resource = "TT1" if embedded else "T1_0"
    writer = writers.incremental(data)
    font_object = font_source.get_object().clone(writer) if font_source is not None else writers.helvetica()
    _install_font(writer, [bound.page for _, bound, _ in targets], resource, font_object)
    if variant == "edit":
        streams = content_edit(data, targets, "reflow", substitute=(resource, font_info))
        for page_index, stream in streams.items():
            writers.replace_page_content(writer, page_index, stream)
    else:
        overlays = _overlay_stream(spec, data, targets, resource, font_info)
        for page_index, ops in overlays.items():
            _append_overlay(writer, page_index, ops)
    moment = spec.later()
    producer = spec.rng.choice(DESKTOP_EDITORS if save == "incremental" else ONLINE_EDITORS)
    _stamp(writer, spec, producer, moment)
    out = writers.finish(writer)
    if save == "rewrite":
        out = _qpdf_rewrite(out, object_streams=spec.rng.random() < 0.5)
    return Outcome(out, list(forgery.changes), {
        "saveMode": save, "substitution": variant, "substituteFont": family, "embedded": embedded,
        "editor": producer, "editedAt": moment.isoformat(),
    })


# --------------------------------------------------------------------------- T6

def t6_edit_after_signature(spec: Specimen, forgery: Forgery, *, mode: str | None = None, fallback: bool = False) -> Outcome:
    signed_at = spec.doc.issued + timedelta(minutes=spec.rng.randint(2, 50))
    signed = signing.sign(spec.genuine.data, identity="issuer", field_name="IssuerSignature", moment=signed_at,
                          seed=spec.seed, reason="Issued by the originating system", location=_location(spec.doc))
    outcome = t1_content_edit(spec, forgery, base=signed, mode=mode, fallback=fallback)
    outcome.details.update({"signedAt": signed_at.isoformat(), "signer": "issuer"})
    return outcome


def _location(doc) -> str:
    for attribute in ("bank", "employer", "body", "seller"):
        issuer = getattr(doc, attribute, None)
        if issuer is not None:
            return issuer.city.name
    return "India"


# --------------------------------------------------------------------------- T7

def t7_reprint(spec: Specimen, forgery: Forgery, printer) -> Outcome:
    if spec.producer != "chromium":
        raise EditError("re-print laundering applies to HTML-sourced documents only")
    forged_texts = forgery.forged_texts(spec.texts)
    html = render_html(spec.doc, forged_texts)
    moment = spec.later()
    data, keys = print_html(printer, spec.doc, html, form_field=False, printed_at=moment)
    bind_fields(data, keys, forged_texts)
    return Outcome(data, list(forgery.changes), {"saveMode": "reprint", "printedAt": moment.isoformat()})
