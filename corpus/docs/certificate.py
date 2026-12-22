"""Degree certificates carrying a CGPA, its class and (for some issuers) a percentage equivalent."""

from __future__ import annotations

import random
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Iterator

from ..core.people import Person, random_person
from ..core.seeding import IST
from .base import Document, Style
from .marksheet import BODIES, ExamBody

DEGREES = (
    ("Bachelor of Technology", ("Computer Science and Engineering", "Electronics and Communication Engineering", "Mechanical Engineering", "Civil Engineering")),
    ("Bachelor of Science", ("Physics", "Chemistry", "Mathematics", "Biotechnology")),
    ("Bachelor of Commerce", ("Accounting and Finance", "Banking and Insurance")),
    ("Master of Business Administration", ("Finance", "Marketing", "Human Resource Management")),
    ("Master of Computer Applications", ("Computer Applications",)),
)

CLASS_BANDS = ((750, "First Class with Distinction"), (650, "First Class"), (550, "Second Class"), (0, "Pass Class"))


def class_for(cgpa: int) -> str:
    return next(label for cutoff, label in CLASS_BANDS if cgpa >= cutoff)


@dataclass
class Certificate(Document):
    doc_type = "certificate"
    code = "ce"

    doc_id: str
    issued: datetime
    style: Style
    body: ExamBody
    graduate: Person
    degree: str
    discipline: str
    cgpa: int
    show_percentage: bool
    formula: str
    registration_no: str
    serial_no: str
    exam_month: str
    convocation: date

    @property
    def title(self) -> str:
        return f"Degree Certificate {self.registration_no}"

    @property
    def creator(self) -> str:
        return self.body.system

    @property
    def author(self) -> str:
        return f"Registrar, {self.body.name}"

    def percentage(self, cgpa: int) -> str:
        value = cgpa * 9.5 / 100.0 if self.formula == "x9.5" else (cgpa - 75) / 10.0
        return f"{value:.2f}%"

    def texts(self) -> dict[str, str]:
        texts = {"cgpa": f"{self.cgpa / 100:.2f}"}
        if self.show_percentage:
            texts["percentage"] = self.percentage(self.cgpa)
        texts["class"] = class_for(self.cgpa)
        return texts

    def alignment(self, key: str) -> str:
        return "left"

    def primary_candidates(self, rng: random.Random, consistent: bool) -> Iterator[tuple[str, object]]:
        digits = f"{self.cgpa:03d}"
        bumps = [int(str(d) + digits[1:]) for d in range(int(digits[0]) + 1, 10)]
        nearby = list(range(self.cgpa + 3, min(985, self.cgpa + 260) + 1))
        rng.shuffle(bumps)
        rng.shuffle(nearby)
        for value in dict.fromkeys(bumps + nearby):
            if self.cgpa < value <= 985:
                yield "cgpa", value

    def with_value(self, key: str, value: object) -> "Certificate":
        return replace(self, cgpa=int(value))

    def format_value(self, key: str, value: object) -> str:
        return f"{int(value) / 100:.2f}"

    def is_consistent(self, texts: dict[str, str]) -> bool:
        cgpa = round(float(texts["cgpa"]) * 100)
        checks = [texts["class"] == class_for(cgpa)]
        if self.show_percentage:
            checks.append(texts["percentage"] == self.percentage(cgpa))
        return all(checks)


def generate(rng: random.Random, doc_id: str, style: Style, issued: datetime) -> Certificate:
    body = rng.choice([b for b in BODIES if b.kind == "university"])
    degree, disciplines = rng.choice(DEGREES)
    graduate = random_person(rng)
    return Certificate(
        doc_id=doc_id,
        issued=issued,
        style=style,
        body=body,
        graduate=graduate,
        degree=degree,
        discipline=rng.choice(disciplines),
        cgpa=rng.randint(520, 880),
        show_percentage=rng.random() < 0.5,
        formula=rng.choice(("x9.5", "minus0.75")),
        registration_no=f"{body.name.split()[0][:3].upper()}/{issued.year - rng.randint(3, 4)}/{rng.randint(1000, 99999)}",
        serial_no=f"{rng.randint(10**5, 10**6 - 1)}",
        exam_month=f"{rng.choice(('May', 'June', 'December'))} {issued.year if issued.month > 6 else issued.year - 1}",
        convocation=issued.date(),
    )


def issued_at(rng: random.Random) -> datetime:
    return datetime(2025, rng.choice((1, 2, 3, 8, 9, 11)), rng.randint(1, 28), rng.randint(10, 17), rng.randint(0, 59), rng.randint(0, 59), tzinfo=IST)
