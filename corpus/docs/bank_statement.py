"""Savings/current account statements with an arithmetically exact running balance."""

from __future__ import annotations

import random
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from typing import Iterator

from ..core.money import MoneyFormat, parse_amount
from ..core.people import CITIES, City, Person, account_number, ifsc, random_person
from ..core.seeding import IST
from .base import Document, Style, deflate_paise, inflate_paise


@dataclass(frozen=True)
class Bank:
    name: str
    short: str
    code: str
    city: City
    grouping: str
    cr_suffix: bool
    empty_cell: str
    system: str
    accent: str


def _city(name: str) -> City:
    return next(city for city in CITIES if city.name == name)


BANKS = (
    Bank("Aravalli Co-operative Bank Ltd.", "Aravalli Bank", "ARVC", _city("Jaipur"), "indian", True, "", "AravalliCBS Statement Service 4.2", "#7a2e1f"),
    Bank("Deccan Plateau Bank", "Deccan Plateau Bank", "DPLB", _city("Hyderabad"), "international", False, "-", "DPB Core eStatement 11.0", "#1f4e79"),
    Bank("Konkan Coastal Bank", "Konkan Coastal Bank", "KNKB", _city("Pune"), "indian", False, "", "KCB NetBanking Statement Engine", "#0b6e4f"),
    Bank("Gangetic Union Bank", "Gangetic Union Bank", "GUBK", _city("Patna"), "international", True, "0.00", "GUB Finacle-Style Reporter 7", "#5b2a86"),
    Bank("Nilgiri Small Finance Bank", "Nilgiri SFB", "NSFB", _city("Coimbatore"), "indian", False, "-", "Nilgiri Digital Statements 2.8", "#00627a"),
    Bank("Satpura Gramin Bank", "Satpura Gramin Bank", "SPGB", _city("Jabalpur"), "indian", True, "", "SGB Branch Reporting Suite", "#8a5a00"),
)

EMPLOYERS = (
    "ACME TECHNOLOGIES PVT LTD", "KAVERI SOFTECH PVT LTD", "SABARMATI TEXTILES", "VINDHYA INFRA PROJECTS",
    "COROMANDEL ANALYTICS LLP", "BRAHMAPUTRA LOGISTICS", "MALABAR SPICE EXPORTS",
)
MERCHANTS = (
    "Sharma Kirana Store", "Fresh Basket Mart", "City Medicals", "Annapurna Bhojanalaya", "Metro Fuel Station",
    "Book Corner", "Gupta Electronics", "Quickride Cabs", "Green Leaf Cafe", "Sai Hardware", "Om Sweets",
    "Daily Needs Supermarket", "Royal Tailors", "Hilltop Bakery",
)
VPA_HANDLES = ("@arvpay", "@dpbupi", "@kcbank", "@gubpay", "@nsfb", "@sgbupi")


@dataclass(frozen=True)
class Txn:
    day: date
    value_day: date
    description: str
    ref: str
    debit: int
    credit: int


