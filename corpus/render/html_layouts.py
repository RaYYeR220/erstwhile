"""HTML templates printed through Chromium.

Each registered figure is a single text node inside an element carrying a
``data-f`` attribute; the attribute never reaches the PDF, but its DOM order
is the paint order the locator uses to bind fields to text objects.
"""

from __future__ import annotations

from html import escape

from ..docs.bank_statement import BankStatement
from ..docs.certificate import Certificate
from ..docs.invoice import Invoice
from ..docs.marksheet import Marksheet
from ..docs.salary_slip import DEDUCTION_LABELS, EARNING_LABELS, SalarySlip
from .fonts import FAMILIES, css_stack, font_face_css
from .rl import initials

VERIFIED_LABEL = "Verified by:"


def _date(doc, value) -> str:
    return value.strftime(doc.style.extras["date_format"])


def _f(key: str, texts: dict[str, str], tag: str = "span", cls: str = "") -> str:
    attr = f' class="{cls}"' if cls else ""
    return f'<{tag}{attr} data-f="{escape(key)}">{escape(texts[key])}</{tag}>'


def _tint(hex_color: str, amount: float) -> str:
    hex_color = hex_color.lstrip("#")
    r, g, b = (int(hex_color[i : i + 2], 16) for i in (0, 2, 4))
    mix = lambda c: round(255 - (255 - c) * amount)
    return f"#{mix(r):02x}{mix(g):02x}{mix(b):02x}"


