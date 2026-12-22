"""ReportLab layouts for each document type.

Every figure the forgery pipeline may touch is drawn through ``Pen.field`` so
its paint order is recorded; the locator later binds those records to the
text objects in the finished PDF.
"""

from __future__ import annotations

import io

from reportlab.lib.colors import HexColor, white

from ..docs.bank_statement import BankStatement
from ..docs.certificate import Certificate
from ..docs.invoice import Invoice
from ..docs.marksheet import Marksheet
from ..docs.salary_slip import DEDUCTION_LABELS, EARNING_LABELS, SalarySlip
from .rl import Pen, Placement, initials, new_canvas, tint

MARGIN = 36.0
VERIFIED_LABEL = "Verified by:"


def _date(doc, value) -> str:
    return value.strftime(doc.style.extras["date_format"])


def _footer(pen: Pen, total_pages: int, note: str) -> None:
    size = pen.style.size * 0.85
    pen.rule(MARGIN, MARGIN + 14, pen.width - MARGIN, 0.4, "#bbbbbb")
    pen.text(MARGIN, MARGIN + 4, note, size=size, color="#555555")
    pen.text(pen.width - MARGIN, MARGIN + 4, f"Page {pen.page} of {total_pages}", size=size, color="#555555", align="right")


def _verified_slot(pen: Pen, x: float, y: float) -> tuple[float, float, float, float]:
    pen.text(x, y, VERIFIED_LABEL, size=pen.style.size, color="#333333")
    left = x + pen.measure(VERIFIED_LABEL) + 6
    pen.rule(left, y - 2, left + 170, 0.4, "#777777")
    return (left, y - 3, left + 170, y + pen.style.size + 3)


def _add_form_field(pen: Pen, rect: tuple[float, float, float, float]) -> None:
    x0, y0, x1, y1 = rect
    pen.canvas.acroForm.textfield(
        name="verified_by", tooltip="Verified by", x=x0, y=y0, width=x1 - x0, height=y1 - y0,
        borderWidth=0, borderStyle="solid", fillColor=None, borderColor=None, textColor=HexColor("#0b3d91"),
        forceBorder=False, fontName="Helvetica", fontSize=pen.style.size, relative=False,
    )


# --------------------------------------------------------------------------- bank statement