@dataclass
class BankStatement(Document):
    doc_type = "bank-statement"
    code = "bs"

    doc_id: str
    issued: datetime
    style: Style
    bank: Bank
    holder: Person
    account_no: str
    account_type: str
    customer_id: str
    branch: str
    ifsc: str
    micr: str
    period: tuple[date, date]
    opening: int
    txns: tuple[Txn, ...]
    money: MoneyFormat
    cr_suffix: bool
    empty_cell: str
    show_value_date: bool
    show_ref: bool
    summary_position: str
    opening_row: bool

    @property
    def title(self) -> str:
        return f"Statement of Account {self.account_no[-4:]}"

    @property
    def creator(self) -> str:
        return self.bank.system

    @property
    def author(self) -> str:
        return self.bank.name

    def balances(self) -> list[int]:
        out, running = [], self.opening
        for txn in self.txns:
            running += txn.credit - txn.debit
            out.append(running)
        return out

    def _amount(self, paise: int) -> str:
        if paise == 0:
            return self.empty_cell
        return self.money.format(paise)

    def _balance(self, paise: int) -> str:
        return self.money.format(paise) + (" Cr" if self.cr_suffix else "")

    def texts(self) -> dict[str, str]:
        texts = {"opening-balance": self._balance(self.opening)}
        if self.opening_row:
            texts["balance:row 0"] = self._balance(self.opening)
        for index, (txn, balance) in enumerate(zip(self.txns, self.balances()), start=1):
            if txn.debit or self.empty_cell == "0.00":
                texts[f"debit:row {index}"] = self._amount(txn.debit) or "0.00"
            if txn.credit or self.empty_cell == "0.00":
                texts[f"credit:row {index}"] = self._amount(txn.credit) or "0.00"
            texts[f"balance:row {index}"] = self._balance(balance)
        texts["total-debits"] = self.money.format(sum(t.debit for t in self.txns))
        texts["total-credits"] = self.money.format(sum(t.credit for t in self.txns))
        texts["closing-balance"] = self._balance(self.balances()[-1])
        return texts

    def alignment(self, key: str) -> str:
        return "right"

    def primary_candidates(self, rng: random.Random, consistent: bool) -> Iterator[tuple[str, object]]:
        rows = list(enumerate(self.txns, start=1))
        if consistent:
            later = [row for row in rows if row[0] > len(rows) * 0.55]
            rows = later or rows
        credits = sorted((row for row in rows if row[1].credit), key=lambda row: -row[1].credit)
        debits = sorted((row for row in rows if row[1].debit), key=lambda row: -row[1].debit)
        pool = [("credit", row) for row in credits[:6]] * 3 + [("debit", row) for row in debits[:6]]
        rng.shuffle(pool)
        for side, (index, txn) in pool:
            if side == "credit":
                for value in inflate_paise(rng, txn.credit):
                    yield f"credit:row {index}", value
            else:
                for value in deflate_paise(rng, txn.debit):
                    yield f"debit:row {index}", value

    def with_value(self, key: str, value: object) -> "BankStatement":
        side, row = key.split(":row ")
        index = int(row) - 1
        txns = list(self.txns)
        txns[index] = replace(txns[index], **{side: int(value)})
        return replace(self, txns=tuple(txns))

    def format_value(self, key: str, value: object) -> str:
        return self.money.format(int(value))

    def is_consistent(self, texts: dict[str, str]) -> bool:
        def amount(key: str) -> int:
            text = texts.get(key, "")
            return parse_amount(text) if any(ch.isdigit() for ch in text) else 0

        running = amount("opening-balance")
        if self.opening_row and amount("balance:row 0") != running:
            return False
        total_debit = total_credit = 0
        for index in range(1, len(self.txns) + 1):
            debit, credit = amount(f"debit:row {index}"), amount(f"credit:row {index}")
            total_debit += debit
            total_credit += credit
            running += credit - debit
            if amount(f"balance:row {index}") != running:
                return False
        return (
            amount("total-debits") == total_debit
            and amount("total-credits") == total_credit
            and amount("closing-balance") == running
        )


