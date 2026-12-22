"""Build the labelled evaluation corpus.

    python -m corpus.build --n 40 --seed 7

Writes corpus/out/<id>.pdf, labels.jsonl, provenance.jsonl and manifest.json.
The same arguments always produce byte-identical files.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import shutil
import sys
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from importlib.metadata import version
from pathlib import Path

from .core.seeding import rng_for
from .docs import CODES, DOC_TYPES, create_document
from .docs.base import Forgery
from .forge import controls, techniques
from .forge.edits import EditError
from .forge.techniques import Specimen
from .pdf.locate import bind_fields
from .render.chromium import ChromiumPrinter
from .render.produce import PRODUCERS, produce

ROOT = Path(__file__).resolve().parent
TECHNIQUES = ("T1", "T2", "T3", "T4", "T5", "T6", "T7")
CONTROLS = ("B1", "B2", "B3", "B4", "B5", "B6")
SAME_FONT = {"T1", "T2", "T3", "T6"}
T5_VARIANTS = [
    (variant, embedded, save)
    for save in ("incremental", "rewrite")
    for variant in ("edit", "overlay")
    for embedded in (False, True)
]


@dataclass
class Plan:
    doc_id: str
    doc_type: str
    producer: str
    index: int
    variant: str
    split: str = ""
    options: dict = field(default_factory=dict)

    @property
    def technique(self) -> str:
        return self.variant if self.variant in TECHNIQUES else "none"

    @property
    def control(self) -> str | None:
        return self.variant if self.variant in CONTROLS else None


def _cell_variants(n: int, producer: str, seed: int, doc_type: str) -> list[str]:
    """How the n base documents of one (docType, producer) cell are used."""
    techniques_here = list(TECHNIQUES if producer == "chromium" else TECHNIQUES[:-1])
    weights = {"none": 0.25 * n}
    pool = techniques_here + list(CONTROLS)
    share = n - weights["none"]
    units = sum(2.0 if v == "T7" else 1.0 for v in pool)
    for variant in pool:
        weights[variant] = share * (2.0 if variant == "T7" else 1.0) / units
    counts = {variant: int(weight) for variant, weight in weights.items()}
    rng = rng_for(seed, "allocation", doc_type, producer)
    remainders = sorted(weights, key=lambda v: (-(weights[v] - counts[v]), rng.random()))
    for variant in remainders[: n - sum(counts.values())]:
        counts[variant] += 1
    variants = [variant for variant, count in counts.items() for _ in range(count)]
    rng.shuffle(variants)
    return variants


def make_plans(n: int, seed: int) -> list[Plan]:
    plans: list[Plan] = []
    for doc_type in DOC_TYPES:
        for p_index, producer in enumerate(PRODUCERS):
            for j, variant in enumerate(_cell_variants(n, producer, seed, doc_type)):
                index = p_index * n + j + 1
                suffix = "G" if variant == "none" else variant
                plans.append(Plan(f"{CODES[doc_type]}-{index:04d}-{suffix}", doc_type, producer, index, variant))
    strata: dict[tuple[str, str], list[Plan]] = defaultdict(list)
    for plan in plans:
        strata[(plan.variant, plan.doc_type)].append(plan)
    for (variant, doc_type), members in strata.items():
        rng = rng_for(seed, "split", variant, doc_type)
        ordered = sorted(members, key=lambda p: rng_for(seed, "order", p.doc_id).random())
        offset = rng.randrange(2)
        for k, plan in enumerate(ordered):
            plan.split = "calib" if (k + offset) % 2 == 0 else "test"
            if variant in TECHNIQUES and variant != "T7":
                plan.options["consistent"] = (k + offset) % 4 in (1, 2)
            if variant == "T3":
                plan.options["orphan"] = k % 2 == 0
    per_variant: dict[str, list[Plan]] = defaultdict(list)
    for plan in sorted(plans, key=lambda p: p.doc_id):
        per_variant[plan.variant].append(plan)
    for k, plan in enumerate(per_variant["T3"]):
        if not plan.options["orphan"]:
            plan.options["serializer"] = "pypdf" if k % 4 < 2 else "pikepdf"
    for k, plan in enumerate(per_variant["T5"]):
        variant, embedded, save = T5_VARIANTS[k % len(T5_VARIANTS)]
        plan.options.update(substitution=variant, embedded=embedded, save=save)
    for k, plan in enumerate(per_variant["B6"]):
        plan.options["serializer"] = "pikepdf" if k % 2 == 0 else "pypdf"
    return sorted(plans, key=lambda p: p.doc_id)


def _encodable(forgery: Forgery, bound) -> bool:
    for change in forgery.changes:
        block = bound[change.field].block
        if block.font.encode(change.forged, frozenset(block.codes)) is None:
            return False
    return True


def _forgeries(spec: Specimen, plan: Plan, bound):
    """Candidate edits for this plan as (forgery, font_fallback) pairs.

    Same-font techniques first look for values the embedded subset can render; only when no
    plausible value exists do they fall back to retyping in Helvetica, as an editor would.
    """
    wanted = plan.options.get("consistent", False)
    passes = [(wanted, False), (not wanted, False)]
    if plan.variant in SAME_FONT:
        passes += [(wanted, True), (not wanted, True)]
    for consistent, fallback in passes:
        seen = tried = 0
        for forgery in spec.doc.forgeries(spec.rng, consistent):
            tried += 1
            if tried > 400:
                break
            if plan.variant in SAME_FONT and not fallback and not _encodable(forgery, bound):
                continue
            yield forgery, fallback
            seen += 1
            if seen >= 12:
                break


def run_technique(plan: Plan, spec: Specimen, forgery: Forgery, printer, fallback: bool = False):
    options = plan.options
    if plan.variant == "T1":
        return techniques.t1_content_edit(spec, forgery, fallback=fallback)
    if plan.variant == "T2":
        return techniques.t2_whiteout_incremental(spec, forgery, fallback=fallback)
    if plan.variant == "T3":
        return techniques.t3_whiteout_rewrite(spec, forgery, orphan=options["orphan"],
                                              serializer=options.get("serializer", "pypdf"), fallback=fallback)
    if plan.variant == "T4":
        return techniques.t4_freetext(spec, forgery)
    if plan.variant == "T5":
        return techniques.t5_glyph_substitution(spec, forgery, variant=options["substitution"],
                                                embedded=options["embedded"], save=options["save"])
    if plan.variant == "T6":
        return techniques.t6_edit_after_signature(spec, forgery, fallback=fallback)
    if plan.variant == "T7":
        return techniques.t7_reprint(spec, forgery, printer)
    raise ValueError(plan.variant)


def run_control(plan: Plan, spec: Specimen):
    handlers = {
        "B1": controls.b1_form_fill,
        "B2": controls.b2_review_markup,
        "B3": controls.b3_countersign,
        "B4": controls.b4_linearize,
        "B5": controls.b5_metadata,
        "B6": lambda s: controls.b6_online_resave(s, serializer=plan.options["serializer"]),
    }
    return handlers[plan.variant](spec)


def build_one(plan: Plan, seed: int, printer) -> tuple[bytes, dict, dict]:
    doc = create_document(plan.doc_type, rng_for(seed, "document", plan.doc_type, plan.index), plan.doc_id)
    texts = doc.texts()
    genuine = produce(doc, plan.producer, printer, form_field=plan.variant == "B1")
    bound = bind_fields(genuine.data, genuine.keys, texts)
    spec = Specimen(doc, plan.producer, genuine, texts, f"{seed}:{plan.doc_id}", rng_for(seed, "forge", plan.doc_id))
    changes = []
    consistent = None
    details: dict = {}
    if plan.technique != "none":
        last_error: Exception | None = None
        for forgery, fallback in _forgeries(spec, plan, bound):
            try:
                outcome = run_technique(plan, spec, forgery, printer, fallback)
            except EditError as error:
                last_error = error
                continue
            data, details = outcome.data, outcome.details
            changes = outcome.changes
            consistent = doc.is_consistent(forgery.forged_texts(texts))
            break
        else:
            raise RuntimeError(f"{plan.doc_id}: no faithful edit found ({last_error})")
    elif plan.control:
        outcome = run_control(plan, spec)
        data, details = outcome.data, outcome.details
    else:
        data = genuine.data
    label = {
        "id": plan.doc_id,
        "file": f"{plan.doc_id}.pdf",
        "split": plan.split,
        "label": "altered" if changes else "original",
        "technique": plan.technique,
        "control": plan.control,
        "docType": plan.doc_type,
        "producer": plan.producer,
        "changes": [
            {"page": bound[c.field].page + 1, "field": c.field, "original": c.original, "forged": c.forged}
            for c in changes
        ],
        "totalsConsistent": consistent if changes else True,
    }
    provenance = {
        "id": plan.doc_id,
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "baseSha256": hashlib.sha256(genuine.data).hexdigest(),
        "issued": doc.issued.isoformat(),
        "style": {"body": doc.style.body, "numbers": doc.style.numbers, "table": doc.style.table, "size": doc.style.size},
        "options": plan.options,
        **details,
    }
    return data, label, provenance


def _dump(record: dict) -> str:
    return json.dumps(record, ensure_ascii=False, separators=(",", ":"))


def write_manifest(out: Path, labels: list[dict], n: int, seed: int, chromium: str) -> dict:
    labels_bytes = (out / "labels.jsonl").read_bytes()
    count = lambda key: dict(sorted(Counter(str(item[key]) for item in labels).items()))
    manifest = {
        "corpus": "erstwhile-eval",
        "n": n,
        "seed": seed,
        "total": len(labels),
        "label": count("label"),
        "technique": count("technique"),
        "control": dict(sorted(Counter(item["control"] for item in labels if item["control"]).items())),
        "docType": count("docType"),
        "producer": count("producer"),
        "split": count("split"),
        "totalsConsistent": dict(sorted(Counter(
            str(item["totalsConsistent"]).lower() for item in labels if item["label"] == "altered").items())),
        "labelsSha256": hashlib.sha256(labels_bytes).hexdigest(),
        "tools": {
            "pypdf": version("pypdf"), "reportlab": version("reportlab"), "pikepdf": version("pikepdf"),
            "pyhanko": version("pyHanko"), "playwright": version("playwright"), "chromium": chromium,
        },
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def build(n: int, seed: int, out: Path, only: set[str] | None = None) -> list[dict]:
    out.mkdir(parents=True, exist_ok=True)
    for stale in out.glob("*.pdf"):
        stale.unlink()
    plans = make_plans(n, seed)
    if only:
        plans = [plan for plan in plans if plan.variant in only]
    labels, provenance = [], []
    started = time.time()
    with ChromiumPrinter() as printer:
        for position, plan in enumerate(plans, start=1):
            data, label, record = build_one(plan, seed, printer)
            (out / label["file"]).write_bytes(data)
            labels.append(label)
            provenance.append(record)
            if position % 50 == 0 or position == len(plans):
                print(f"  {position}/{len(plans)} documents ({time.time() - started:.0f}s)", flush=True)
        chromium = printer.version
    (out / "labels.jsonl").write_text("".join(_dump(item) + "\n" for item in labels), encoding="utf-8")
    (out / "provenance.jsonl").write_text("".join(_dump(item) + "\n" for item in provenance), encoding="utf-8")
    write_manifest(out, labels, n, seed, chromium)
    return labels


def refresh_sample(out: Path, sample: Path, labels: list[dict]) -> None:
    """Pin a small, varied subset (two documents per technique/control) under corpus/sample."""
    if sample.exists():
        shutil.rmtree(sample)
    sample.mkdir(parents=True)
    chosen: list[dict] = []
    type_use: Counter = Counter()
    producer_use: Counter = Counter()
    for variant in ("none",) + TECHNIQUES + CONTROLS:
        members = [item for item in labels if (item["control"] or item["technique"]) == variant]
        picked: list[dict] = []
        for _ in range(2):
            pool = [m for m in members if m not in picked and m["docType"] not in {p["docType"] for p in picked}]
            if not pool:
                break
            best = min(pool, key=lambda m: (type_use[m["docType"]], producer_use[m["producer"]], m["id"]))
            picked.append(best)
            type_use[best["docType"]] += 1
            producer_use[best["producer"]] += 1
        chosen += picked
    chosen.sort(key=lambda item: item["id"])
    for item in chosen:
        shutil.copyfile(out / item["file"], sample / item["file"])
    (sample / "labels.jsonl").write_text("".join(_dump(item) + "\n" for item in chosen), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--n", type=int, default=40, help="base genuine documents per (docType x producer) cell")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--out", type=Path, default=ROOT / "out")
    parser.add_argument("--sample", action="store_true", help="also refresh the pinned sample in corpus/sample")
    parser.add_argument("--only", nargs="*", help="build only these techniques/controls (for debugging)")
    parser.add_argument("--no-verify", action="store_true")
    args = parser.parse_args(argv)
    logging.disable(logging.WARNING)
    started = time.time()
    labels = build(args.n, args.seed, args.out, set(args.only) if args.only else None)
    if args.sample:
        refresh_sample(args.out, ROOT / "sample", labels)
    elapsed = time.time() - started
    ok = True
    if not args.no_verify:
        from .verify import verify_directory

        ok = verify_directory(args.out)
    from .verify import summary

    summary(args.out, elapsed)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
