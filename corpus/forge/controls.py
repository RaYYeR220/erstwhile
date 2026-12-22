"""Benign controls B1-B6: legitimate post-production changes that are not tampering."""

from __future__ import annotations

import io
from datetime import timedelta

import pikepdf
from pypdf.generic import ArrayObject, BooleanObject, DictionaryObject, FloatObject, NameObject, NumberObject, TextStringObject

from ..core.seeding import pdf_date
from ..pdf import writers
from . import signing
from .edits import fmt
from .techniques import ONLINE_EDITORS, Outcome, Specimen, _location

VERIFIERS = ("R. K. Meena, Branch Officer", "S. Iyer (HR Operations)", "Loan Desk - A. Khan", "P. Deshpande, Accounts",
             "Admissions Office - T. Nair")
NOTES = ("Checked against original - OK", "Verified with issuer portal", "Amount matches bank credit",
         "Seen original. Fine.", "Cross-checked for loan file")


def b1_form_fill(spec: Specimen) -> Outcome:
    if not spec.genuine.form_field:
        raise ValueError("B1 needs a genuine document produced with its 'Verified by' field")
    data = spec.genuine.data
    writer = writers.incremental(data)
    page_index = next(
        index for index, page in enumerate(writer.pages)
        if any(annot.get_object().get("/T") == "verified_by" for annot in page.get("/Annots", []) or [])
    )
    value = spec.rng.choice(VERIFIERS)
    writer.update_page_form_field_values(writer.pages[page_index], {"verified_by": value}, auto_regenerate=False)
    moment = spec.later()
    writers.set_info(writer, ModDate=pdf_date(moment))
    writers.set_file_id(writer, spec.seed)
    return Outcome(writers.finish(writer), [], {"saveMode": "incremental", "filledValue": value, "filledAt": moment.isoformat()})


def _highlight(writer, rect, moment, author: str) -> DictionaryObject:
    x0, y0, x1, y1 = rect
    color = (1.0, 0.89, 0.24)
    content = f"q /GS0 gs {fmt(color[0])} {fmt(color[1])} {fmt(color[2])} rg 0 0 {fmt(x1 - x0)} {fmt(y1 - y0)} re f Q".encode()
    gstate = DictionaryObject({NameObject("/Type"): NameObject("/ExtGState"), NameObject("/BM"): NameObject("/Multiply")})
    resources = DictionaryObject({NameObject("/ExtGState"): DictionaryObject({NameObject("/GS0"): gstate})})
    appearance = writers.register(writer, writers.form_xobject(content, (0, 0, x1 - x0, y1 - y0), resources))
    return DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/Highlight"),
        NameObject("/Rect"): ArrayObject([writers.num(v) for v in rect]),
        NameObject("/QuadPoints"): ArrayObject([writers.num(v) for v in (x0, y1, x1, y1, x0, y0, x1, y0)]),
        NameObject("/C"): ArrayObject([FloatObject(v) for v in color]),
        NameObject("/CA"): FloatObject(1),
        NameObject("/F"): NumberObject(4),
        NameObject("/T"): TextStringObject(author),
        NameObject("/M"): TextStringObject(pdf_date(moment)),
        NameObject("/AP"): DictionaryObject({NameObject("/N"): appearance}),
    })


def _sticky_note(writer, x: float, y: float, text: str, moment, author: str) -> DictionaryObject:
    size = 18.0
    icon = b"\n".join([
        b"q 1 0.89 0.24 rg 0.3 0.3 0.3 RG 0.6 w",
        f"0.5 0.5 {fmt(size - 1)} {fmt(size - 1)} re B".encode(),
        b"0.35 0.35 0.35 RG 0.8 w 4 12.5 m 14 12.5 l S 4 9 m 14 9 l S 4 5.5 m 10 5.5 l S Q",
    ])
    appearance = writers.register(writer, writers.form_xobject(icon, (0, 0, size, size)))
    return DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/Text"),
        NameObject("/Rect"): ArrayObject([writers.num(v) for v in (x, y, x + size, y + size)]),
        NameObject("/Contents"): TextStringObject(text),
        NameObject("/Name"): NameObject("/Comment"),
        NameObject("/Open"): BooleanObject(False),
        NameObject("/C"): ArrayObject([FloatObject(1), FloatObject(0.89), FloatObject(0.24)]),
        NameObject("/F"): NumberObject(28),
        NameObject("/T"): TextStringObject(author),
        NameObject("/M"): TextStringObject(pdf_date(moment)),
        NameObject("/AP"): DictionaryObject({NameObject("/N"): appearance}),
    })


