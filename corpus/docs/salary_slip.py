"""Monthly salary slips: earnings, deductions, gross, net pay and net pay in words."""

from __future__ import annotations

import random
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Iterator

from ..core.money import MoneyFormat, amount_in_words, parse_amount
from ..core.people import CITIES, City, Person, pan, random_person, uan
from ..core.seeding import IST
from .base import Document, Style, inflate_paise


@dataclass(frozen=True)
class Employer:
    name: str
    city: City
    industry: str
    system: str
    grouping: str
    accent: str


def _city(name: str) -> City:
    return next(city for city in CITIES if city.name == name)


EMPLOYERS = (
    Employer("Kaveri Softech Pvt. Ltd.", _city("Bengaluru"), "software", "Kaveri HRMS Payroll 6.1", "indian", "#1d4ed8"),
    Employer("Brahmaputra Logistics Ltd.", _city("Guwahati"), "logistics", "PayDesk Cloud Payroll", "indian", "#b45309"),
    Employer("Sabarmati Textiles Pvt. Ltd.", _city("Ahmedabad"), "textiles", "SabTex SAP-like Payroll Export", "international", "#7c2d12"),
    Employer("Vindhya Infra Projects Ltd.", _city("Bhopal"), "infrastructure", "VIPL Payroll 2024", "indian", "#14532d"),
    Employer("Coromandel Analytics LLP", _city("Chennai"), "analytics", "Coromandel People Suite", "international", "#0f766e"),
    Employer("Malabar Spice Exports", _city("Kochi"), "exports", "Tally-style Payslip Generator", "indian", "#9f1239"),
)

DESIGNATIONS = (
    ("Software Engineer", "Engineering"), ("Senior Analyst", "Analytics"), ("Accounts Executive", "Finance"),
    ("Operations Manager", "Operations"), ("HR Associate", "Human Resources"), ("Site Engineer", "Projects"),
    ("Sales Officer", "Sales"), ("Quality Inspector", "Quality"), ("Team Lead", "Delivery"),
)
EARNING_LABELS = {
    "basic": "Basic Salary", "hra": "House Rent Allowance", "conveyance": "Conveyance Allowance",
    "medical": "Medical Allowance", "special": "Special Allowance", "lta": "Leave Travel Allowance",
}
DEDUCTION_LABELS = {
    "pf": "Provident Fund", "pt": "Professional Tax", "tds": "Income Tax (TDS)", "esi": "ESI", "lwf": "Labour Welfare Fund",
}
PRIMARY_EARNINGS = ("hra", "special", "conveyance", "lta")


@dataclass
class SalarySlip(Document):
    doc_type = "salary-slip"
    code = "ss"

    doc_id: str
    issued: datetime
    style: Style
    employer: Employer
    employee: Person
    employee_id: str
    designation: str
    department: str
    pan: str
    uan: str
    bank_name: str
    bank_account: str
    month: date
    paid_days: int
    month_days: int
    joined: date
    earnings: tuple[tuple[str, int], ...]
    deductions: tuple[tuple[str, int], ...]
    money: MoneyFormat
    words_style: str
    net_in_summary: bool

    @property
    def title(self) -> str:
        return f"Payslip {self.month.strftime('%B %Y')} - {self.employee_id}"

    @property
    def creator(self) -> str:
        return self.employer.system

    @property
    def author(self) -> str:
        return self.employer.name

    def gross(self) -> int:
        return sum(value for _, value in self.earnings)

    def total_deductions(self) -> int:
        return sum(value for _, value in self.deductions)

    def net(self) -> int:
        return self.gross() - self.total_deductions()

    def texts(self) -> dict[str, str]:
        fmt = self.money.format
        texts = {f"earning:{key}": fmt(value) for key, value in self.earnings}
        texts.update({f"deduction:{key}": fmt(value) for key, value in self.deductions})
        texts["gross-earnings"] = fmt(self.gross())
        texts["total-deductions"] = fmt(self.total_deductions())
        texts["net-pay"] = fmt(self.net())
        if self.net_in_summary:
            texts["net-pay:summary"] = fmt(self.net())
        texts["net-pay-words"] = amount_in_words(self.net(), self.words_style)
        return texts

    def alignment(self, key: str) -> str:
        return "left" if key == "net-pay-words" else "right"

    def primary_candidates(self, rng: random.Random, consistent: bool) -> Iterator[tuple[str, object]]:
        keys = [key for key, _ in self.earnings if key in PRIMARY_EARNINGS]
        rng.shuffle(keys)
        values = dict(self.earnings)
        for key in keys:
            for value in inflate_paise(rng, values[key]):
                yield f"earning:{key}", value

    def with_value(self, key: str, value: object) -> "SalarySlip":
        name = key.split(":", 1)[1]
        earnings = tuple((k, int(value) if k == name else v) for k, v in self.earnings)
        return replace(self, earnings=earnings)

    def format_value(self, key: str, value: object) -> str:
        return self.money.format(int(value))

    def is_consistent(self, texts: dict[str, str]) -> bool:
        earnings = sum(parse_amount(texts[f"earning:{key}"]) for key, _ in self.earnings)
        deductions = sum(parse_amount(texts[f"deduction:{key}"]) for key, _ in self.deductions)
        net = earnings - deductions
        checks = [
            parse_amount(texts["gross-earnings"]) == earnings,
            parse_amount(texts["total-deductions"]) == deductions,
            parse_amount(texts["net-pay"]) == net,
            texts["net-pay-words"] == amount_in_words(net, self.words_style),
        ]
        if self.net_in_summary:
            checks.append(parse_amount(texts["net-pay:summary"]) == net)
        return all(checks)


