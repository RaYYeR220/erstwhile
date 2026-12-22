"""Thin helpers over pypdf for incremental updates and full rewrites."""

from __future__ import annotations

import io

from pypdf import PdfWriter
from pypdf.generic import (
    ArrayObject,
    ByteStringObject,
    DecodedStreamObject,
    DictionaryObject,
    FloatObject,
    IndirectObject,
    NameObject,
    PdfObject,
    StreamObject,
    TextStringObject,
)

from ..core.seeding import derive_bytes


def incremental(data: bytes) -> PdfWriter:
    """Open a writer that appends an update section after the existing bytes."""
    return PdfWriter(io.BytesIO(data), incremental=True)


def rewrite(data: bytes) -> PdfWriter:
    """Open a writer that serialises the whole document anew (every reachable and unreachable object it loaded)."""
    return PdfWriter(clone_from=io.BytesIO(data))


def register(writer: PdfWriter, obj: PdfObject) -> IndirectObject:
    return writer._add_object(obj)


def flate_stream(data: bytes, entries: dict | None = None) -> StreamObject:
    stream = DecodedStreamObject()
    stream.set_data(data)
    for key, value in (entries or {}).items():
        stream[NameObject(key)] = value
    return stream.flate_encode()


def replace_page_content(writer: PdfWriter, page_index: int, data: bytes) -> None:
    """Swap the bytes of a single-stream page in place (same object number)."""
    page = writer.pages[page_index]
    page.replace_contents(flate_stream(data))


def set_info(writer: PdfWriter, **entries: str) -> None:
    writer.add_metadata({f"/{key}": TextStringObject(value) for key, value in entries.items()})


def set_file_id(writer: PdfWriter, seed: str, keep_first: bool = True) -> None:
    """Give the saved file a new second /ID element, as editors do on save."""
    current = writer._ID
    first = bytes(current[0].original_bytes) if keep_first and current else derive_bytes(16, seed, "id1")
    writer._ID = ArrayObject([ByteStringObject(first), ByteStringObject(derive_bytes(16, seed, "id2"))])


def finish(writer: PdfWriter) -> bytes:
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def form_xobject(content: bytes, bbox: tuple[float, float, float, float], resources: DictionaryObject | None = None) -> StreamObject:
    entries = {
        "/Type": NameObject("/XObject"),
        "/Subtype": NameObject("/Form"),
        "/BBox": ArrayObject([num(v) for v in bbox]),
    }
    if resources is not None:
        entries["/Resources"] = resources
    return flate_stream(content, entries)


def num(value: float) -> FloatObject:
    return FloatObject(round(value, 3))


def helvetica() -> DictionaryObject:
    return DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
        NameObject("/Encoding"): NameObject("/WinAnsiEncoding"),
    })