def _txn_stream(rng: random.Random, start: date, end: date, opening: int, employer: str, rows: int, bank: Bank) -> list[Txn]:
    salary = rng.choice((18_500, 24_000, 32_000, 41_250, 56_800, 72_400, 95_000, 1_28_600)) * 100
    days = sorted(start + timedelta(days=rng.randrange((end - start).days + 1)) for _ in range(rows))
    salary_days = {d for d in days if d.day in (1, 2, 30, 31)} or {days[len(days) // 3]}
    txns: list[Txn] = []
    balance = opening
    handle = rng.choice(VPA_HANDLES)
    paid_months: set[tuple[int, int]] = set()
    for day in days:
        ref = str(rng.randint(10**11, 10**12 - 1))
        roll = rng.random()
        credit = debit = 0
        if day in salary_days and (day.year, day.month) not in paid_months:
            paid_months.add((day.year, day.month))
            credit = salary
            desc = f"Salary credit {employer.split()[0].title()}" if rng.random() < 0.5 else f"NEFT CR-{employer[:18]}-SAL"
        elif roll < 0.42:
            debit = rng.choice((rng.randint(40, 900), rng.randint(900, 4_500))) * 100 + rng.choice((0, 0, 50, 99))
            desc = f"UPI/DR/{ref[:8]}/{rng.choice(MERCHANTS)[:20]}"
        elif roll < 0.52:
            debit = rng.choice((500, 1_000, 2_000, 2_500, 5_000, 10_000)) * 100
            desc = f"ATM WDL {bank.city.name.upper()[:10]} {ref[-4:]}"
        elif roll < 0.60:
            debit = rng.randint(6_000, 28_000) * 100
            desc = rng.choice(("Rent transfer IMPS", "Home loan EMI", "Two-wheeler loan EMI", "SIP mutual fund"))
        elif roll < 0.68:
            debit = rng.randint(250, 3_200) * 100 + rng.randint(0, 99)
            desc = rng.choice(("Electricity bill BBPS", "Mobile recharge", "Broadband bill", "Gas cylinder booking", "Water bill"))
        elif roll < 0.84:
            credit = rng.randint(300, 15_000) * 100
            desc = f"UPI/CR/{ref[:8]}/{rng.choice(('Rohit', 'Meena', 'Arun', 'Priyanka', 'Salim', 'Kavita'))}{handle}"
        elif roll < 0.90:
            credit = rng.randint(1_000, 40_000) * 100
            desc = rng.choice(("Cash deposit CDM", "Cheque deposit clearing", "NEFT CR-Family transfer", "Refund online order"))
        elif roll < 0.95:
            credit = rng.randint(20, 1_800) * 100 + rng.randint(0, 99)
            desc = "Interest credit SB"
        else:
            debit = rng.choice((1_180, 2_360, 5_900, 11_800))
            desc = rng.choice(("SMS alert charges", "Debit card annual fee", "Cheque book charges"))
        if debit and debit > balance:
            debit, credit = 0, rng.randint(2_000, 25_000) * 100
            desc = "Cash deposit CDM"
        balance += credit - debit
        value_day = day if rng.random() < 0.85 else day + timedelta(days=1)
        txns.append(Txn(day, value_day, desc, ref[:10] if rng.random() < 0.7 else "", debit, credit))
    return txns


def generate(
    rng: random.Random,
    doc_id: str,
    style: Style,
    issued: datetime,
    bank: Bank | None = None,
    rows: int | None = None,
    months: int | None = None,
    holder: Person | None = None,
    salary_row: tuple[int, str, int] | None = None,
) -> BankStatement:
    bank = bank or rng.choice(BANKS)
    holder = holder or random_person(rng)
    rows = rows or rng.randint(15, 40)
    months = months or rng.choice((1, 2, 3))
    end_month = date(issued.year, issued.month, 1) - timedelta(days=1)
    start = date(end_month.year, end_month.month, 1)
    for _ in range(months - 1):
        start = date((start - timedelta(days=1)).year, (start - timedelta(days=1)).month, 1)
    opening = rng.randint(3_000, 2_40_000) * 100 + rng.randint(0, 99)
    employer = rng.choice(EMPLOYERS)
    txns = _txn_stream(rng, start, end_month, opening, employer, rows, bank)
    if salary_row is not None:
        index, description, amount = salary_row
        txn = txns[index]
        txns[index] = Txn(txn.day, txn.day, description, txn.ref, 0, amount)
    money = MoneyFormat(bank.grouping)
    branch_city = bank.city if rng.random() < 0.6 else holder.city
    return BankStatement(
        doc_id=doc_id,
        issued=issued,
        style=style,
        bank=bank,
        holder=holder,
        account_no=account_number(rng, rng.choice((11, 12, 14, 15))),
        account_type=rng.choice(("Savings Account", "Savings - Regular", "Current Account", "Salary Account")),
        customer_id=str(rng.randint(10**7, 10**9)),
        branch=f"{branch_city.name} {rng.choice(('Main', 'City', 'Station Road', 'Civil Lines', 'Market'))} Branch",
        ifsc=ifsc(rng, bank.code),
        micr=f"{branch_city.pin_prefix}{rng.randint(100, 999)}{rng.randint(100, 999)}",
        period=(start, end_month),
        opening=opening,
        txns=tuple(txns),
        money=money,
        cr_suffix=bank.cr_suffix,
        empty_cell=bank.empty_cell,
        show_value_date=rng.random() < 0.45,
        show_ref=rng.random() < 0.5,
        summary_position=rng.choice(("top", "bottom")),
        opening_row=rng.random() < 0.5,
    )


def issued_at(rng: random.Random) -> datetime:
    month = rng.randint(1, 11)
    return datetime(2025, month + 1, rng.randint(1, 6), rng.randint(8, 21), rng.randint(0, 59), rng.randint(0, 59), tzinfo=IST)
