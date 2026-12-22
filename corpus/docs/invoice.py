"""GST tax invoices: line items, taxable value, CGST/SGST or IGST, round-off and total in words."""

from __future__ import annotations

import random
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Iterator

from ..core.money import MoneyFormat, amount_in_words, parse_amount
from ..core.people import CITIES, City, Person, gstin, random_city, random_person, account_number, ifsc
from ..core.seeding import IST
from .base import Document, Style, inflate_paise


@dataclass(frozen=True)
class Seller:
    name: str
    city: City
    system: str
    accent: str
    grouping: str
    catalog: tuple[tuple[str, str, str, int, int], ...]


def _city(name: str) -> City:
    return next(city for city in CITIES if city.name == name)


SELLERS = (
    Seller("Sahyadri Electricals", _city("Pune"), "BillEasy GST 5.3", "#b91c1c", "indian", (
        ("LED panel light 18W", "9405", "Nos", 450, 900), ("Modular switch 6A", "8536", "Nos", 45, 120),
        ("Copper wire 1.5 sq mm (90 m)", "8544", "Coil", 1_400, 2_300), ("MCB 32A double pole", "8536", "Nos", 380, 760),
        ("Ceiling fan 1200 mm", "8414", "Nos", 1_650, 3_400), ("Distribution board 8-way", "8537", "Nos", 1_100, 2_200),
    )),
    Seller("Chambal Hardware & Tools", _city("Bhopal"), "Vyapar-style Invoicing", "#a16207", "indian", (
        ("Cordless drill 12V", "8467", "Nos", 2_400, 4_800), ("Spanner set (12 pc)", "8204", "Set", 650, 1_300),
        ("Measuring tape 5 m", "9017", "Nos", 120, 260), ("Safety helmet", "6506", "Nos", 180, 420),
        ("Angle grinder 4 inch", "8467", "Nos", 1_900, 3_500),
    )),
    Seller("Tapti Office Supplies", _city("Ahmedabad"), "Tapti ERP Billing", "#1e40af", "international", (
        ("A4 copier paper (500 sheets)", "4802", "Ream", 240, 340), ("Ergonomic office chair", "9401", "Nos", 4_500, 9_800),
        ("Whiteboard 4x3 ft", "9610", "Nos", 1_200, 2_400), ("Toner cartridge", "8443", "Nos", 1_800, 4_200),
        ("Filing cabinet 4-drawer", "9403", "Nos", 7_500, 13_000),
    )),
    Seller("Kanchenjunga IT Services", _city("Kolkata"), "KITS Invoice Manager", "#0f766e", "indian", (
        ("Annual maintenance contract - desktops", "998713", "Year", 18_000, 65_000), ("Network cabling and setup", "998732", "Job", 6_000, 24_000),
        ("Cloud backup subscription", "998315", "Month", 2_500, 9_000), ("Laptop SSD upgrade 512 GB", "8471", "Nos", 3_200, 5_600),
    )),
    Seller("Sundarbans Agro Traders", _city("Kolkata"), "AgroBooks 2.1", "#15803d", "international", (
        ("Drip irrigation kit (1 acre)", "8424", "Set", 14_000, 26_000), ("Sprayer pump 16 L", "8424", "Nos", 1_800, 3_200),
        ("HDPE water tank 1000 L", "3925", "Nos", 6_500, 9_800), ("Garden hose 30 m", "3917", "Nos", 900, 1_800),
    )),
    Seller("Pench Furnishings", _city("Nagpur"), "Pench Retail POS", "#7e22ce", "indian", (
        ("Teak dining table (6 seater)", "9403", "Nos", 28_000, 56_000), ("Cotton curtain pair", "6303", "Pair", 1_100, 2_600),
        ("Mattress queen 6 inch", "9404", "Nos", 9_500, 18_000), ("Bookshelf 5-tier", "9403", "Nos", 3_800, 7_400),
    )),
)

BUYER_COMPANIES = (
    "Rohini Constructions", "Lotus Dental Clinic", "Vidyapeeth Coaching Centre", "Harbour View Hotel",
    "Saraswati Public School", "Indus Pharma Distributors", "Greenfield Apartments RWA",
)


@dataclass(frozen=True)
class Line:
    description: str
    hsn: str
    qty: int
    unit: str
    rate: int


