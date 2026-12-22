"""Small, deterministic engine fixtures built from one canonical bank statement.

    python -m corpus.fixtures [--dest packages/engine/test/fixtures]

The canonical statement has a row "Salary credit ACME" with a credit of
32,000.00; every altered fixture changes exactly that figure to 82,000.00
and leaves the running balance untouched, so arithmetic checks fail too.
"""

from __future__ import annotations

import argparse
import io
import itertools
import json
import logging
import random
import secrets
import sys
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

import pikepdf

from .core.seeding import IST, derive_bytes
from .docs import bank_statement
from .docs.base import Change, Forgery, Style
from .forge import controls, techniques
from .forge.techniques import Specimen
from .pdf import writers
from .pdf.locate import bind_fields
from .render.chromium import ChromiumPrinter
from .render.produce import produce

ROOT = Path(__file__).resolve().parent
DEFAULT_DEST = ROOT.parent / "packages" / "engine" / "test" / "fixtures"
ORIGINAL, FORGED = "32,000.00", "82,000.00"
SALARY_ROW = 6
SALARY_KEY = f"credit:row {SALARY_ROW}"
PASSWORD = "erstwhile"


def canonical_statement(rows: int = 18, months: int = 1, doc_id: str = "fixture-statement") -> bank_statement.BankStatement:
    rng = random.Random(20250503)
    bank = bank_statement.BANKS[0]
    style = Style(
        body="noto-sans", heading="noto-sans", numbers="noto-sans", accent=bank.accent, table="rules", size=8.2,
        header_align="left", variant=0,
        extras={"date_format": "%d-%m-%Y", "currency": "₹", "landscape": False, "tint": 0.08},
    )
    issued = datetime(2025, 5, 3, 10, 15, 42, tzinfo=IST)
    doc = bank_statement.generate(rng, doc_id, style, issued, bank=bank, rows=rows, months=months,
                                  salary_row=(SALARY_ROW - 1, "Salary credit ACME", 32_000_00))
    doc.summary_position = "bottom"
    doc.opening_row = False
    return doc


@contextmanager
def _seeded_token_bytes(seed: str):
    """pypdf draws AES keys and IVs from secrets.token_bytes; seeding it keeps the fixture byte-stable."""
    counter = itertools.count()
    original = secrets.token_bytes
    secrets.token_bytes = lambda n=32: derive_bytes(n, seed, next(counter))
    try:
        yield
    finally:
        secrets.token_bytes = original


def encrypt(data: bytes) -> bytes:
    writer = writers.rewrite(data)
    writers.set_file_id(writer, "fixture-encrypted")
    with _seeded_token_bytes("fixture-encrypted"):
        writer.encrypt(user_password=PASSWORD, owner_password=PASSWORD + "-owner", algorithm="AES-256")
        return writers.finish(writer)


def long_statement(printer) -> bytes:
    rows = 2600
    for _ in range(8):
        doc = canonical_statement(rows=rows, months=24, doc_id="fixture-long")
        data = produce(doc, "reportlab", printer).data
        pages = len(pikepdf.open(io.BytesIO(data)).pages)
        if pages == 60:
            return data
        rows = int(rows * 60 / pages) + (1 if pages < 60 else -1)
    raise RuntimeError("could not size the long statement to 60 pages")