def _page(doc, body: str, extra_css: str = "", footer_note: str = "", landscape: bool = False) -> str:
    st = doc.style
    families = [st.body, st.heading, st.numbers]
    accent = st.accent
    table_css = {
        "grid": "td, th { border: 0.5pt solid #c8c8c8; }",
        "zebra": f"tbody tr:nth-child(even) td {{ background: {_tint(accent, st.extras['tint'])}; }}",
        "rules": "tbody td { border-bottom: 0.4pt solid #d0d0d0; }",
    }[st.table]
    head_bg = accent if st.table != "rules" else _tint(accent, 0.15)
    head_fg = "#ffffff" if st.table != "rules" else "#111111"
    note = footer_note.replace('"', "'")
    page_rule = (
        f"@page {{ size: A4{' landscape' if landscape else ''}; margin: 13mm 13mm 15mm 13mm;"
        f" @bottom-left {{ content: \"{note}\"; font-family: {css_stack(st.body)}; font-size: {st.size * 0.8:.1f}pt; color: #555; }}"
        f" @bottom-right {{ content: \"Page \" counter(page) \" of \" counter(pages); font-family: {css_stack(st.body)}; font-size: {st.size * 0.8:.1f}pt; color: #555; }} }}"
    )
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{escape(doc.title)}</title>
<style>
{font_face_css(families)}
{page_rule}
html, body {{ margin: 0; padding: 0; }}
body {{ font-family: {css_stack(st.body)}; font-size: {st.size}pt; color: #111; line-height: 1.35; }}
h1, h2, h3, .heading {{ font-family: {css_stack(st.heading)}; font-weight: {FAMILIES[st.heading].bold_weight}; margin: 0; }}
b, strong, th, .bold {{ font-weight: {FAMILIES[st.body].bold_weight}; }}
.num {{ font-family: {css_stack(st.numbers)}; text-align: right; white-space: nowrap; }}
[data-f], .num {{ font-feature-settings: "calt" 0; }}
.muted {{ color: #666; }}
.accent {{ color: {accent}; }}
table {{ border-collapse: collapse; width: 100%; }}
th {{ background: {head_bg}; color: {head_fg}; text-align: left; padding: 3pt 4pt; }}
td {{ padding: 2.6pt 4pt; vertical-align: top; }}
th.r, td.r {{ text-align: right; }}
th.c, td.c {{ text-align: center; }}
{table_css}
.emblem {{ display: inline-flex; align-items: center; justify-content: center; width: 30pt; height: 30pt;
  border-radius: {'6pt' if st.variant == 1 else '50%'}; background: {accent}; color: #fff;
  font-family: {css_stack(st.heading)}; font-weight: {FAMILIES[st.heading].bold_weight}; font-size: 10pt; }}
.verify {{ margin-top: 14pt; }}
.verify .line {{ display: inline-block; width: 170pt; border-bottom: 0.5pt solid #777; height: 9pt; margin-left: 6pt; }}
{extra_css}
</style></head><body>
{body}
</body></html>"""


def _verify_block(form_field: bool) -> str:
    return f'<div class="verify">{VERIFIED_LABEL}<span class="line"></span></div>' if form_field else ""


def bank_statement(doc: BankStatement, texts: dict[str, str], form_field: bool = False) -> str:
    st = doc.style
    cur = st.extras["currency"]
    center = st.header_align == "center"
    header = f"""
<header class="head {'center' if center else ''}">
  <div class="emblem">{initials(doc.bank.name)}</div>
  <div class="bank">
    <h1 class="accent">{escape(doc.bank.name)}</h1>
    <div class="muted">{escape(doc.branch)} &nbsp;|&nbsp; IFSC: {doc.ifsc} &nbsp;|&nbsp; MICR: {doc.micr}</div>
  </div>
  <h2 class="title">STATEMENT OF ACCOUNT</h2>
</header>
<div class="parties">
  <div><b>{escape(doc.holder.name.upper())}</b><br>{'<br>'.join(escape(line) for line in doc.holder.address)}</div>
  <table class="info">
    <tr><td class="muted">Account No.</td><td>: {doc.account_no}</td></tr>
    <tr><td class="muted">Account Type</td><td>: {escape(doc.account_type)}</td></tr>
    <tr><td class="muted">Customer ID</td><td>: {doc.customer_id}</td></tr>
    <tr><td class="muted">Statement Period</td><td>: {_date(doc, doc.period[0])} to {_date(doc, doc.period[1])}</td></tr>
    <tr><td class="muted">Statement Date</td><td>: {_date(doc, doc.issued)}</td></tr>
  </table>
</div>"""
    summary = f"""
<div class="summary">
  <div><span class="muted">Opening Balance ({cur})</span>{_f('opening-balance', texts, 'div', 'num bold')}</div>
  <div><span class="muted">Total Credits ({cur})</span>{_f('total-credits', texts, 'div', 'num bold')}</div>
  <div><span class="muted">Total Debits ({cur})</span>{_f('total-debits', texts, 'div', 'num bold')}</div>
  <div><span class="muted">Closing Balance ({cur})</span>{_f('closing-balance', texts, 'div', 'num bold')}</div>
</div>"""
    heads = ["<th>Date</th>"]
    if doc.show_value_date:
        heads.append("<th>Value Date</th>")
    heads.append("<th>Description</th>")
    if doc.show_ref:
        heads.append("<th>Ref No.</th>")
    heads += ['<th class="r">Debit</th>', '<th class="r">Credit</th>', '<th class="r">Balance</th>']
    rows = []
    if doc.opening_row:
        cells = [f"<td>{_date(doc, doc.period[0])}</td>"]
        if doc.show_value_date:
            cells.append("<td></td>")
        cells.append("<td><b>Opening Balance</b></td>")
        if doc.show_ref:
            cells.append("<td></td>")
        cells += ['<td class="num"></td>', '<td class="num"></td>', _f("balance:row 0", texts, "td", "num")]
        rows.append(f"<tr>{''.join(cells)}</tr>")
    for index, txn in enumerate(doc.txns, start=1):
        cells = [f"<td>{_date(doc, txn.day)}</td>"]
        if doc.show_value_date:
            cells.append(f"<td>{_date(doc, txn.value_day)}</td>")
        cells.append(f'<td class="desc">{escape(txn.description)}</td>')
        if doc.show_ref:
            cells.append(f'<td class="ref">{txn.ref}</td>')
        for side in ("debit", "credit"):
            key = f"{side}:row {index}"
            if key in texts:
                cells.append(_f(key, texts, "td", "num"))
            else:
                cells.append(f'<td class="num muted">{escape(doc.empty_cell)}</td>')
        cells.append(_f(f"balance:row {index}", texts, "td", "num"))
        rows.append(f"<tr>{''.join(cells)}</tr>")
    closing_note = "" if doc.summary_position == "bottom" else f"<p><b>Closing balance as on {_date(doc, doc.period[1])}</b></p>"
    body = (
        header
        + (summary if doc.summary_position == "top" else "")
        + f'<table class="txns"><thead><tr>{"".join(heads)}</tr></thead><tbody>{"".join(rows)}</tbody></table>'
        + (summary if doc.summary_position == "bottom" else closing_note)
        + '<p class="muted end">*** End of Statement ***</p>'
        + _verify_block(form_field)
    )
    css = f"""
.head {{ display: flex; align-items: center; gap: 10pt; border-bottom: 1pt solid {st.accent}; padding-bottom: 6pt; }}
.head .bank {{ flex: 1; }}
.head h1 {{ font-size: {st.size * 1.9:.1f}pt; }}
.head .title {{ font-size: {st.size * 1.25:.1f}pt; }}
.head.center {{ flex-direction: column; text-align: center; gap: 3pt; }}
.parties {{ display: flex; justify-content: space-between; margin: 10pt 0; }}
.parties .info {{ width: auto; }}
.parties .info td {{ padding: 0.6pt 4pt; border: none; background: none; }}
.summary {{ display: flex; border: 0.6pt solid {_tint(st.accent, 0.35)}; background: {_tint(st.accent, 0.07)}; margin: 6pt 0 10pt; }}
.summary > div {{ flex: 1; padding: 4pt 8pt; }}
.summary .num {{ font-size: {st.size * 1.1:.1f}pt; margin-top: 2pt; }}
.txns td.desc {{ word-break: break-word; }}
.txns td.ref {{ font-size: {st.size * 0.92:.1f}pt; }}
.txns thead {{ display: table-header-group; }}
.txns tr {{ break-inside: avoid; }}
.end {{ margin-top: 8pt; font-size: {st.size * 0.9:.1f}pt; }}
"""
    return _page(doc, body, css, "This is a computer-generated statement and does not require a signature.")


def salary_slip(doc: SalarySlip, texts: dict[str, str], form_field: bool = False) -> str:
    st = doc.style
    cur = st.extras["currency"]
    details = [
        ("Employee Name", f"<b>{escape(doc.employee.name)}</b>"), ("Employee ID", doc.employee_id),
        ("Designation", escape(doc.designation)), ("Department", escape(doc.department)),
        ("Date of Joining", _date(doc, doc.joined)), ("PAN", doc.pan), ("UAN", doc.uan),
        ("Bank", escape(doc.bank_name)), ("Bank A/c No.", doc.bank_account), ("Paid Days", f"{doc.paid_days} / {doc.month_days}"),
    ]
    detail_rows = "".join(
        f"<tr><td class='muted'>{details[i][0]}</td><td>{details[i][1]}</td>"
        + (f"<td class='muted'>{details[i + 1][0]}</td><td>{details[i + 1][1]}</td>" if i + 1 < len(details) else "<td></td><td></td>")
        + "</tr>"
        for i in range(0, len(details), 2)
    )
    lines = max(len(doc.earnings), len(doc.deductions))
    pay_rows = []
    for i in range(lines):
        cells = []
        if i < len(doc.earnings):
            key = doc.earnings[i][0]
            cells += [f"<td>{EARNING_LABELS[key]}</td>", _f(f"earning:{key}", texts, "td", "num")]
        else:
            cells += ["<td></td>", "<td></td>"]
        if i < len(doc.deductions):
            key = doc.deductions[i][0]
            cells += [f"<td>{DEDUCTION_LABELS[key]}</td>", _f(f"deduction:{key}", texts, "td", "num")]
        else:
            cells += ["<td></td>", "<td></td>"]
        pay_rows.append(f"<tr>{''.join(cells)}</tr>")
    summary = ""
    if doc.net_in_summary:
        summary = (f'<div class="netbox"><b>Net Pay for {doc.month.strftime("%B %Y")} ({cur})</b>'
                   f'{_f("net-pay:summary", texts, "span", "num bold big")}</div>')
    center = st.header_align == "center"
    head = (
        f'<header class="head center"><h1 class="accent">{escape(doc.employer.name)}</h1>'
        f'<div class="muted">{doc.employer.city.name}, {doc.employer.city.state}</div>'
        f'<h2>Payslip for the month of {doc.month.strftime("%B %Y")}</h2></header>'
        if center else
        f'<header class="head"><div class="emblem">{initials(doc.employer.name)}</div>'
        f'<div class="grow"><h1 class="accent">{escape(doc.employer.name)}</h1><div class="muted">{doc.employer.city.name}, {doc.employer.city.state}</div></div>'
        f'<div class="right"><h2>PAYSLIP</h2><div class="muted">{doc.month.strftime("%B %Y")}</div></div></header>'
    )
    body = f"""{head}
<table class="details">{detail_rows}</table>
{summary}
<table class="pay">
<thead><tr><th>Earnings</th><th class="r">Amount ({cur})</th><th>Deductions</th><th class="r">Amount ({cur})</th></tr></thead>
<tbody>{''.join(pay_rows)}</tbody>
<tfoot><tr><td><b>Gross Earnings</b></td>{_f('gross-earnings', texts, 'td', 'num bold')}<td><b>Total Deductions</b></td>{_f('total-deductions', texts, 'td', 'num bold')}</tr></tfoot>
</table>
<div class="net"><b>Net Pay ({cur})</b>{_f('net-pay', texts, 'span', 'num bold big')}</div>
<p class="words"><span class="muted">Amount in words: </span>{_f('net-pay-words', texts)}</p>
{_verify_block(form_field)}"""
    css = f"""
.head {{ display: flex; align-items: center; gap: 10pt; border-bottom: 1pt solid {st.accent}; padding-bottom: 6pt; }}
.head.center {{ flex-direction: column; gap: 2pt; text-align: center; }}
.head .grow {{ flex: 1; }} .head .right {{ text-align: right; }}
.head h1 {{ font-size: {st.size * 1.8:.1f}pt; }} .head h2 {{ font-size: {st.size * 1.25:.1f}pt; }}
.details {{ margin: 10pt 0; }} .details td {{ border: none !important; background: none !important; padding: 1.4pt 4pt; }}
.netbox {{ display: flex; justify-content: space-between; align-items: center; padding: 6pt 10pt; margin-bottom: 10pt;
  background: {_tint(st.accent, 0.08)}; border: 0.6pt solid {_tint(st.accent, 0.4)}; }}
.pay td:nth-child(2) {{ border-right: 0.5pt solid #ccc; }}
.pay tfoot td {{ border-top: 0.8pt solid #444; }}
.net {{ display: flex; justify-content: space-between; margin-top: 10pt; padding: 6pt 8pt; background: {_tint(st.accent, 0.1)}; font-size: {st.size * 1.1:.1f}pt; }}
.big {{ font-size: {st.size * 1.2:.1f}pt; }}
.words {{ font-size: {st.size * 0.95:.1f}pt; margin-top: 6pt; }}
"""
    return _page(doc, body, css, "This is a system generated payslip and does not require a signature.")


def marksheet(doc: Marksheet, texts: dict[str, str], form_field: bool = False) -> str:
    st = doc.style
    heads = ['<th class="c">S.No.</th>', "<th>Code</th>", "<th>Subject</th>", '<th class="c">Max.</th>']
    if doc.show_min:
        heads.append('<th class="c">Min.</th>')
    heads.append('<th class="c">Obtained</th>')
    if doc.show_grades:
        heads.append('<th class="c">Grade</th>')
    rows = []
    for index, subject in enumerate(doc.subjects, start=1):
        cells = [f'<td class="c">{index}</td>', _f(f"code:row {index}", texts, "td"), f"<td>{escape(subject.name)}</td>",
                 _f(f"max:row {index}", texts, "td", "c")]
        if doc.show_min:
            cells.append(_f(f"min:row {index}", texts, "td", "c"))
        cells.append(_f(f"marks:row {index}", texts, "td", "c bold"))
        if doc.show_grades:
            cells.append(_f(f"grade:row {index}", texts, "td", "c"))
        rows.append(f"<tr>{''.join(cells)}</tr>")
    total_cells = ['<td></td>', '<td></td>', '<td><b>GRAND TOTAL</b></td>', _f("total-max", texts, "td", "c bold")]
    if doc.show_min:
        total_cells.append("<td></td>")
    total_cells.append(_f("total-marks", texts, "td", "c bold"))
    if doc.show_grades:
        total_cells.append("<td></td>")
    title = "STATEMENT OF MARKS" if st.variant != 2 else "MARKS MEMORANDUM"
    body = f"""<div class="frame">
<header class="center"><div class="emblem">{initials(doc.body.name)}</div>
<h1 class="accent">{escape(doc.body.name.upper())}</h1>
<div class="muted">{doc.body.city.name}, {doc.body.city.state}</div>
<h2>{title}</h2><div class="bold">{escape(doc.programme)}</div><div>{doc.semester} &nbsp;-&nbsp; {doc.session}</div></header>
<table class="details">
<tr><td class="muted">Name of Candidate</td><td>: <b>{escape(doc.student.name.upper())}</b></td></tr>
<tr><td class="muted">Father's / Guardian's Name</td><td>: {escape(doc.guardian)}</td></tr>
<tr><td class="muted">Roll No.</td><td>: {doc.roll_no}</td></tr>
<tr><td class="muted">Enrolment No.</td><td>: {doc.enrolment_no}</td></tr>
</table>
<table class="marks"><thead><tr>{''.join(heads)}</tr></thead><tbody>{''.join(rows)}</tbody>
<tfoot><tr>{''.join(total_cells)}</tr></tfoot></table>
<table class="result">
<tr><td><b>Percentage</b></td>{_f('percentage', texts, 'td', 'bold')}</tr>
<tr><td><b>Result</b></td>{_f('result', texts, 'td', 'bold')}</tr>
</table>
{_verify_block(form_field)}
<div class="foot"><div>Serial No.: {doc.serial_no}<br>Date of Issue: {_date(doc, doc.issued)}</div>
<div class="sign">Controller of Examinations</div></div>
{'<p class="note muted">Min. = minimum marks required to pass the subject.</p>' if doc.show_min else ''}
</div>"""
    css = f"""
.frame {{ border: 1.6pt solid {st.accent}; outline: 0.5pt solid {st.accent}; outline-offset: -5pt; padding: 18pt 20pt; min-height: 245mm; box-sizing: border-box; position: relative; }}
header.center {{ text-align: center; }}
header h1 {{ font-size: {st.size * 1.75:.1f}pt; margin-top: 6pt; }}
header h2 {{ font-size: {st.size * 1.35:.1f}pt; margin: 10pt 0 4pt; }}
.details {{ margin: 14pt 0 10pt; width: auto; }} .details td {{ border: none !important; background: none !important; padding: 1.5pt 6pt 1.5pt 0; }}
.marks thead th {{ background: {_tint(st.accent, 0.16)}; color: #111; border: 0.5pt solid #777; }}
.marks tfoot td {{ background: {_tint(st.accent, 0.1)}; border-top: 0.8pt solid #777; }}
.result {{ width: auto; margin-top: 14pt; }} .result td {{ border: none !important; background: none !important; padding: 2pt 18pt 2pt 0; }}
.foot {{ position: absolute; left: 20pt; right: 20pt; bottom: 26pt; display: flex; justify-content: space-between; align-items: flex-end; font-size: {st.size * 0.9:.1f}pt; }}
.sign {{ border-top: 0.5pt solid #555; padding-top: 3pt; width: 160pt; text-align: center; }}
.note {{ position: absolute; left: 20pt; bottom: 8pt; font-size: {st.size * 0.75:.1f}pt; }}
"""
    return _page(doc, body, css)


def certificate(doc: Certificate, texts: dict[str, str], form_field: bool = False) -> str:
    st = doc.style
    landscape = st.extras["landscape"]
    pct = (f'<p>which is equivalent to a percentage of {_f("percentage", texts, "b")}</p>' if doc.show_percentage else "")
    body = f"""<div class="cert">
<div class="emblem big">{initials(doc.body.name)}</div>
<h1 class="accent">{escape(doc.body.name.upper())}</h1>
<div class="muted small">{doc.body.city.name}, {doc.body.city.state}</div>
<p class="lead">This is to certify that</p>
<div class="name heading">{escape(doc.graduate.name)}</div>
<p>has been admitted to the degree of</p>
<div class="degree heading accent">{escape(doc.degree)}</div>
<p>in {escape(doc.discipline)}</p>
<p>having secured a Cumulative Grade Point Average (ten-point scale) of {_f('cgpa', texts, 'b')}</p>
{pct}
<p>and was placed in {_f('class', texts, 'b')}</p>
<p>in the examination held in {doc.exam_month}.</p>
<div class="bottom">
  <div class="meta">Registration No.: {escape(doc.registration_no)}<br>Serial No.: {doc.serial_no}<br>Date: {_date(doc, doc.convocation)} &nbsp; Place: {doc.body.city.name}
  {_verify_block(form_field)}</div>
  <div class="signs"><span>Registrar</span><span>Vice-Chancellor</span></div>
</div>
</div>"""
    css = f"""
.cert {{ border: 2.2pt solid {st.accent}; outline: 0.6pt solid {st.accent}; outline-offset: -6pt; text-align: center;
  padding: 22pt 34pt; box-sizing: border-box; height: {'178mm' if landscape else '265mm'}; position: relative; }}
.cert p {{ margin: 5pt 0; }}
.emblem.big {{ width: 40pt; height: 40pt; font-size: 12pt; }}
.cert h1 {{ font-size: {st.size * 1.9:.1f}pt; margin-top: 8pt; }}
.small {{ font-size: {st.size * 0.85:.1f}pt; }}
.lead {{ margin-top: 16pt !important; }}
.name {{ font-size: {st.size * 1.85:.1f}pt; margin: 8pt 0; }}
.degree {{ font-size: {st.size * 1.4:.1f}pt; margin-top: 6pt; }}
.bottom {{ position: absolute; left: 34pt; right: 34pt; bottom: 26pt; display: flex; justify-content: space-between; align-items: flex-end; }}
.meta {{ text-align: left; font-size: {st.size * 0.75:.1f}pt; }}
.signs span {{ display: inline-block; width: 110pt; margin-left: 24pt; border-top: 0.5pt solid #444; padding-top: 3pt; font-size: {st.size * 0.8:.1f}pt; }}
"""
    return _page(doc, body, css, landscape=landscape)


def invoice(doc: Invoice, texts: dict[str, str], form_field: bool = False) -> str:
    st = doc.style
    cur = st.extras["currency"]
    rows = []
    for index, line in enumerate(doc.lines, start=1):
        rows.append(
            f'<tr><td class="c">{index}</td><td>{escape(line.description)}</td><td>{line.hsn}</td>'
            f'<td class="r">{line.qty}</td><td>{line.unit}</td>'
            f'{_f(f"rate:row {index}", texts, "td", "num")}{_f(f"amount:row {index}", texts, "td", "num")}</tr>'
        )
    half = f"{doc.gst_rate / 2:g}"
    totals = [("Taxable Value", "taxable-value")]
    totals += [(f"IGST @ {doc.gst_rate}%", "igst")] if doc.inter_state else [(f"CGST @ {half}%", "cgst"), (f"SGST @ {half}%", "sgst")]
    totals.append(("Round Off", "round-off"))
    total_rows = "".join(f"<tr><td>{label}</td>{_f(key, texts, 'td', 'num')}</tr>" for label, key in totals)
    buyer_lines = "<br>".join(escape(line) for line in doc.buyer.address)
    body = f"""<header class="head">
<div><h1 class="accent">{escape(doc.seller.name)}</h1>
<div class="muted">{'<br>'.join(escape(line) for line in doc.seller_address)}</div>
<div>GSTIN: {doc.seller_gstin} &nbsp; State: {doc.seller.city.state} ({doc.seller.city.state_code})</div></div>
<div class="right"><h2>TAX INVOICE</h2><div class="muted small">Original for Recipient</div></div>
</header>
<div class="parties">
<div><b class="accent">Bill To</b><br><b>{escape(doc.buyer_name)}</b><br>{buyer_lines}{'<br>GSTIN: ' + doc.buyer_gstin if doc.buyer_gstin else ''}</div>
<table class="meta">
<tr><td class="muted">Invoice No.</td><td>: {escape(doc.invoice_no)}</td></tr>
<tr><td class="muted">Invoice Date</td><td>: {_date(doc, doc.issued)}</td></tr>
<tr><td class="muted">Place of Supply</td><td>: {doc.buyer.city.state} ({doc.buyer.city.state_code})</td></tr>
<tr><td class="muted">Reverse Charge</td><td>: No</td></tr>
</table></div>
<table class="items"><thead><tr><th class="c">#</th><th>Description</th><th>HSN/SAC</th><th class="r">Qty</th><th>Unit</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead>
<tbody>{''.join(rows)}</tbody></table>
<div class="sums"><table class="totals">{total_rows}
<tr class="grand"><td><b>Grand Total ({cur})</b></td>{_f('grand-total', texts, 'td', 'num bold')}</tr></table></div>
<p class="muted words-label">Amount chargeable (in words):</p>
<p class="bold words">{_f('grand-total-words', texts)}</p>
<div class="pay"><div><b class="accent">Bank details for payment</b><br>A/c No.: {doc.bank_account} &nbsp; IFSC: {doc.bank_ifsc}</div>
<div class="right"><b>For {escape(doc.seller.name)}</b><br><br><span class="small">Authorised Signatory</span></div></div>
{_verify_block(form_field)}"""
    css = f"""
.head {{ display: flex; justify-content: space-between; border-bottom: 1pt solid {st.accent}; padding-bottom: 6pt; }}
.head h1 {{ font-size: {st.size * 2.0:.1f}pt; }} .head h2 {{ font-size: {st.size * 1.6:.1f}pt; }}
.right {{ text-align: right; }} .small {{ font-size: {st.size * 0.85:.1f}pt; }}
.parties {{ display: flex; justify-content: space-between; margin: 10pt 0; }}
.meta {{ width: auto; }} .meta td {{ border: none !important; background: none !important; padding: 1pt 4pt; }}
.items {{ margin-top: 6pt; border-bottom: 0.8pt solid #444; }}
.sums {{ display: flex; justify-content: flex-end; margin-top: 6pt; }}
.totals {{ width: 46%; }} .totals td {{ border: none !important; background: none !important; padding: 1.6pt 4pt; }}
.totals tr.grand td {{ background: {_tint(st.accent, 0.12)} !important; font-size: {st.size * 1.05:.1f}pt; }}
.words-label {{ margin: 12pt 0 0; }} .words {{ margin: 2pt 0 12pt; }}
.pay {{ display: flex; justify-content: space-between; margin-top: 10pt; }}
"""
    return _page(doc, body, css, "This is a computer generated invoice.")


TEMPLATES = {
    "bank-statement": bank_statement,
    "salary-slip": salary_slip,
    "marksheet": marksheet,
    "certificate": certificate,
    "invoice": invoice,
}


def render(doc, texts: dict[str, str], form_field: bool = False) -> str:
    return TEMPLATES[doc.doc_type](doc, texts, form_field)