@dataclass
class Invoice(Document):
    doc_type = "invoice"
    code = "in"

    doc_id: str
    issued: datetime
    style: Style
    seller: Seller
    seller_gstin: str
    seller_address: tuple[str, ...]
    buyer_name: str
    buyer_gstin: str
    buyer: Person
    invoice_no: str
    gst_rate: int
    inter_state: bool
    lines: tuple[Line, ...]
    money: MoneyFormat
    words_style: str
    bank_account: str
    bank_ifsc: str

    @property
    def title(self) -> str:
        return f"Tax Invoice {self.invoice_no}"

    @property
    def creator(self) -> str:
        return self.seller.system

    @property
    def author(self) -> str:
        return self.seller.name

    @staticmethod
    def tax(amount: int, percent: float) -> int:
        return int((amount * percent + 50) // 100)

    def amounts(self, lines: tuple[Line, ...] | None = None) -> dict[str, int]:
        lines = lines if lines is not None else self.lines
        taxable = sum(line.qty * line.rate for line in lines)
        out = {"taxable-value": taxable}
        if self.inter_state:
            out["igst"] = self.tax(taxable, self.gst_rate)
        else:
            out["cgst"] = self.tax(taxable, self.gst_rate / 2)
            out["sgst"] = self.tax(taxable, self.gst_rate / 2)
        exact = taxable + sum(v for k, v in out.items() if k != "taxable-value")
        rounded = (exact + 50) // 100 * 100
        out["round-off"] = rounded - exact
        out["grand-total"] = rounded
        return out

    def _round_off(self, paise: int) -> str:
        return ("-" if paise < 0 else "") + self.money.format(abs(paise))

    def texts(self) -> dict[str, str]:
        fmt = self.money.format
        texts: dict[str, str] = {}
        for index, line in enumerate(self.lines, start=1):
            texts[f"rate:row {index}"] = fmt(line.rate)
            texts[f"amount:row {index}"] = fmt(line.qty * line.rate)
        amounts = self.amounts()
        for key in ("taxable-value", "cgst", "sgst", "igst"):
            if key in amounts:
                texts[key] = fmt(amounts[key])
        texts["round-off"] = self._round_off(amounts["round-off"])
        texts["grand-total"] = fmt(amounts["grand-total"])
        texts["grand-total-words"] = amount_in_words(amounts["grand-total"], self.words_style)
        return texts

    def alignment(self, key: str) -> str:
        return "left" if key == "grand-total-words" else "right"

    def primary_candidates(self, rng: random.Random, consistent: bool) -> Iterator[tuple[str, object]]:
        rows = list(enumerate(self.lines, start=1))
        rng.shuffle(rows)
        for index, line in rows:
            for value in inflate_paise(rng, line.rate):
                yield f"rate:row {index}", value

    def with_value(self, key: str, value: object) -> "Invoice":
        index = int(key.split(":row ")[1]) - 1
        lines = list(self.lines)
        lines[index] = replace(lines[index], rate=int(value))
        return replace(self, lines=tuple(lines))

    def format_value(self, key: str, value: object) -> str:
        return self.money.format(int(value))

    def is_consistent(self, texts: dict[str, str]) -> bool:
        lines = tuple(
            replace(line, rate=parse_amount(texts[f"rate:row {i}"])) for i, line in enumerate(self.lines, start=1)
        )
        for index, line in enumerate(lines, start=1):
            if parse_amount(texts[f"amount:row {index}"]) != line.qty * line.rate:
                return False
        taxable = sum(parse_amount(texts[f"amount:row {i}"]) for i in range(1, len(lines) + 1))
        if parse_amount(texts["taxable-value"]) != taxable:
            return False
        expected = self.amounts(lines)
        for key in ("cgst", "sgst", "igst"):
            if key in expected and parse_amount(texts[key]) != expected[key]:
                return False
        return (
            texts["round-off"] == self._round_off(expected["round-off"])
            and parse_amount(texts["grand-total"]) == expected["grand-total"]
            and texts["grand-total-words"] == amount_in_words(expected["grand-total"], self.words_style)
        )


def generate(rng: random.Random, doc_id: str, style: Style, issued: datetime) -> Invoice:
    seller = rng.choice(SELLERS)
    picks = rng.sample(seller.catalog, k=rng.randint(2, min(5, len(seller.catalog))))
    lines = tuple(
        Line(desc, hsn, rng.choice((1, 1, 2, 3, 4, 5, 6, 10, 12)) if unit in ("Nos", "Ream", "Pair", "Set", "Coil") else 1, unit,
             rng.randint(low, high) * 100 + rng.choice((0, 0, 0, 50)))
        for desc, hsn, unit, low, high in picks
    )
    buyer = random_person(rng)
    buyer_city = random_city(rng) if rng.random() < 0.35 else seller.city
    company = rng.random() < 0.65
    address_city = buyer_city
    return Invoice(
        doc_id=doc_id,
        issued=issued,
        style=style,
        seller=seller,
        seller_gstin=gstin(rng, seller.city.state_code, seller.name),
        seller_address=(f"Shop {rng.randint(1, 60)}, {rng.choice(('Industrial Estate', 'Commercial Complex', 'Market Yard', 'Trade Centre'))}",
                        f"{seller.city.name}, {seller.city.state} {seller.city.pin_prefix}{rng.randint(1, 99):03d}"),
        buyer_name=rng.choice(BUYER_COMPANIES) if company else buyer.name,
        buyer_gstin=gstin(rng, address_city.state_code, "B") if company else "",
        buyer=replace(buyer, city=address_city, address=(buyer.address[0], f"{address_city.name}, {address_city.state} {address_city.pin_prefix}{rng.randint(1, 99):03d}")),
        invoice_no=f"{seller.name[:3].upper()}/{issued.year % 100}-{issued.year % 100 + 1}/{rng.randint(10, 4999):04d}",
        gst_rate=rng.choice((5, 12, 18, 18, 18, 28)),
        inter_state=address_city.state_code != seller.city.state_code,
        lines=lines,
        money=MoneyFormat(seller.grouping),
        words_style=rng.choice(("rupees-only", "inr-only")),
        bank_account=account_number(rng, 14),
        bank_ifsc=ifsc(rng, rng.choice(("ARVC", "DPLB", "KNKB", "GUBK"))),
    )


def issued_at(rng: random.Random) -> datetime:
    start = datetime(2025, 1, 6, 9, 0, tzinfo=IST)
    return start + timedelta(minutes=rng.randrange(330 * 24 * 60))
