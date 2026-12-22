"""Structural checks over a built corpus.

    python -m corpus.verify [corpus/out]

Every file must open in pypdf and pikepdf; revision counts must match the
technique; incremental forgeries must still carry the original value in
their first revision; signatures must validate the way the scenario says.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import sys
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pikepdf
from pypdf import PdfReader

EXPECTED_REVISIONS = {
    "none": 1, "T1": 2, "T2": 2, "T3": 1, "T4": 2, "T6": 3, "T7": 1,
    "B1": 2, "B2": 2, "B3": 3, "B5": 2, "B6": 1,
}
FIRST_REVISION_KEEPS_ORIGINAL = {"T1", "T2", "T4", "T6"}


def squash(text: str) -> str:
    return "".join(unicodedata.normalize("NFKC", text).split())


def page_text(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    return squash("".join(page.extract_text() or "" for page in reader.pages))


def first_revision(data: bytes) -> bytes:
    end = data.index(b"%%EOF") + 5
    while end < len(data) and data[end : end + 1] in (b"\r", b"\n"):
        end += 1
    return data[:end]


CONTAINERS = (pikepdf.Dictionary, pikepdf.Stream, pikepdf.Array)


def unreachable_objects(pdf: pikepdf.Pdf) -> int:
    """Count container objects present in the file that nothing references (orphans)."""
    seen: set[tuple[int, int]] = set()
    stack = [pdf.trailer]
    while stack:
        obj = stack.pop()
        if obj.is_indirect:
            if obj.objgen in seen:
                continue
            seen.add(obj.objgen)
        values = list(obj) if isinstance(obj, pikepdf.Array) else list(obj.values())
        stack.extend(v for v in values if isinstance(v, CONTAINERS))
    candidates = {
        obj.objgen for obj in pdf.objects
        if isinstance(obj, CONTAINERS) and obj.objgen != (0, 0)
        and not (isinstance(obj, pikepdf.Stream) and str(obj.get("/Type", "")) in ("/XRef", "/ObjStm"))
    }
    return len(candidates - seen)


def _signature_report(data: bytes) -> list[tuple[bool, str]]:
    from pyhanko.keys import load_cert_from_pemder
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko_certvalidator import ValidationContext

    from .forge.signing import IDENTITIES, certificate_path

    roots = [load_cert_from_pemder(str(certificate_path(name))) for name in IDENTITIES]
    context = ValidationContext(trust_roots=roots)
    reader = PdfFileReader(io.BytesIO(data))
    report = []
    for signature in reader.embedded_signatures:
        status = validate_pdf_signature(signature, context)
        level = status.modification_level.name if status.modification_level is not None else "UNKNOWN"
        report.append((status.intact and status.valid, level))
    return report


def signature_report(data: bytes) -> list[tuple[bool, str]]:
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(_signature_report, data).result()


def check(item: dict, data: bytes, provenance: dict) -> list[str]:
    problems: list[str] = []
    technique, control = item["technique"], item["control"]
    variant = control or technique
    try:
        with pikepdf.open(io.BytesIO(data)) as pdf:
            pikepdf_pages = len(pdf.pages)
            for page in pdf.pages:
                page.obj.get("/Contents")
            orphans = unreachable_objects(pdf)
            linearized = pdf.is_linearized
        reader = PdfReader(io.BytesIO(data))
        if len(reader.pages) != pikepdf_pages or pikepdf_pages == 0:
            problems.append(f"page count mismatch pypdf={len(reader.pages)} pikepdf={pikepdf_pages}")
        text = page_text(data)
    except Exception as error:
        return [f"does not open: {error!r}"]
    if provenance and provenance.get("sha256") != hashlib.sha256(data).hexdigest():
        problems.append("sha256 differs from provenance")
    eofs = data.count(b"%%EOF")
    expected = EXPECTED_REVISIONS.get(variant)
    if variant == "T5":
        expected = 2 if provenance.get("saveMode") == "incremental" else 1
    if variant == "B4":
        if not linearized:
            problems.append("B4 file is not linearized")
    elif expected is not None and eofs != expected:
        problems.append(f"expected {expected} %%EOF markers, found {eofs}")
    if item["label"] == "altered":
        primary = item["changes"][0]
        if technique == "T4":
            annotations = PdfReader(io.BytesIO(data)).pages[primary["page"] - 1].get("/Annots") or []
            contents = {str(a.get_object().get("/Contents", "")) for a in annotations}
            if primary["forged"] not in contents:
                problems.append("FreeText annotation with the forged value is missing")
        elif squash(primary["forged"]) not in text:
            problems.append("forged value not found in page text")
        if technique in FIRST_REVISION_KEEPS_ORIGINAL:
            head = first_revision(data)
            try:
                with pikepdf.open(io.BytesIO(head)):
                    pass
                if squash(primary["original"]) not in page_text(head):
                    problems.append("first revision lacks the original value")
            except Exception as error:
                problems.append(f"first revision does not open: {error!r}")
        if technique == "T3":
            wants_orphan = provenance.get("orphanOriginalStream")
            if wants_orphan and orphans == 0:
                problems.append("T3 orphan variant has no unreferenced object")
            if not wants_orphan and orphans:
                problems.append(f"T3 garbage-collected variant still has {orphans} unreferenced objects")
        if technique == "T6":
            report = signature_report(data)
            if not report or not report[0][0] or report[0][1] != "OTHER":
                problems.append(f"T6 signature report unexpected: {report}")
    elif control == "B3":
        report = signature_report(data)
        if len(report) != 2 or not all(ok for ok, _ in report) or report[0][1] == "OTHER":
            problems.append(f"B3 signature report unexpected: {report}")
    return problems


def verify_directory(out: Path) -> bool:
    logging.disable(logging.WARNING)
    labels = [json.loads(line) for line in (out / "labels.jsonl").read_text(encoding="utf-8").splitlines()]
    provenance_path = out / "provenance.jsonl"
    provenance = {}
    if provenance_path.exists():
        provenance = {r["id"]: r for r in map(json.loads, provenance_path.read_text(encoding="utf-8").splitlines())}
    failures = 0
    for item in labels:
        data = (out / item["file"]).read_bytes()
        problems = check(item, data, provenance.get(item["id"], {}))
        if problems:
            failures += 1
            print(f"FAIL {item['id']}: {'; '.join(problems)}")
    print(f"verified {len(labels)} files: {len(labels) - failures} ok, {failures} failing")
    return failures == 0


def summary(out: Path, elapsed: float | None = None) -> None:
    labels = [json.loads(line) for line in (out / "labels.jsonl").read_text(encoding="utf-8").splitlines()]
    size = sum((out / item["file"]).stat().st_size for item in labels)
    print(f"\n{len(labels)} PDFs, {size / 1_048_576:.1f} MiB" + (f", built in {elapsed:.0f}s" if elapsed else ""))
    for key in ("label", "technique", "control", "docType", "producer", "split"):
        counts = Counter(str(item[key]) for item in labels if key != "control" or item[key])
        print(f"  {key:10s} " + ", ".join(f"{k}={v}" for k, v in sorted(counts.items())))
    altered = [item for item in labels if item["label"] == "altered"]
    consistent = Counter(item["totalsConsistent"] for item in altered if item["technique"] != "T7")
    print(f"  totals     T1-T6 consistent={consistent[True]} inconsistent={consistent[False]}")


def main(argv: list[str] | None = None) -> int:
    out = Path(argv[0] if argv else (sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent / "out"))
    ok = verify_directory(out)
    summary(out)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