def generate(rng: random.Random, doc_id: str, style: Style, issued: datetime) -> SalarySlip:
    employer = rng.choice(EMPLOYERS)
    employee = random_person(rng, employer.city if rng.random() < 0.7 else None)
    designation, department = rng.choice(DESIGNATIONS)
    gross = rng.randint(22_000, 2_40_000)
    basic = round(gross * rng.choice((0.40, 0.45, 0.50)))
    hra = round(basic * rng.choice((0.40, 0.50)))
    conveyance = 1_600
    medical = 1_250 if rng.random() < 0.6 else 0
    lta = round(basic * 0.08) if rng.random() < 0.4 else 0
    special = max(gross - basic - hra - conveyance - medical - lta, 1_000)
    earnings = [("basic", basic), ("hra", hra), ("conveyance", conveyance)]
    if medical:
        earnings.append(("medical", medical))
    if lta:
        earnings.append(("lta", lta))
    earnings.append(("special", special))
    total = sum(v for _, v in earnings)
    pf = min(round(basic * 0.12), 1_800) if rng.random() < 0.5 else round(basic * 0.12)
    deductions = [("pf", pf), ("pt", rng.choice((200, 200, 208, 175)))]
    tds = round(max(total - 50_000, 0) * rng.choice((0.05, 0.1, 0.15)))
    if tds:
        deductions.append(("tds", tds))
    if total <= 21_000:
        deductions.append(("esi", round(total * 0.0075)))
    if rng.random() < 0.25:
        deductions.append(("lwf", rng.choice((12, 20, 25))))
    month = date(issued.year, issued.month, 1)
    month = date(month.year - 1, 12, 1) if month.month == 1 else date(month.year, month.month - 1, 1)
    month_days = 31 if month.month in (1, 3, 5, 7, 8, 10, 12) else (28 if month.month == 2 else 30)
    return SalarySlip(
        doc_id=doc_id,
        issued=issued,
        style=style,
        employer=employer,
        employee=employee,
        employee_id=f"{employer.name[:3].upper()}{rng.randint(1000, 99999)}",
        designation=designation,
        department=department,
        pan=pan(rng, "P", employee.last),
        uan=uan(rng),
        bank_name=rng.choice(("Aravalli Co-operative Bank", "Deccan Plateau Bank", "Konkan Coastal Bank", "Nilgiri Small Finance Bank")),
        bank_account="XXXXXXXX" + str(rng.randint(1000, 9999)),
        month=month,
        paid_days=month_days if rng.random() < 0.8 else month_days - rng.randint(1, 3),
        month_days=month_days,
        joined=date(rng.randint(2012, 2024), rng.randint(1, 12), rng.randint(1, 28)),
        earnings=tuple((k, v * 100) for k, v in earnings),
        deductions=tuple((k, v * 100) for k, v in deductions),
        money=MoneyFormat(employer.grouping),
        words_style=rng.choice(("rupees-only", "inr-only")),
        net_in_summary=rng.random() < 0.5,
    )


def issued_at(rng: random.Random) -> datetime:
    return datetime(2025, rng.randint(2, 12), rng.randint(1, 7), rng.randint(9, 19), rng.randint(0, 59), rng.randint(0, 59), tzinfo=IST)