def _bank_statement(doc: BankStatement, texts: dict[str, str], form_field: bool, total_pages: int):
    buffer = io.BytesIO()
    canvas, width, height = new_canvas(buffer, False, doc)
    pen = Pen(canvas, doc.style, width, height)
    s = doc.style.size
    row_h = s * 1.95
    accent = doc.style.accent
    columns = [("Date", 50, "left")]
    if doc.show_value_date:
        columns.append(("Value Date", 50, "left"))
    columns.append(("Description", 0, "left"))
    if doc.show_ref:
        columns.append(("Ref No.", 58, "left"))
    balance_w = 74 if doc.cr_suffix else 64
    columns += [("Debit", 60, "right"), ("Credit", 60, "right"), ("Balance", balance_w, "right")]
    fixed = sum(w for _, w, _ in columns)
    table_w = width - 2 * MARGIN
    columns = [(name, w or table_w - fixed, align) for name, w, align in columns]
    xs = [MARGIN]
    for _, w, _ in columns:
        xs.append(xs[-1] + w)

    def header(first: bool) -> float:
        y = height - MARGIN
        if first:
            if doc.style.header_align == "center":
                pen.emblem(width / 2, y - 14, 14, initials(doc.bank.name))
                y -= 30 + s * 1.9
                pen.text(width / 2, y, doc.bank.name, "heading", True, s * 1.9, accent, "center")
                y -= s * 1.5
                pen.text(width / 2, y, f"{doc.branch}  |  IFSC: {doc.ifsc}  |  MICR: {doc.micr}", size=s * 0.95, color="#444444", align="center")
            else:
                pen.emblem(MARGIN + 14, y - 14, 14, initials(doc.bank.name))
                pen.text(MARGIN + 36, y - 10, doc.bank.name, "heading", True, s * 1.9, accent)
                pen.text(MARGIN + 36, y - 10 - s * 1.5, f"{doc.branch}  |  IFSC: {doc.ifsc}  |  MICR: {doc.micr}", size=s * 0.95, color="#444444")
                pen.text(width - MARGIN, y - 10, "STATEMENT OF ACCOUNT", "heading", True, s * 1.25, "#222222", "right")
                y -= 36
            if doc.style.header_align == "center":
                y -= s * 1.8
                pen.text(width / 2, y, "STATEMENT OF ACCOUNT", "heading", True, s * 1.25, "#222222", "center")
            y -= s * 1.2
            pen.rule(MARGIN, y, width - MARGIN, 0.8, accent)
            y -= s * 1.8
            top = y
            pen.text(MARGIN, y, doc.holder.name.upper(), bold=True)
            for line in doc.holder.address:
                y -= s * 1.35
                pen.text(MARGIN, y, line, color="#333333")
            info = [
                ("Account No.", doc.account_no), ("Account Type", doc.account_type), ("Customer ID", doc.customer_id),
                ("Statement Period", f"{_date(doc, doc.period[0])} to {_date(doc, doc.period[1])}"),
                ("Statement Date", _date(doc, doc.issued)),
            ]
            iy = top
            label_x = width / 2 + 20
            for label, value in info:
                pen.text(label_x, iy, label, size=s * 0.95, color="#555555")
                pen.text(label_x + 82, iy, f": {value}", size=s * 0.95)
                iy -= s * 1.35
            y = min(y, iy) - s * 1.2
            if doc.summary_position == "top":
                y = summary(y)
        else:
            pen.text(MARGIN, y - 8, doc.bank.name, "heading", True, s * 1.2, accent)
            pen.text(width - MARGIN, y - 8, f"Account No. {doc.account_no}  (continued)", size=s * 0.95, color="#444444", align="right")
            y -= 22
        pen.box(MARGIN, y - row_h + s * 0.55, table_w, row_h, fill=accent if doc.style.table != "rules" else tint(accent, 0.12))
        text_color = white if doc.style.table != "rules" else HexColor("#111111")
        for (name, w, align), x in zip(columns, xs):
            anchor = x + 3 if align == "left" else x + w - 3
            pen.text(anchor, y - row_h * 0.45, name, bold=True, size=s * 0.95, color=text_color, align=align)
        return y - row_h

    def summary(y: float) -> float:
        cells = [("Opening Balance", "opening-balance"), ("Total Credits", "total-credits"),
                 ("Total Debits", "total-debits"), ("Closing Balance", "closing-balance")]
        cell_w = table_w / 4
        pen.box(MARGIN, y - s * 3.4, table_w, s * 3.9, fill=tint(accent, 0.07), stroke=tint(accent, 0.35))
        for index, (label, key) in enumerate(cells):
            x = MARGIN + index * cell_w
            pen.text(x + 8, y - s * 0.6, f"{label} ({doc.style.extras['currency']})", size=s * 0.9, color="#555555")
            pen.field(key, x + cell_w - 10, y - s * 2.3, texts[key], bold=True, size=s * 1.1)
        return y - s * 5.2

    tail = 90 if doc.summary_position == "bottom" else 40
    note = "This is a computer-generated statement and does not require a signature."
    bottom_limit = MARGIN + 26

    y = header(True)
    entries = []
    if doc.opening_row:
        entries.append(None)
    entries += list(enumerate(doc.txns, start=1))
    stripe = tint(accent, doc.style.extras["tint"])
    for position, entry in enumerate(entries):
        if y - row_h < bottom_limit:
            _footer(pen, total_pages, note)
            pen.next_page()
            y = header(False)
        baseline = y + s * 0.15 - row_h * 0.45
        if doc.style.table == "zebra" and position % 2 == 1:
            pen.box(MARGIN, y - row_h + s * 0.55, table_w, row_h, fill=stripe)
        if entry is None:
            pen.text(xs[0] + 3, baseline, _date(doc, doc.period[0]))
            desc_index = [name for name, _, _ in columns].index("Description")
            pen.text(xs[desc_index] + 3, baseline, "Opening Balance", bold=True)
            pen.field("balance:row 0", xs[-1] - 3, baseline, texts["balance:row 0"])
        else:
            index, txn = entry
            col = 0
            pen.text(xs[col] + 3, baseline, _date(doc, txn.day))
            col += 1
            if doc.show_value_date:
                pen.text(xs[col] + 3, baseline, _date(doc, txn.value_day))
                col += 1
            desc_w = columns[col][1] - 6
            pen.text(xs[col] + 3, baseline, pen.fit(txn.description, desc_w))
            col += 1
            if doc.show_ref:
                pen.text(xs[col] + 3, baseline, txn.ref, size=s * 0.92)
                col += 1
            for key_prefix, offset in (("debit", 0), ("credit", 1)):
                key = f"{key_prefix}:row {index}"
                cell_text = texts.get(key, doc.empty_cell)
                right = xs[col + offset + 1] - 3
                if key in texts:
                    pen.field(key, right, baseline, cell_text)
                elif cell_text:
                    pen.text(right, baseline, cell_text, "numbers", align="right", color="#777777")
            pen.field(f"balance:row {index}", xs[-1] - 3, baseline, texts[f"balance:row {index}"])
        if doc.style.table == "grid":
            pen.box(MARGIN, y - row_h + s * 0.55, table_w, row_h, stroke="#c8c8c8", width=0.35)
            for x in xs[1:-1]:
                pen.rule(x, y + s * 0.55, x, 0.35, "#c8c8c8")
                pen.canvas.line(x, y + s * 0.55, x, y - row_h + s * 0.55)
        elif doc.style.table == "rules":
            pen.rule(MARGIN, y - row_h + s * 0.55, width - MARGIN, 0.3, "#d0d0d0")
        y -= row_h

    if y - tail < MARGIN + 30:
        _footer(pen, total_pages, note)
        pen.next_page()
        y = height - MARGIN - 20
    y -= s * 1.4
    if doc.summary_position == "bottom":
        y = summary(y)
    else:
        pen.text(MARGIN, y, "Closing balance as on " + _date(doc, doc.period[1]), bold=True)
        y -= s * 1.6
    pen.text(MARGIN, y, "*** End of Statement ***", size=s * 0.9, color="#555555")
    if form_field:
        _add_form_field(pen, _verified_slot(pen, MARGIN, y - s * 3.2))
    _footer(pen, total_pages, note)
    canvas.save()
    return buffer.getvalue(), pen.placements, pen.page


