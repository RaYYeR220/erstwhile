"""Render documents together with the ledger a careful reader would transcribe from them.

    python -m corpus.gold --n 1450 --seed 11 --out model/data/gold

Writes <id>.pdf and <id>.json per document plus index.jsonl. Each JSON holds the
document's ledger in the shape Erstwhile's extraction returns (docType, period, rows
with page/date/description/debit/credit/balance, labelled totals), with the figures
exactly as printed: when an alteration left the totals inconsistent, the ledger is
inconsistent too. Every figure carries the page and box it is drawn in, so the text
layer tokens behind it can be found without guessing.

Seeds, identifiers and document IDs never overlap the evaluation corpus: documents
are drawn from their own seed stream and their IDs carry a ``g`` prefix.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
import time
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from .build import Plan, _forgeries, run_technique
from .core.money import parse_amount
from .core.seeding import rng_for
from .docs import CODES, DOC_TYPES, create_document
from .docs.salary_slip import DEDUCTION_LABELS, EARNING_LABELS
from .forge import controls
from .forge.edits import EditError
from .forge.techniques import Specimen
from .pdf.locate import BoundField, bind_fields
from .render.chromium import ChromiumPrinter
from .render.produce import PRODUCERS, produce

ROOT = Path(__file__).resolve().parent
# How base documents are used: genuine, altered in place (T1-T3), re-rendered with an
# altered figure (R, any producer), or put through a content-preserving rewrite (B4, B6).
VARIANT_WEIGHTS = (("none", 0.40), ("T1", 0.14), ("T2", 0.08), ("T3", 0.08), ("R", 0.18), ("B4", 0.06), ("B6", 0.06))
CONSISTENT_SHARE = 0.25


@dataclass
class Source:
    """Where one printed figure is drawn: its field, page (1-based), box and text."""

    field: str
    page: int
    box: tuple[float, float, float, float]
    baseline: float
    text: str

    def as_json(self) -> dict:
        return {
            "field": self.field, "page": self.page, "box": [round(v, 2) for v in self.box],
            "baseline": round(self.baseline, 2), "text": self.text,
        }


@dataclass
class GoldRow:
    description: str
    date: str | None = None
    debit: float | None = None
    credit: float | None = None
    balance: float | None = None
    sources: dict[str, Source] = field(default_factory=dict)
    exclude: list[str] = field(default_factory=list)

    @property
    def anchor(self) -> Source:
        return next(iter(self.sources.values()))

    def as_json(self) -> dict:
        return {
            "page": self.anchor.page,
            "date": self.date,
            "description": self.description,
            "debit": self.debit,
            "credit": self.credit,
            "balance": self.balance,
            "sources": {name: source.as_json() for name, source in self.sources.items()},
            "exclude": self.exclude,
        }


@dataclass
class GoldTotal:
    label: str
    value: float
    source: Source

    def as_json(self) -> dict:
        return {"label": self.label, "value": self.value, "source": self.source.as_json()}


def _reading_key(source: Source) -> tuple[int, float, float]:
    return (source.page, -round(source.baseline / 2), source.box[0])


class LedgerReader:
    """Turns a document's printed field strings into ledger rows and totals."""

    def __init__(self, doc, texts: dict[str, str], bound: dict[str, BoundField]):
        self.doc = doc
        self.texts = texts
        self.bound = bound

    def source(self, key: str) -> Source:
        block = self.bound[key].block
        return Source(key, block.page + 1, block.bbox, block.baseline, self.texts[key])

    def money(self, key: str) -> float | None:
        text = self.texts.get(key, "")
        if not any(ch.isdigit() for ch in text):
            return None
        paise = parse_amount(text)
        return -paise / 100 if text.lstrip().startswith("-") else paise / 100

    def number(self, key: str) -> float:
        return float(self.texts[key].strip().rstrip("%"))

    def date(self, value) -> str:
        return value.strftime(self.doc.style.extras["date_format"])

    def total(self, label: str, key: str, value: float | None = None) -> GoldTotal:
        return GoldTotal(label, self.money(key) if value is None else value, self.source(key))

    def ledger(self) -> tuple[list[GoldRow], list[GoldTotal], dict | None]:
        reader = getattr(self, "_" + self.doc.doc_type.replace("-", "_"))
        rows, totals, period = reader()
        if self.doc.doc_type == "salary-slip":
            rows.sort(key=lambda row: _reading_key(row.anchor))
        totals.sort(key=lambda total: _reading_key(total.source))
        return rows, totals, period

    def _bank_statement(self):
        doc = self.doc
        opening_key = "balance:row 0" if doc.opening_row else "opening-balance"
        opening = GoldRow("Opening Balance", balance=self.money(opening_key),
                          sources={"balance": self.source(opening_key)})
        if doc.opening_row:
            opening.date = self.date(doc.period[0])
            opening.exclude = [opening.date]
        rows = [opening]
        for index, txn in enumerate(doc.txns, start=1):
            row = GoldRow(txn.description, date=self.date(txn.day))
            for side in ("debit", "credit"):
                key = f"{side}:row {index}"
                value = self.money(key) if key in self.texts else None
                if value:
                    setattr(row, side, value)
                    row.sources[side] = self.source(key)
            row.balance = self.money(f"balance:row {index}")
            row.sources["balance"] = self.source(f"balance:row {index}")
            row.exclude = [row.date]
            if doc.show_value_date:
                row.exclude.append(self.date(txn.value_day))
            if doc.show_ref and txn.ref:
                row.exclude.append(txn.ref)
            rows.append(row)
        totals = [
            self.total("Opening Balance", "opening-balance"),
            self.total("Total Credits", "total-credits"),
            self.total("Total Debits", "total-debits"),
            self.total("Closing Balance", "closing-balance"),
        ]
        period = {"from": self.date(doc.period[0]), "to": self.date(doc.period[1])}
        return rows, totals, period

    def _salary_slip(self):
        doc = self.doc
        rows = []
        for key, _ in doc.earnings:
            name = f"earning:{key}"
            rows.append(GoldRow(EARNING_LABELS[key], credit=self.money(name), sources={"credit": self.source(name)}))
        for key, _ in doc.deductions:
            name = f"deduction:{key}"
            rows.append(GoldRow(DEDUCTION_LABELS[key], debit=self.money(name), sources={"debit": self.source(name)}))
        totals = [
            self.total("Gross Earnings", "gross-earnings"),
            self.total("Total Deductions", "total-deductions"),
            self.total("Net Pay", "net-pay"),
        ]
        month = doc.month.strftime("%B %Y")
        return rows, totals, {"from": month, "to": month}

    def _marksheet(self):
        doc = self.doc
        rows = []
        for index, subject in enumerate(doc.subjects, start=1):
            key = f"marks:row {index}"
            rows.append(GoldRow(f"{subject.code} {subject.name}", credit=self.number(key), sources={"credit": self.source(key)}))
        totals = [
            self.total("Grand Total", "total-marks", self.number("total-marks")),
            self.total("Maximum Marks", "total-max", self.number("total-max")),
            self.total("Percentage", "percentage", self.number("percentage")),
        ]
        return rows, totals, None

    def _certificate(self):
        totals = [self.total("CGPA", "cgpa", self.number("cgpa"))]
        if "percentage" in self.texts:
            totals.append(self.total("Percentage", "percentage", self.number("percentage")))
        return [], totals, None

    def _invoice(self):
        doc = self.doc
        rows = []
        for index, line in enumerate(doc.lines, start=1):
            key = f"amount:row {index}"
            rows.append(GoldRow(line.description, credit=self.money(key), sources={"credit": self.source(key)},
                                exclude=[line.hsn]))
        totals = [self.total("Taxable Value", "taxable-value")]
        for key, label in (("cgst", "CGST"), ("sgst", "SGST"), ("igst", "IGST")):
            if key in self.texts:
                totals.append(self.total(label, key))
        totals += [self.total("Round Off", "round-off"), self.total("Grand Total", "grand-total")]
        return rows, totals, None