def b2_review_markup(spec: Specimen) -> Outcome:
    bound = spec.bind()
    key = spec.rng.choice(sorted(bound))
    block = bound[key].block
    pad = block.em * 0.12
    rect = (block.bbox[0] - pad, block.bbox[1] - pad * 0.5, block.bbox[2] + pad, block.bbox[3] + pad * 0.5)
    moment = spec.later()
    author = spec.rng.choice(("Loan Desk", "Verifier", "HR", "Admissions", "Audit"))
    writer = writers.incremental(spec.genuine.data)
    writer.add_annotation(block.page, _highlight(writer, rect, moment, author))
    media = writer.pages[block.page].mediabox
    note_x = min(float(media.right) - 30, block.bbox[2] + 12)
    writer.add_annotation(block.page, _sticky_note(writer, note_x, block.bbox[1], spec.rng.choice(NOTES), moment, author))
    writers.set_info(writer, ModDate=pdf_date(moment))
    writers.set_file_id(writer, spec.seed)
    return Outcome(writers.finish(writer), [], {"saveMode": "incremental", "highlightedField": key, "reviewedAt": moment.isoformat()})


def b3_countersign(spec: Specimen) -> Outcome:
    first = spec.doc.issued + timedelta(minutes=spec.rng.randint(2, 50))
    second = spec.later(0.5, 20)
    location = _location(spec.doc)
    data = signing.sign(spec.genuine.data, identity="issuer", field_name="IssuerSignature", moment=first,
                        seed=spec.seed + ":1", reason="Issued by the originating system", location=location)
    data = signing.sign(data, identity="countersigner", field_name="Countersignature", moment=second,
                        seed=spec.seed + ":2", reason="Verified and countersigned", location=location)
    return Outcome(data, [], {"saveMode": "incremental", "signedAt": [first.isoformat(), second.isoformat()]})


def b4_linearize(spec: Specimen) -> Outcome:
    with pikepdf.open(io.BytesIO(spec.genuine.data)) as pdf:
        out = io.BytesIO()
        pdf.save(out, linearize=True, deterministic_id=True)
        return Outcome(out.getvalue(), [], {"saveMode": "linearized-rewrite"})


def b5_metadata(spec: Specimen) -> Outcome:
    writer = writers.incremental(spec.genuine.data)
    moment = spec.later()
    title = f"{spec.doc.title} - {spec.rng.choice(('received', 'filed', 'KYC', 'archive copy'))}"
    keywords = spec.rng.choice(("loan application; verified", "onboarding; HR file", "KYC; customer docs", "admissions; 2025"))
    writers.set_info(writer, Title=title, Keywords=keywords, ModDate=pdf_date(moment))
    writers.set_file_id(writer, spec.seed)
    return Outcome(writers.finish(writer), [], {"saveMode": "incremental", "title": title, "keywords": keywords})


def b6_online_resave(spec: Specimen, *, serializer: str) -> Outcome:
    producer = spec.rng.choice(ONLINE_EDITORS)
    moment = spec.later()
    if serializer == "pikepdf":
        with pikepdf.open(io.BytesIO(spec.genuine.data)) as pdf:
            pdf.docinfo["/Producer"] = producer
            pdf.docinfo["/ModDate"] = pdf_date(moment)
            out = io.BytesIO()
            streams = spec.rng.random() < 0.5
            pdf.save(out, object_stream_mode=pikepdf.ObjectStreamMode.generate if streams else pikepdf.ObjectStreamMode.disable,
                     compress_streams=True, recompress_flate=True, deterministic_id=True)
            data = out.getvalue()
        details = {"objectStreams": streams}
    else:
        writer = writers.rewrite(spec.genuine.data)
        writers.set_info(writer, Producer=producer, ModDate=pdf_date(moment))
        writers.set_file_id(writer, spec.seed)
        writer.compress_identical_objects(remove_duplicates=True, remove_unreferenced=True)
        data = writers.finish(writer)
        details = {}
    return Outcome(data, [], {"saveMode": "rewrite", "serializer": serializer, "editor": producer, **details})
