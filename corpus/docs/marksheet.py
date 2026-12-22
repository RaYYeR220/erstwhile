"""Statements of marks from fictional universities and school boards."""

from __future__ import annotations

import random
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Iterator

from ..core.people import CITIES, City, Person, random_person, SURNAMES, FIRST_NAMES
from ..core.seeding import IST
from .base import Document, Style


@dataclass(frozen=True)
class ExamBody:
    name: str
    city: City
    kind: str
    system: str
    accent: str


def _city(name: str) -> City:
    return next(city for city in CITIES if city.name == name)


BODIES = (
    ExamBody("Thar Institute of Technology", _city("Jodhpur"), "university", "TIT Examination Cell ERP", "#7f1d1d"),
    ExamBody("Narmada Valley University", _city("Jabalpur"), "university", "NVU Results Processing System", "#1e3a8a"),
    ExamBody("Shivalik University", _city("Lucknow"), "university", "SU e-Governance Exams", "#065f46"),
    ExamBody("Godavari College of Engineering", _city("Nagpur"), "university", "GCE Autonomous Exams 3.0", "#4c1d95"),
    ExamBody("Central Doab Board of School Education", _city("Lucknow"), "board", "CDBSE Result Publisher", "#9a3412"),
    ExamBody("Malnad Board of Secondary Education", _city("Mysuru"), "board", "MBSE Marks Statement Service", "#155e75"),
)

UNIVERSITY_PROGRAMMES = {
    "B.Tech. (Computer Science and Engineering)": [
        ("CS301", "Design and Analysis of Algorithms"), ("CS302", "Database Management Systems"),
        ("CS303", "Operating Systems"), ("CS304", "Computer Networks"), ("MA301", "Discrete Mathematics"),
        ("HS301", "Professional Communication"), ("CS305", "Software Engineering"),
    ],
    "B.Com. (Honours)": [
        ("BC201", "Corporate Accounting"), ("BC202", "Business Statistics"), ("BC203", "Income Tax Law and Practice"),
        ("BC204", "Business Law"), ("BC205", "Cost Accounting"), ("BC206", "Indian Economy"),
    ],
    "B.Sc. (Physics, Chemistry, Mathematics)": [
        ("PH201", "Thermal Physics"), ("CH201", "Organic Chemistry I"), ("MA201", "Real Analysis"),
        ("PH202", "Physics Laboratory II"), ("CH202", "Chemistry Laboratory II"), ("EN201", "English Communication"),
    ],
    "Master of Business Administration": [
        ("MB101", "Managerial Economics"), ("MB102", "Financial Accounting"), ("MB103", "Organisational Behaviour"),
        ("MB104", "Marketing Management"), ("MB105", "Quantitative Techniques"), ("MB106", "Business Communication"),
    ],
}
BOARD_PROGRAMMES = {
    "Senior Secondary Examination (Class XII) - Science": [
        ("301", "English Core"), ("041", "Mathematics"), ("042", "Physics"), ("043", "Chemistry"), ("083", "Computer Science"),
    ],
    "Senior Secondary Examination (Class XII) - Commerce": [
        ("301", "English Core"), ("030", "Economics"), ("054", "Business Studies"), ("055", "Accountancy"), ("041", "Mathematics"),
    ],
    "Secondary School Examination (Class X)": [
        ("184", "English Language and Literature"), ("002", "Hindi Course A"), ("041", "Mathematics Standard"),
        ("086", "Science"), ("087", "Social Science"),
    ],
}


@dataclass(frozen=True)
class Subject:
    code: str
    name: str
    max_marks: int
    min_marks: int
    obtained: int


def university_grade(pct: float) -> str:
    for cutoff, grade in ((90, "O"), (80, "A+"), (70, "A"), (60, "B+"), (50, "B"), (45, "C"), (40, "P")):
        if pct >= cutoff:
            return grade
    return "F"


def board_grade(pct: float) -> str:
    for cutoff, grade in ((91, "A1"), (81, "A2"), (71, "B1"), (61, "B2"), (51, "C1"), (41, "C2"), (33, "D")):
        if pct >= cutoff:
            return grade
    return "E"