def build(dest: Path) -> list[dict]:
    logging.disable(logging.WARNING)
    dest.mkdir(parents=True, exist_ok=True)
    doc = canonical_statement()
    texts = doc.texts()
    key = SALARY_KEY
    if texts[key] != ORIGINAL or sum(v == ORIGINAL for v in texts.values()) != 1:
        raise RuntimeError("canonical statement must show 32,000.00 exactly once")
    if any(FORGED in value for value in texts.values()):
        raise RuntimeError("forged value already present in the canonical statement")
    forgery = Forgery((Change(key, ORIGINAL, FORGED),), consistent=False)
    entries: list[dict] = []

    with ChromiumPrinter() as printer:
        genuine_rl = produce(doc, "reportlab", printer)
        genuine_cr = produce(doc, "chromium", printer)
        with_field = produce(doc, "reportlab", printer, form_field=True)
        page = bind_fields(genuine_rl.data, genuine_rl.keys, texts)[key].page + 1

        def spec(name: str, genuine=genuine_rl, producer: str = "reportlab") -> Specimen:
            return Specimen(doc, producer, genuine, texts, f"fixture:{name}", random.Random(f"fixture:{name}"))

        def add(file: str, data: bytes, label: str, technique: str, control: str | None, note: str, altered: bool = True):
            (dest / file).write_bytes(data)
            entries.append({
                "file": file, "label": label, "technique": technique, "control": control,
                "changes": [{"page": page, "field": key, "original": ORIGINAL, "forged": FORGED}] if altered else [],
                "eofMarkers": data.count(b"%%EOF"), "bytes": len(data), "note": note,
            })

        add("reportlab-genuine.pdf", genuine_rl.data, "original", "none", None,
            "Genuine statement from ReportLab with embedded TrueType subsets.", False)
        add("chromium-genuine.pdf", genuine_cr.data, "original", "none", None,
            "Same statement printed from HTML by headless Chromium (Skia/PDF).", False)
        add("t1-content-incremental.pdf", techniques.t1_content_edit(spec("t1"), forgery, mode="reflow").data,
            "altered", "T1", None, "Amount re-set inside the page content stream, saved incrementally with an Acrobat producer.")
        add("t2-whiteout-incremental.pdf", techniques.t2_whiteout_incremental(spec("t2"), forgery).data,
            "altered", "T2", None, "White box over the amount plus retyped value in the same font, appended as new content streams.")
        add("t3-whiteout-rewrite.pdf", techniques.t3_whiteout_rewrite(spec("t3"), forgery, orphan=True).data,
            "altered", "T3", None, "Same visual edit, full rewrite by an online editor; the superseded content stream is left as an orphan object.")
        add("t4-freetext.pdf", techniques.t4_freetext(spec("t4"), forgery, style="freetext").data,
            "altered", "T4", None, "Typewriter FreeText annotation with a background fill covering the amount.")
        add("t5-glyph-substitution.pdf",
            techniques.t5_glyph_substitution(spec("t5"), forgery, variant="edit", embedded=False, save="incremental").data,
            "altered", "T5", None, "Amount re-set in non-embedded Helvetica while the column uses embedded Noto Sans.")
        add("t6-after-signature.pdf", techniques.t6_edit_after_signature(spec("t6"), forgery, mode="inplace").data,
            "altered", "T6", None, "Signed by the TEST issuer key, then edited in place in a later incremental update.")
        add("t7-reprint.pdf", techniques.t7_reprint(spec("t7", genuine_cr, "chromium"), forgery, printer).data,
            "altered", "T7", None, "HTML source changed and printed again: a single clean revision; only arithmetic betrays it.")
        add("b1-formfill.pdf", controls.b1_form_fill(spec("b1", with_field)).data, "original", "none", "B1",
            "'Verified by' form field filled and saved incrementally.", False)
        add("b2-annotation.pdf", controls.b2_review_markup(spec("b2")).data, "original", "none", "B2",
            "Reviewer highlight and sticky note, saved incrementally.", False)
        add("b3-countersign.pdf", controls.b3_countersign(spec("b3")).data, "original", "none", "B3",
            "Issuer signature followed by a countersignature; no content change.", False)
        add("qpdf-linearized.pdf", controls.b4_linearize(spec("b4")).data, "original", "none", "B4",
            "Linearized by qpdf: two cross-reference sections but a single revision.", False)
        add("b5-metadata.pdf", controls.b5_metadata(spec("b5")).data, "original", "none", "B5",
            "Only /Info Title and Keywords updated, incrementally.", False)
        add("b6-online-resave.pdf", controls.b6_online_resave(spec("b6"), serializer="pikepdf").data, "original", "none", "B6",
            "Full rewrite by an online tool (object streams, recompressed) with an online-editor producer; no content change.", False)
        add("encrypted.pdf", encrypt(genuine_rl.data), "original", "none", None,
            f"Genuine statement encrypted with AES-256; user password '{PASSWORD}'.", False)
        add("long-60-pages.pdf", long_statement(printer), "original", "none", None,
            "Genuine 60-page statement for performance tests.", False)

    (dest / "expected.json").write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    write_readme(dest, entries)
    return entries


def write_readme(dest: Path, entries: list[dict]) -> None:
    lines = [
        "# Engine fixtures",
        "",
        "Generated by `python -m corpus.fixtures` from one canonical bank statement issued by the",
        "fictional Aravalli Co-operative Bank. Row 6 is `Salary credit ACME` with a credit of",
        f"`{ORIGINAL}`. Every altered fixture changes exactly that string to `{FORGED}` on page 1",
        "(field `credit:row 6`) and leaves the running balance as it was, so the statement no",
        "longer adds up. Machine-readable expectations are in `expected.json`.",
        "",
        "| File | Label | Technique / control | Original | Forged | `%%EOF` | What it is |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for entry in entries:
        kind = entry["control"] or entry["technique"]
        original = f"`{ORIGINAL}`" if entry["changes"] else "-"
        forged = f"`{FORGED}`" if entry["changes"] else "-"
        lines.append(f"| `{entry['file']}` | {entry['label']} | {kind} | {original} | {forged} | {entry['eofMarkers']} | {entry['note']} |")
    lines += [
        "",
        f"`encrypted.pdf` opens with the user password `{PASSWORD}`. Signatures in `t6-after-signature.pdf` and",
        "`b3-countersign.pdf` use the self-signed TEST certificates in `corpus/keys/`.",
        "",
    ]
    (dest / "README.md").write_text("\n".join(lines), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    args = parser.parse_args(argv)
    entries = build(args.dest)
    total = sum(entry["bytes"] for entry in entries)
    print(f"wrote {len(entries)} fixtures to {args.dest} ({total / 1024:.0f} KiB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