def make_plans(n: int, seed: int) -> list[Plan]:
    plans: list[Plan] = []
    names = [name for name, _ in VARIANT_WEIGHTS]
    weights = [weight for _, weight in VARIANT_WEIGHTS]
    for index in range(1, n + 1):
        doc_type = DOC_TYPES[(index - 1) % len(DOC_TYPES)]
        producer = PRODUCERS[((index - 1) // len(DOC_TYPES)) % len(PRODUCERS)]
        rng = rng_for(seed, "gold-plan", index)
        variant = rng.choices(names, weights)[0]
        plan = Plan(f"{CODES[doc_type]}-g{index:05d}", doc_type, producer, index, variant)
        plan.options["consistent"] = rng.random() < CONSISTENT_SHARE
        if variant == "T3":
            plan.options["orphan"] = rng.random() < 0.5
            plan.options["serializer"] = rng.choice(("pypdf", "pikepdf"))
        if variant == "B6":
            plan.options["serializer"] = rng.choice(("pypdf", "pikepdf"))
        plans.append(plan)
    return plans


def _alter(plan: Plan, spec: Specimen, bound, printer):
    """Apply the plan's alteration; returns (data, changes) with the changes as printed."""
    for forgery, fallback in _forgeries(spec, plan, bound):
        if plan.variant == "R":
            forged = forgery.forged_texts(spec.texts)
            return produce(spec.doc, plan.producer, printer, texts=forged).data, list(forgery.changes)
        try:
            outcome = run_technique(plan, spec, forgery, printer, fallback)
        except EditError:
            continue
        return outcome.data, outcome.changes
    return None


def build_one(plan: Plan, seed: int, printer) -> tuple[bytes, dict]:
    doc = create_document(plan.doc_type, rng_for(seed, "gold-document", plan.doc_type, plan.index), plan.doc_id)
    texts = doc.texts()
    genuine = produce(doc, plan.producer, printer)
    bound = bind_fields(genuine.data, genuine.keys, texts)
    spec = Specimen(doc, plan.producer, genuine, texts, f"{seed}:{plan.doc_id}", rng_for(seed, "gold-forge", plan.doc_id))
    data, changes, variant = genuine.data, [], plan.variant
    if plan.variant in ("T1", "T2", "T3", "R"):
        altered = _alter(plan, spec, bound, printer)
        if altered is None and plan.variant != "R":
            variant = plan.variant = "R"
            altered = _alter(plan, spec, bound, printer)
        if altered is None:
            raise RuntimeError(f"{plan.doc_id}: no alteration found")
        data, changes = altered
    elif plan.variant == "B4":
        data = controls.b4_linearize(spec).data
    elif plan.variant == "B6":
        data = controls.b6_online_resave(spec, serializer=plan.options["serializer"]).data
    printed = dict(texts)
    for change in changes:
        printed[change.field] = change.forged
    rows, totals, period = LedgerReader(doc, printed, bound).ledger()
    gold = {
        "id": plan.doc_id,
        "file": f"{plan.doc_id}.pdf",
        "docType": plan.doc_type,
        "producer": plan.producer,
        "variant": variant,
        "altered": bool(changes),
        "totalsConsistent": doc.is_consistent(printed),
        "changes": [{"field": c.field, "original": c.original, "forged": c.forged} for c in changes],
        "period": period,
        "rows": [row.as_json() for row in rows],
        "totals": [total.as_json() for total in totals],
    }
    return data, gold


def build(n: int, seed: int, out: Path, start: int = 1) -> list[dict]:
    out.mkdir(parents=True, exist_ok=True)
    plans = [plan for plan in make_plans(n, seed) if plan.index >= start]
    index: list[dict] = []
    failures: Counter = Counter()
    started = time.time()
    with ChromiumPrinter() as printer:
        for position, plan in enumerate(plans, start=1):
            try:
                data, gold = build_one(plan, seed, printer)
            except Exception as error:
                failures[type(error).__name__] += 1
                print(f"  skipped {plan.doc_id}: {error}", file=sys.stderr, flush=True)
                continue
            (out / gold["file"]).write_bytes(data)
            (out / f"{gold['id']}.json").write_text(json.dumps(gold, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
            index.append({key: gold[key] for key in ("id", "file", "docType", "producer", "variant", "altered", "totalsConsistent")})
            if position % 50 == 0 or position == len(plans):
                print(f"  {position}/{len(plans)} documents ({time.time() - started:.0f}s)", flush=True)
    with (out / "index.jsonl").open("a" if start > 1 else "w", encoding="utf-8") as handle:
        for item in index:
            handle.write(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n")
    if failures:
        print(f"  skipped: {dict(failures)}", flush=True)
    return index


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--n", type=int, default=1450, help="number of documents")
    parser.add_argument("--seed", type=int, default=11)
    parser.add_argument("--out", type=Path, default=ROOT.parent / "model" / "data" / "gold")
    parser.add_argument("--start", type=int, default=1, help="resume from this plan index")
    args = parser.parse_args(argv)
    logging.disable(logging.WARNING)
    index = build(args.n, args.seed, args.out, args.start)
    counts = Counter((item["docType"], item["variant"]) for item in index)
    print(f"{len(index)} documents in {args.out}")
    for doc_type in DOC_TYPES:
        print(f"  {doc_type:15s} " + ", ".join(f"{v}={c}" for (t, v), c in sorted(counts.items()) if t == doc_type))
    return 0


if __name__ == "__main__":
    sys.exit(main())