@dataclass
class Marksheet(Document):
    doc_type = "marksheet"
    code = "ms"

    doc_id: str
    issued: datetime
    style: Style
    body: ExamBody
    student: Person
    guardian: str
    roll_no: str
    enrolment_no: str
    programme: str
    session: str
    semester: str
    subjects: tuple[Subject, ...]
    show_min: bool
    show_grades: bool
    percent_sign: bool
    serial_no: str

    @property
    def title(self) -> str:
        return f"Statement of Marks {self.roll_no}"

    @property
    def creator(self) -> str:
        return self.body.system

    @property
    def author(self) -> str:
        return f"Controller of Examinations, {self.body.name}"

    def grade(self, subject: Subject) -> str:
        pct = 100.0 * subject.obtained / subject.max_marks
        return board_grade(pct) if self.body.kind == "board" else university_grade(pct)

    @staticmethod
    def percentage_text(obtained: int, maximum: int, sign: bool) -> str:
        value = round(100.0 * obtained / maximum + 1e-9, 2)
        return f"{value:.2f}" + ("%" if sign else "")

    def result_text(self, subjects: tuple[Subject, ...]) -> str:
        if any(s.obtained < s.min_marks for s in subjects):
            return "FAIL"
        pct = 100.0 * sum(s.obtained for s in subjects) / sum(s.max_marks for s in subjects)
        if pct >= 75:
            return "PASS - DISTINCTION"
        if pct >= 60:
            return "PASS - FIRST DIVISION"
        if pct >= 45:
            return "PASS - SECOND DIVISION"
        return "PASS - THIRD DIVISION"

    def texts(self) -> dict[str, str]:
        texts: dict[str, str] = {}
        for index, subject in enumerate(self.subjects, start=1):
            texts[f"code:row {index}"] = subject.code
            texts[f"max:row {index}"] = str(subject.max_marks)
            if self.show_min:
                texts[f"min:row {index}"] = str(subject.min_marks)
            texts[f"marks:row {index}"] = str(subject.obtained)
            if self.show_grades:
                texts[f"grade:row {index}"] = self.grade(subject)
        total_max = sum(s.max_marks for s in self.subjects)
        total = sum(s.obtained for s in self.subjects)
        texts["total-max"] = str(total_max)
        texts["total-marks"] = str(total)
        texts["percentage"] = self.percentage_text(total, total_max, self.percent_sign)
        texts["result"] = self.result_text(self.subjects)
        return texts

    def alignment(self, key: str) -> str:
        return "center" if key.startswith(("max:", "min:", "marks:", "grade:")) else "left"

    def primary_candidates(self, rng: random.Random, consistent: bool) -> Iterator[tuple[str, object]]:
        rows = list(enumerate(self.subjects, start=1))
        rng.shuffle(rows)
        for index, subject in rows:
            digits = str(subject.obtained)
            bumps = [int(str(d) + digits[1:]) for d in range(int(digits[0]) + 1, 10)] if len(digits) == 2 else []
            nearby = list(range(subject.obtained + 3, subject.max_marks + 1))
            rng.shuffle(bumps)
            rng.shuffle(nearby)
            for value in dict.fromkeys(bumps + nearby[:30]):
                if subject.obtained < value <= subject.max_marks:
                    yield f"marks:row {index}", value

    def with_value(self, key: str, value: object) -> "Marksheet":
        index = int(key.split(":row ")[1]) - 1
        subjects = list(self.subjects)
        subjects[index] = replace(subjects[index], obtained=int(value))
        return replace(self, subjects=tuple(subjects))

    def format_value(self, key: str, value: object) -> str:
        return str(int(value))

    def is_consistent(self, texts: dict[str, str]) -> bool:
        subjects = tuple(
            replace(s, obtained=int(texts[f"marks:row {i}"])) for i, s in enumerate(self.subjects, start=1)
        )
        total = sum(s.obtained for s in subjects)
        total_max = sum(s.max_marks for s in subjects)
        checks = [
            texts["total-marks"] == str(total),
            texts["percentage"] == self.percentage_text(total, total_max, self.percent_sign),
            texts["result"] == self.result_text(subjects),
        ]
        if self.show_grades:
            for index, subject in enumerate(subjects, start=1):
                checks.append(texts[f"grade:row {index}"] == self.grade(subject))
        return all(checks)


def generate(rng: random.Random, doc_id: str, style: Style, issued: datetime) -> Marksheet:
    body = rng.choice(BODIES)
    programmes = BOARD_PROGRAMMES if body.kind == "board" else UNIVERSITY_PROGRAMMES
    programme = rng.choice(sorted(programmes))
    catalog = programmes[programme]
    count = len(catalog) if body.kind == "board" else rng.randint(5, len(catalog))
    ability = rng.uniform(0.42, 0.86)
    subjects = []
    for code, name in catalog[:count]:
        maximum = 100
        minimum = 33 if body.kind == "board" else rng.choice((35, 40))
        obtained = max(minimum + 2, min(maximum - 1, round(rng.gauss(ability * maximum, 9))))
        subjects.append(Subject(code, name, maximum, minimum, obtained))
    student = random_person(rng, body.city if rng.random() < 0.6 else None)
    if body.kind == "board":
        session = f"March {issued.year}"
        semester = "Annual Examination"
    else:
        session = f"{rng.choice(('May-June', 'November-December'))} {issued.year if issued.month > 6 else issued.year - 1}"
        semester = rng.choice(("Semester III", "Semester IV", "Semester V", "Semester VI", "Semester II"))
    return Marksheet(
        doc_id=doc_id,
        issued=issued,
        style=style,
        body=body,
        student=student,
        guardian=f"{rng.choice(FIRST_NAMES)} {student.last if rng.random() < 0.8 else rng.choice(SURNAMES)}",
        roll_no=str(rng.randint(10**6, 10**8)),
        enrolment_no=f"{body.name[:2].upper()}{issued.year - rng.randint(1, 3)}{rng.randint(10000, 99999)}",
        programme=programme,
        session=session,
        semester=semester,
        subjects=tuple(subjects),
        show_min=rng.random() < 0.6,
        show_grades=rng.random() < 0.55,
        percent_sign=rng.random() < 0.5,
        serial_no=f"{rng.choice('ABCDEFGH')}{rng.randint(100000, 999999)}",
    )


def issued_at(rng: random.Random) -> datetime:
    return datetime(2025, rng.choice((6, 7, 8, 12)), rng.randint(1, 28), rng.randint(10, 17), rng.randint(0, 59), rng.randint(0, 59), tzinfo=IST)