def bank_statement(doc: BankStatement, texts: dict[str, str], form_field: bool = False) -> tuple[bytes, list[Placement]]:
    _, _, pages = _bank_statement(doc, texts, form_field, 0)
    data, placements, _ = _bank_statement(doc, texts, form_field, pages)
    return data, placements


# --------------------------------------------------------------------------- salary slip

def salary_slip(doc: SalarySlip, texts: dict[str, str], form_field: bool = False) -> tuple[bytes, list[Placement]]:
    buffer = io.BytesIO()
    canvas, width, height = new_canvas(buffer, False, doc)
    pen = Pen(canvas, doc.style, width, height)
    s = doc.style.size
    accent = doc.style.accent
    y = height - MARGIN - 10
    center = doc.style.header_align == "center"
    if center:
        pen.text(width / 2, y, doc.employer.name, "heading", True, s * 1.9, accent, "center")
        y -= s * 1.6
        pen.text(width / 2, y, f"{doc.employer.city.name}, {doc.employer.city.state}", size=s, color="#444444", align="center")
        y -= s * 2.0
        pen.text(width / 2, y, f"Payslip for the month of {doc.month.strftime('%B %Y')}", "heading", True, s * 1.2, "#222222", "center")
    else:
        pen.emblem(MARGIN + 13, y - 4, 13, initials(doc.employer.name))
        pen.text(MARGIN + 34, y, doc.employer.name, "heading", True, s * 1.8, accent)
        pen.text(MARGIN + 34, y - s * 1.5, f"{doc.employer.city.name}, {doc.employer.city.state}", size=s, color="#444444")
        pen.text(width - MARGIN, y, "PAYSLIP", "heading", True, s * 1.5, "#222222", "right")
        pen.text(width - MARGIN, y - s * 1.5, doc.month.strftime("%B %Y"), size=s, color="#444444", align="right")
        y -= s * 1.5
    y -= s * 1.6
    pen.rule(MARGIN, y, width - MARGIN, 0.8, accent)
    y -= s * 2.0

    details = [
        ("Employee Name", doc.employee.name), ("Employee ID", doc.employee_id), ("Designation", doc.designation),
        ("Department", doc.department), ("Date of Joining", _date(doc, doc.joined)), ("PAN", doc.pan),
        ("UAN", doc.uan), ("Bank", doc.bank_name), ("Bank A/c No.", doc.bank_account),
        ("Paid Days", f"{doc.paid_days} / {doc.month_days}"),
    ]
    col_x = (MARGIN, width / 2 + 10)
    top = y
    for i, (label, value) in enumerate(details):
        x = col_x[i % 2]
        row_y = top - (i // 2) * s * 1.55
        pen.text(x, row_y, label, size=s * 0.95, color="#555555")
        pen.text(x + 92, row_y, value, size=s * 0.95, bold=label == "Employee Name")
    y = top - ((len(details) + 1) // 2) * s * 1.55 - s * 0.8

    if doc.net_in_summary:
        pen.box(MARGIN, y - s * 2.6, width - 2 * MARGIN, s * 3.2, fill=tint(accent, 0.08), stroke=tint(accent, 0.4))
        pen.text(MARGIN + 10, y - s * 1.45, f"Net Pay for {doc.month.strftime('%B %Y')} ({doc.style.extras['currency']})", bold=True)
        pen.field("net-pay:summary", width - MARGIN - 10, y - s * 1.45, texts["net-pay:summary"], bold=True, size=s * 1.25)
        y -= s * 4.2

    half = (width - 2 * MARGIN) / 2
    row_h = s * 1.9
    pen.box(MARGIN, y - row_h * 0.7, width - 2 * MARGIN, row_h, fill=accent if doc.style.table != "rules" else tint(accent, 0.15))
    head_color = white if doc.style.table != "rules" else HexColor("#111111")
    for x, label in ((MARGIN, "Earnings"), (MARGIN + half, "Deductions")):
        pen.text(x + 6, y - row_h * 0.3, label, bold=True, color=head_color)
        pen.text(x + half - 6, y - row_h * 0.3, f"Amount ({doc.style.extras['currency']})", bold=True, color=head_color, align="right")
    y -= row_h
    lines = max(len(doc.earnings), len(doc.deductions))
    for i in range(lines):
        baseline = y - row_h * 0.3
        if doc.style.table == "zebra" and i % 2 == 1:
            pen.box(MARGIN, y - row_h * 0.7, width - 2 * MARGIN, row_h, fill=tint(accent, doc.style.extras["tint"]))
        if i < len(doc.earnings):
            key, _ = doc.earnings[i]
            pen.text(MARGIN + 6, baseline, EARNING_LABELS[key])
            pen.field(f"earning:{key}", MARGIN + half - 6, baseline, texts[f"earning:{key}"])
        if i < len(doc.deductions):
            key, _ = doc.deductions[i]
            pen.text(MARGIN + half + 6, baseline, DEDUCTION_LABELS[key])
            pen.field(f"deduction:{key}", width - MARGIN - 6, baseline, texts[f"deduction:{key}"])
        if doc.style.table == "grid":
            pen.box(MARGIN, y - row_h * 0.7, half, row_h, stroke="#cccccc", width=0.35)
            pen.box(MARGIN + half, y - row_h * 0.7, half, row_h, stroke="#cccccc", width=0.35)
        elif doc.style.table == "rules":
            pen.rule(MARGIN, y - row_h * 0.7, width - MARGIN, 0.3, "#d4d4d4")
        y -= row_h
    pen.rule(MARGIN, y + row_h * 0.3, width - MARGIN, 0.8, "#444444")
    baseline = y - row_h * 0.3
    pen.text(MARGIN + 6, baseline, "Gross Earnings", bold=True)
    pen.field("gross-earnings", MARGIN + half - 6, baseline, texts["gross-earnings"], bold=True)
    pen.text(MARGIN + half + 6, baseline, "Total Deductions", bold=True)
    pen.field("total-deductions", width - MARGIN - 6, baseline, texts["total-deductions"], bold=True)
    y -= row_h * 1.6
    pen.box(MARGIN, y - row_h * 0.7, width - 2 * MARGIN, row_h * 1.2, fill=tint(accent, 0.1))
    pen.text(MARGIN + 6, y - row_h * 0.2, f"Net Pay ({doc.style.extras['currency']})", bold=True, size=s * 1.1)
    pen.field("net-pay", width - MARGIN - 6, y - row_h * 0.2, texts["net-pay"], bold=True, size=s * 1.15)
    y -= row_h * 1.6
    pen.text(MARGIN + 6, y, "Amount in words:", size=s * 0.95, color="#555555")
    pen.field("net-pay-words", MARGIN + 6 + pen.measure("Amount in words: ", size=s * 0.95), y, texts["net-pay-words"],
              role="body", size=s * 0.95, align="left")
    y -= s * 3
    if form_field:
        _add_form_field(pen, _verified_slot(pen, MARGIN + 6, y))
        y -= s * 2.5
    pen.text(width / 2, MARGIN + 30, "This is a system generated payslip and does not require a signature.",
             size=s * 0.85, color="#666666", align="center")
    canvas.save()
    return buffer.getvalue(), pen.placements


# --------------------------------------------------------------------------- marksheet

def marksheet(doc: Marksheet, texts: dict[str, str], form_field: bool = False) -> tuple[bytes, list[Placement]]:
    buffer = io.BytesIO()
    canvas, width, height = new_canvas(buffer, False, doc)
    pen = Pen(canvas, doc.style, width, height)
    s = doc.style.size
    accent = doc.style.accent
    pen.box(MARGIN - 12, MARGIN - 12, width - 2 * MARGIN + 24, height - 2 * MARGIN + 24, stroke=accent, width=1.6)
    pen.box(MARGIN - 7, MARGIN - 7, width - 2 * MARGIN + 14, height - 2 * MARGIN + 14, stroke=accent, width=0.5)
    y = height - MARGIN - 18
    pen.emblem(width / 2, y - 6, 16, initials(doc.body.name))
    y -= 40
    pen.text(width / 2, y, doc.body.name.upper(), "heading", True, s * 1.75, accent, "center")
    y -= s * 1.5
    pen.text(width / 2, y, f"{doc.body.city.name}, {doc.body.city.state}", size=s, color="#444444", align="center")
    y -= s * 2.2
    title = "STATEMENT OF MARKS" if doc.style.variant != 2 else "MARKS MEMORANDUM"
    pen.text(width / 2, y, title, "heading", True, s * 1.35, "#111111", "center")
    y -= s * 1.6
    pen.text(width / 2, y, doc.programme, bold=True, align="center")
    y -= s * 1.4
    pen.text(width / 2, y, f"{doc.semester}  -  {doc.session}", align="center", color="#333333")
    y -= s * 2.4
    details = [("Name of Candidate", doc.student.name.upper()), ("Father's / Guardian's Name", doc.guardian),
               ("Roll No.", doc.roll_no), ("Enrolment No.", doc.enrolment_no)]
    for label, value in details:
        pen.text(MARGIN + 8, y, label, color="#444444")
        pen.text(MARGIN + 150, y, f": {value}", bold=label == "Name of Candidate")
        y -= s * 1.5
    y -= s * 0.8

    columns = [("S.No.", 34, "center"), ("Code", 52, "left"), ("Subject", 0, "left"), ("Max.", 44, "center")]
    if doc.show_min:
        columns.append(("Min.", 44, "center"))
    columns.append(("Obtained", 58, "center"))
    if doc.show_grades:
        columns.append(("Grade", 44, "center"))
    table_w = width - 2 * MARGIN - 16
    fixed = sum(w for _, w, _ in columns)
    columns = [(n, w or table_w - fixed, a) for n, w, a in columns]
    xs = [MARGIN + 8]
    for _, w, _ in columns:
        xs.append(xs[-1] + w)
    row_h = s * 2.0
    pen.box(xs[0], y - row_h * 0.7, table_w, row_h, fill=tint(accent, 0.16), stroke="#777777", width=0.5)
    for (name, w, align), x in zip(columns, xs):
        anchor = x + w / 2 if align == "center" else x + 4
        pen.text(anchor, y - row_h * 0.3, name, bold=True, align=align)
    y -= row_h
    names = [n for n, _, _ in columns]
    for index, subject in enumerate(doc.subjects, start=1):
        baseline = y - row_h * 0.3
        if doc.style.table == "zebra" and index % 2 == 0:
            pen.box(xs[0], y - row_h * 0.7, table_w, row_h, fill=tint(accent, doc.style.extras["tint"]))
        cells = {"S.No.": str(index), "Subject": pen.fit(subject.name, columns[2][1] - 8)}
        for name, w, align in columns:
            x = xs[names.index(name)]
            center_x = x + w / 2
            if name in cells:
                pen.text(center_x if align == "center" else x + 4, baseline, cells[name], align=align)
            elif name == "Code":
                pen.field(f"code:row {index}", x + 4, baseline, texts[f"code:row {index}"], role="body", align="left")
            elif name == "Max.":
                pen.field(f"max:row {index}", center_x, baseline, texts[f"max:row {index}"], role="body", align="center")
            elif name == "Min.":
                pen.field(f"min:row {index}", center_x, baseline, texts[f"min:row {index}"], role="body", align="center")
            elif name == "Obtained":
                pen.field(f"marks:row {index}", center_x, baseline, texts[f"marks:row {index}"], role="body", bold=True, align="center")
            elif name == "Grade":
                pen.field(f"grade:row {index}", center_x, baseline, texts[f"grade:row {index}"], role="body", align="center")
        if doc.style.table in ("grid", "zebra"):
            pen.box(xs[0], y - row_h * 0.7, table_w, row_h, stroke="#999999", width=0.35)
            for x in xs[1:-1]:
                pen.canvas.line(x, y + row_h * 0.3, x, y - row_h * 0.7)
        else:
            pen.rule(xs[0], y - row_h * 0.7, xs[-1], 0.3, "#bbbbbb")
        y -= row_h
    baseline = y - row_h * 0.3
    pen.box(xs[0], y - row_h * 0.7, table_w, row_h, fill=tint(accent, 0.1), stroke="#777777", width=0.5)
    pen.text(xs[2] + 4, baseline, "GRAND TOTAL", bold=True)
    max_i = names.index("Max.")
    pen.field("total-max", xs[max_i] + columns[max_i][1] / 2, baseline, texts["total-max"], role="body", bold=True, align="center")
    obt_i = names.index("Obtained")
    pen.field("total-marks", xs[obt_i] + columns[obt_i][1] / 2, baseline, texts["total-marks"], role="body", bold=True, align="center")
    y -= row_h * 2.2
    pen.text(MARGIN + 8, y, "Percentage", bold=True)
    pen.field("percentage", MARGIN + 110, y, texts["percentage"], role="body", bold=True, align="left")
    y -= s * 1.7
    pen.text(MARGIN + 8, y, "Result", bold=True)
    pen.field("result", MARGIN + 110, y, texts["result"], role="body", bold=True, align="left")
    y -= s * 3
    if form_field:
        _add_form_field(pen, _verified_slot(pen, MARGIN + 8, y))
        y -= s * 2.5
    pen.text(MARGIN + 8, MARGIN + 42, f"Serial No.: {doc.serial_no}", size=s * 0.9)
    pen.text(MARGIN + 8, MARGIN + 28, f"Date of Issue: {_date(doc, doc.issued)}", size=s * 0.9)
    pen.rule(width - MARGIN - 170, MARGIN + 42, width - MARGIN - 10, 0.5, "#555555")
    pen.text(width - MARGIN - 90, MARGIN + 30, "Controller of Examinations", size=s * 0.9, align="center")
    if doc.show_min:
        pen.text(MARGIN + 8, MARGIN + 6, "Min. = minimum marks required to pass the subject.", size=s * 0.75, color="#666666")
    canvas.save()
    return buffer.getvalue(), pen.placements


# --------------------------------------------------------------------------- certificate

def certificate(doc: Certificate, texts: dict[str, str], form_field: bool = False) -> tuple[bytes, list[Placement]]:
    buffer = io.BytesIO()
    canvas, width, height = new_canvas(buffer, doc.style.extras["landscape"], doc)
    pen = Pen(canvas, doc.style, width, height)
    s = doc.style.size
    accent = doc.style.accent
    inset = 26
    pen.box(inset, inset, width - 2 * inset, height - 2 * inset, stroke=accent, width=2.2)
    pen.box(inset + 6, inset + 6, width - 2 * inset - 12, height - 2 * inset - 12, stroke=accent, width=0.6)
    for cx, cy in ((inset + 6, inset + 6), (width - inset - 6, inset + 6), (inset + 6, height - inset - 6), (width - inset - 6, height - inset - 6)):
        pen.box(cx - 5, cy - 5, 10, 10, fill=accent)
    cx = width / 2
    y = height - inset - 58
    pen.emblem(cx, y, 20, initials(doc.body.name))
    y -= 44
    pen.text(cx, y, doc.body.name.upper(), "heading", True, s * 1.9, accent, "center")
    y -= s * 1.5
    pen.text(cx, y, f"{doc.body.city.name}, {doc.body.city.state}", size=s * 0.85, color="#444444", align="center")
    y -= s * 2.6
    pen.text(cx, y, "This is to certify that", size=s, align="center", color="#222222")
    y -= s * 2.3
    pen.text(cx, y, doc.graduate.name, "heading", True, s * 1.85, "#111111", "center")
    y -= s * 2.1
    pen.text(cx, y, "has been admitted to the degree of", size=s, align="center", color="#222222")
    y -= s * 2.0
    pen.text(cx, y, doc.degree, "heading", True, s * 1.4, accent, "center")
    y -= s * 1.6
    pen.text(cx, y, f"in {doc.discipline}", size=s * 1.05, align="center")
    y -= s * 2.2

    def sentence(parts: list[tuple[str, str | None]], y_line: float) -> None:
        total = sum(pen.measure(text, bold=key is not None) for text, key in parts)
        x = cx - total / 2
        for text, key in parts:
            if key is None:
                x += pen.text(x, y_line, text)
            else:
                x += pen.field(key, x, y_line, text, role="body", bold=True, align="left")

    sentence([("having secured a Cumulative Grade Point Average (ten-point scale) of ", None), (texts["cgpa"], "cgpa")], y)
    y -= s * 1.7
    if doc.show_percentage:
        sentence([("which is equivalent to a percentage of ", None), (texts["percentage"], "percentage")], y)
        y -= s * 1.7
    sentence([("and was placed in ", None), (texts["class"], "class")], y)
    y -= s * 1.7
    pen.text(cx, y, f"in the examination held in {doc.exam_month}.", size=s, align="center")
    bottom = inset + 50
    pen.text(inset + 40, bottom + 30, f"Registration No.: {doc.registration_no}", size=s * 0.75)
    pen.text(inset + 40, bottom + 30 - s * 1.2, f"Serial No.: {doc.serial_no}", size=s * 0.75)
    pen.text(inset + 40, bottom + 30 - s * 2.4, f"Date: {_date(doc, doc.convocation)}   Place: {doc.body.city.name}", size=s * 0.75)
    for x, label in ((width - inset - 250, "Registrar"), (width - inset - 110, "Vice-Chancellor")):
        pen.rule(x - 55, bottom + 22, x + 55, 0.5, "#444444")
        pen.text(x, bottom + 10, label, size=s * 0.8, align="center")
    if form_field:
        _add_form_field(pen, _verified_slot(pen, inset + 40, bottom - 8))
    canvas.save()
    return buffer.getvalue(), pen.placements


# --------------------------------------------------------------------------- invoice

def invoice(doc: Invoice, texts: dict[str, str], form_field: bool = False) -> tuple[bytes, list[Placement]]:
    buffer = io.BytesIO()
    canvas, width, height = new_canvas(buffer, False, doc)
    pen = Pen(canvas, doc.style, width, height)
    s = doc.style.size
    accent = doc.style.accent
    y = height - MARGIN - 10
    pen.text(MARGIN, y, doc.seller.name, "heading", True, s * 2.0, accent)
    pen.text(width - MARGIN, y, "TAX INVOICE", "heading", True, s * 1.6, "#111111", "right")
    y -= s * 1.6
    for line in doc.seller_address:
        pen.text(MARGIN, y, line, size=s * 0.95, color="#444444")
        y -= s * 1.3
    pen.text(MARGIN, y, f"GSTIN: {doc.seller_gstin}   State: {doc.seller.city.state} ({doc.seller.city.state_code})", size=s * 0.95)
    pen.text(width - MARGIN, height - MARGIN - 10 - s * 1.6, "Original for Recipient", size=s * 0.85, color="#666666", align="right")
    y -= s * 1.4
    pen.rule(MARGIN, y, width - MARGIN, 0.9, accent)
    y -= s * 1.9
    top = y
    pen.text(MARGIN, y, "Bill To", bold=True, color=accent)
    y -= s * 1.4
    pen.text(MARGIN, y, doc.buyer_name, bold=True)
    for line in doc.buyer.address:
        y -= s * 1.3
        pen.text(MARGIN, y, line, color="#333333")
    if doc.buyer_gstin:
        y -= s * 1.3
        pen.text(MARGIN, y, f"GSTIN: {doc.buyer_gstin}")
    meta = [("Invoice No.", doc.invoice_no), ("Invoice Date", _date(doc, doc.issued)),
            ("Place of Supply", f"{doc.buyer.city.state} ({doc.buyer.city.state_code})"), ("Reverse Charge", "No")]
    my = top
    for label, value in meta:
        pen.text(width / 2 + 40, my, label, color="#555555")
        pen.text(width / 2 + 130, my, f": {value}")
        my -= s * 1.4
    y = min(y, my) - s * 1.6
    columns = [("#", 22, "center"), ("Description", 0, "left"), ("HSN/SAC", 52, "left"), ("Qty", 32, "right"),
               ("Unit", 36, "left"), ("Rate", 68, "right"), ("Amount", 78, "right")]
    table_w = width - 2 * MARGIN
    fixed = sum(w for _, w, _ in columns)
    columns = [(n, w or table_w - fixed, a) for n, w, a in columns]
    xs = [MARGIN]
    for _, w, _ in columns:
        xs.append(xs[-1] + w)
    row_h = s * 2.0
    pen.box(MARGIN, y - row_h * 0.7, table_w, row_h, fill=accent if doc.style.table != "rules" else tint(accent, 0.15))
    head = white if doc.style.table != "rules" else HexColor("#111111")
    for (name, w, align), x in zip(columns, xs):
        anchor = {"left": x + 4, "right": x + w - 4, "center": x + w / 2}[align]
        pen.text(anchor, y - row_h * 0.3, name, bold=True, color=head, align=align)
    y -= row_h
    for index, line in enumerate(doc.lines, start=1):
        baseline = y - row_h * 0.3
        if doc.style.table == "zebra" and index % 2 == 0:
            pen.box(MARGIN, y - row_h * 0.7, table_w, row_h, fill=tint(accent, doc.style.extras["tint"]))
        pen.text(xs[0] + 11, baseline, str(index), align="center")
        pen.text(xs[1] + 4, baseline, pen.fit(line.description, columns[1][1] - 8))
        pen.text(xs[2] + 4, baseline, line.hsn)
        pen.text(xs[4] - 4, baseline, str(line.qty), align="right")
        pen.text(xs[4] + 4, baseline, line.unit)
        pen.field(f"rate:row {index}", xs[6] - 4, baseline, texts[f"rate:row {index}"])
        pen.field(f"amount:row {index}", xs[7] - 4, baseline, texts[f"amount:row {index}"])
        if doc.style.table == "grid":
            pen.box(MARGIN, y - row_h * 0.7, table_w, row_h, stroke="#c8c8c8", width=0.35)
        elif doc.style.table == "rules":
            pen.rule(MARGIN, y - row_h * 0.7, width - MARGIN, 0.3, "#d0d0d0")
        y -= row_h
    pen.rule(MARGIN, y + row_h * 0.3, width - MARGIN, 0.8, "#444444")
    y -= s * 1.2
    half_rate = f"{doc.gst_rate / 2:g}"
    totals = [("Taxable Value", "taxable-value")]
    if doc.inter_state:
        totals.append((f"IGST @ {doc.gst_rate}%", "igst"))
    else:
        totals += [(f"CGST @ {half_rate}%", "cgst"), (f"SGST @ {half_rate}%", "sgst")]
    totals.append(("Round Off", "round-off"))
    label_x = width - MARGIN - 210
    for label, key in totals:
        pen.text(label_x, y, label)
        pen.field(key, width - MARGIN - 4, y, texts[key])
        y -= s * 1.5
    pen.box(label_x - 6, y - s * 0.7, width - MARGIN - label_x + 6, s * 2.0, fill=tint(accent, 0.12))
    pen.text(label_x, y, f"Grand Total ({doc.style.extras['currency']})", bold=True)
    pen.field("grand-total", width - MARGIN - 4, y, texts["grand-total"], bold=True, size=s * 1.1)
    y -= s * 2.6
    pen.text(MARGIN, y, "Amount chargeable (in words):", size=s * 0.95, color="#555555")
    y -= s * 1.4
    pen.field("grand-total-words", MARGIN, y, texts["grand-total-words"], role="body", bold=True, size=s * 0.95, align="left")
    y -= s * 2.6
    pen.text(MARGIN, y, "Bank details for payment", bold=True, color=accent)
    y -= s * 1.35
    pen.text(MARGIN, y, f"A/c No.: {doc.bank_account}   IFSC: {doc.bank_ifsc}", size=s * 0.95)
    pen.text(width - MARGIN, y + s * 1.35, f"For {doc.seller.name}", bold=True, align="right")
    pen.text(width - MARGIN, y - s * 2.4, "Authorised Signatory", size=s * 0.9, align="right")
    y -= s * 4
    if form_field:
        _add_form_field(pen, _verified_slot(pen, MARGIN, y))
    pen.text(width / 2, MARGIN + 20, "This is a computer generated invoice.", size=s * 0.85, color="#666666", align="center")
    canvas.save()
    return buffer.getvalue(), pen.placements


RENDERERS = {
    "bank-statement": bank_statement,
    "salary-slip": salary_slip,
    "marksheet": marksheet,
    "certificate": certificate,
    "invoice": invoice,
}


def render(doc, texts: dict[str, str], form_field: bool = False) -> tuple[bytes, list[Placement]]:
    return RENDERERS[doc.doc_type](doc, texts, form_field)
