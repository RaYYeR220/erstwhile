import { infoAt, parsePdfDate } from '../bytes/info';
import type { Box } from '../pdf/matrix';
import type { LedgerExtraction, LedgerRow, LedgerTotal } from '../types';
import { isNumericToken, parseAmount, result, type Detector, type DetectorContext, type DraftFinding } from './context';
import { buildLayout, type Layout } from './layout';
import { runBox } from './visibility';

const DATE = /^(\d{1,2})[-/. ](\d{1,2}|[A-Za-z]{3,9})[-/. ](\d{2,4})$|^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseLedgerDate(s: string | undefined): Date | null {
  if (!s) return null;
  const m = DATE.exec(s.trim());
  if (!m) return null;
  if (m[4]) return new Date(Date.UTC(+m[4], +m[5]! - 1, +m[6]!));
  const day = +m[1]!;
  const month = /^\d+$/.test(m[2]!) ? +m[2]! : MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
  let year = +m[3]!;
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCDate() === day ? d : null;
}

const HEADER = {
  debit: /^(debit|debits|withdrawals?|dr\.?|paid\s*out)$/i,
  credit: /^(credit|credits|deposits?|cr\.?|paid\s*in)$/i,
  balance: /^balance$/i,
};

interface Tok {
  i: number;
  str: string;
}

/** Joins dates a producer drew as separate words ("01 Oct 2025"). */
function mergeDates(tokens: Tok[]): Tok[] {
  const out: Tok[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const a = tokens[k]!;
    const b = tokens[k + 1];
    const c = tokens[k + 2];
    if (b && c && /^\d{1,2}$/.test(a.str) && /^[A-Za-z]{3,9}$/.test(b.str) && /^\d{4}$/.test(c.str) && parseLedgerDate(`${a.str} ${b.str} ${c.str}`)) {
      out.push({ i: a.i, str: `${a.str} ${b.str} ${c.str}` });
      k += 2;
    } else {
      out.push(a);
    }
  }
  return out;
}

const OPENING = /opening|brought\s*forward|b\/f/i;
const TOTALISH = /total|closing|opening|brought\s*forward|carried\s*forward/i;
const isIdent = (s: string) => /\d{6,}/.test(s) && !/[,.]/.test(s);

interface LabelCluster {
  text: string;
  x0: number;
  x1: number;
}

/** Groups the words of a label line into phrases by the gaps between them. */
function labelClusters(tokens: Tok[], layout: Layout): LabelCluster[] {
  const out: LabelCluster[] = [];
  for (const t of tokens) {
    const r = layout.runs[t.i]!;
    const last = out[out.length - 1];
    if (last && r.x - last.x1 < 1.2 * r.size) {
      last.text += ` ${t.str}`;
      last.x1 = r.x + r.w;
    } else {
      out.push({ text: t.str, x0: r.x, x1: r.x + r.w });
    }
  }
  return out;
}

/**
 * Reads a bank-statement ledger straight from the layout when the page has
 * Debit/Credit/Balance headers, alongside or without a language model.
 * Transactions are dated rows; undated lines only contribute labelled totals,
 * including summary blocks that print labels on one line and values below.
 */
export function heuristicLedger(layout: Layout): LedgerExtraction | null {
  // A table header names Balance to the right of Debit/Credit and is not a summary caption
  // ("Opening Balance · Total Credits · Total Debits · Closing Balance").
  const isHeader = (l: (typeof layout.lines)[number]) => {
    if (l.tokens.some((t) => /^(total|opening|closing)$/i.test(t.str))) return false;
    const x = (re: RegExp) => {
      const t = l.tokens.find((tk) => re.test(tk.str));
      return t ? layout.runs[t.i]!.x : null;
    };
    const bal = x(HEADER.balance);
    const money = [x(HEADER.debit), x(HEADER.credit)].filter((v): v is number => v !== null);
    return bal !== null && money.length > 0 && money.every((m) => m < bal);
  };
  const headers = layout.lines.filter(isHeader);
  const first = headers[0];
  if (!first) return null;
  // Each page may print its own column header (and lay the columns out differently).
  const headerFor = (page: number) => headers.find((h) => h.page === page) ?? (page > first.page ? headers.filter((h) => h.page < page).pop() : undefined);
  const columnsOf = (header: (typeof layout.lines)[number]) => {
    const col = (re: RegExp) => {
      const t = header.tokens.find((tk) => re.test(tk.str));
      return t ? layout.runs[t.i]! : null;
    };
    return { debit: col(HEADER.debit), credit: col(HEADER.credit), balance: col(HEADER.balance) };
  };
  const centre = (r: { x: number; w: number }) => r.x + r.w / 2;
  const rows: LedgerRow[] = [];
  const totals: LedgerTotal[] = [];
  let previous: (typeof layout.lines)[number] | null = null;
  for (const line of layout.lines) {
    const above = previous;
    previous = line;
    const header = headerFor(line.page);
    if (!header || (header.page === line.page && line.baseline >= header.baseline)) continue;
    const cols = columnsOf(header);
    const tokens = mergeDates(line.tokens);
    const numeric = tokens.filter((t) => isNumericToken(t.str) && !parseLedgerDate(t.str) && !isIdent(t.str));
    if (numeric.length === 0) continue;
    const words = tokens.filter((t) => !isNumericToken(t.str) && !parseLedgerDate(t.str));
    const label = words.map((t) => t.str).join(' ');
    const dateTok = tokens.find((t) => parseLedgerDate(t.str));
    if (!dateTok) {
      if (words.length === 0 && above && above.page === line.page) {
        // A summary block: labels above, values below. Each value takes the label over it.
        const labels = labelClusters(above.tokens, layout);
        for (const t of numeric) {
          const c = centre(layout.runs[t.i]!);
          const lab =
            labels.find((l) => c >= l.x0 - 8 && c <= l.x1 + 8) ??
            [...labels].sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - c) - Math.abs((b.x0 + b.x1) / 2 - c))[0];
          const value = parseAmount(t.str);
          if (lab && value !== null && TOTALISH.test(lab.text)) totals.push({ label: lab.text, value, sourceRunIdx: [t.i] });
        }
        continue;
      }
      if (!TOTALISH.test(label)) continue;
      const last = numeric[numeric.length - 1]!;
      const value = parseAmount(last.str);
      if (value !== null) totals.push({ label, value, sourceRunIdx: [last.i] });
      if (!OPENING.test(label)) continue;
    }
    const row: LedgerRow = { page: line.page, description: label, sourceRunIdx: line.tokens.map((t) => t.i) };
    if (dateTok) row.date = dateTok.str;
    for (const t of numeric) {
      const r = layout.runs[t.i]!;
      const c = centre(r);
      const dist = (h: typeof cols.debit) => (h ? Math.abs(centre(h) - c) : Infinity);
      const best = (['debit', 'credit', 'balance'] as const).reduce((a, b) => (dist(cols[a]) <= dist(cols[b]) ? a : b));
      const value = parseAmount(t.str);
      if (value === null) continue;
      if (best === 'balance') row.balance = value;
      else row[best] = Math.abs(value);
    }
    if (row.balance !== undefined || row.debit !== undefined || row.credit !== undefined) rows.push(row);
  }
  if (rows.length < 3) return null;
  return { docType: 'bank-statement', rows, totals };
}

interface Mismatch {
  title: string;
  detail: string;
  expected: number;
  stated: number;
  sourceRunIdx: number[];
}

const close = (a: number, b: number) => Math.abs(a - b) < 0.011;
const fmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const findTotal = (totals: LedgerTotal[], re: RegExp) => totals.find((t) => re.test(t.label));

/** Rows that are themselves totals or adjustments; they are never added up as line items. */
const SUMMARY_ROW = /\b(gross|total|net\s*pay|net|sub\s*-?\s*total|grand|taxable|round\s*-?\s*off|closing|percentage|result|cgpa|sgpa|carried|brought)\b/i;

export function checkArithmetic(ledger: LedgerExtraction): Mismatch[] {
  const out: Mismatch[] = [];
  const { totals } = ledger;
  const items = ledger.rows.filter((r) => !SUMMARY_ROW.test(r.description));
  // A sum is only compared when at least two line items contributed to it; a partial or empty
  // transcription says nothing about the document.
  const sumOf = (pick: (r: LedgerRow) => number | undefined): { value: number; n: number } => {
    const vals = items.map(pick).filter((v): v is number => v !== undefined);
    return { value: vals.reduce((s, v) => s + v, 0), n: vals.length };
  };
  const rows = ledger.rows;
  if (ledger.docType === 'bank-statement') {
    let prev: LedgerRow | undefined;
    for (const r of rows) {
      if (prev?.balance !== undefined && r.balance !== undefined && (r.credit !== undefined || r.debit !== undefined)) {
        const expected = prev.balance + (r.credit ?? 0) - (r.debit ?? 0);
        if (!close(expected, r.balance)) {
          out.push({
            title: `Running balance breaks at “${r.description || r.date || 'a row'}”`,
            detail: `${fmt(prev.balance)} ${r.credit !== undefined ? `+ ${fmt(r.credit)}` : ''}${r.debit !== undefined ? ` − ${fmt(r.debit)}` : ''} should leave ${fmt(expected)}, but the statement shows ${fmt(r.balance)}.`,
            expected,
            stated: r.balance,
            sourceRunIdx: r.sourceRunIdx,
          });
        }
      }
      if (r.balance !== undefined) prev = r;
    }
    const opening = findTotal(totals, /opening|brought/i);
    const closing = findTotal(totals, /closing/i);
    const creditsTotal = findTotal(totals, /total\s*credit|total\s*deposit/i);
    const debitsTotal = findTotal(totals, /total\s*debit|total\s*withdraw/i);
    if (opening && closing && creditsTotal && debitsTotal) {
      const expected = opening.value + creditsTotal.value - debitsTotal.value;
      if (!close(expected, closing.value)) {
        out.push({
          title: 'Summary does not reconcile',
          detail: `Opening ${fmt(opening.value)} + credits ${fmt(creditsTotal.value)} − debits ${fmt(debitsTotal.value)} = ${fmt(expected)}, but the closing balance reads ${fmt(closing.value)}.`,
          expected,
          stated: closing.value,
          sourceRunIdx: closing.sourceRunIdx,
        });
      }
    }
    const lastBal = [...rows].reverse().find((r) => r.balance !== undefined)?.balance;
    if (closing && lastBal !== undefined && !close(closing.value, lastBal)) {
      out.push({ title: 'Closing balance disagrees with the last row', detail: `The closing balance reads ${fmt(closing.value)}; the final row's balance is ${fmt(lastBal)}.`, expected: lastBal, stated: closing.value, sourceRunIdx: closing.sourceRunIdx });
    }
    for (const [re, pick, what] of [
      [/total\s*credit|total\s*deposit/i, (r: LedgerRow) => r.credit, 'credits'],
      [/total\s*debit|total\s*withdraw/i, (r: LedgerRow) => r.debit, 'debits'],
    ] as const) {
      const t = findTotal(totals, re);
      const s = sumOf(pick);
      if (t && s.n >= 2 && !close(t.value, s.value)) out.push({ title: `Total ${what} do not add up`, detail: `The rows sum to ${fmt(s.value)}, but the total reads ${fmt(t.value)}.`, expected: s.value, stated: t.value, sourceRunIdx: t.sourceRunIdx });
    }
    return out;
  }
  if (ledger.docType === 'salary-slip') {
    const gross = findTotal(totals, /gross|total\s*earning/i);
    const ded = findTotal(totals, /total\s*deduction/i);
    const net = findTotal(totals, /net/i);
    const earnings = sumOf((r) => r.credit);
    const deductions = sumOf((r) => r.debit);
    if (gross && earnings.n >= 2 && !close(gross.value, earnings.value)) out.push({ title: 'Gross pay does not equal the earnings listed', detail: `Earnings sum to ${fmt(earnings.value)}; gross reads ${fmt(gross.value)}.`, expected: earnings.value, stated: gross.value, sourceRunIdx: gross.sourceRunIdx });
    if (ded && deductions.n >= 2 && !close(ded.value, deductions.value)) out.push({ title: 'Total deductions do not equal the items listed', detail: `Deductions sum to ${fmt(deductions.value)}; the total reads ${fmt(ded.value)}.`, expected: deductions.value, stated: ded.value, sourceRunIdx: ded.sourceRunIdx });
    if (gross && ded && net && !close(gross.value - ded.value, net.value)) out.push({ title: 'Net pay is not gross minus deductions', detail: `${fmt(gross.value)} − ${fmt(ded.value)} = ${fmt(gross.value - ded.value)}, but net pay reads ${fmt(net.value)}.`, expected: gross.value - ded.value, stated: net.value, sourceRunIdx: net.sourceRunIdx });
    return out;
  }
  if (ledger.docType === 'marksheet') {
    const total = findTotal(totals, /total/i);
    const markSum = sumOf((r) => r.credit);
    const marks = markSum.value;
    if (total && markSum.n >= 2 && !close(total.value, marks)) out.push({ title: 'Total marks do not equal the subject marks', detail: `Subject marks sum to ${fmt(marks)}; the total reads ${fmt(total.value)}.`, expected: marks, stated: total.value, sourceRunIdx: total.sourceRunIdx });
    const pct = findTotal(totals, /percent|%/i);
    const max = findTotal(totals, /max|out\s*of/i);
    if (pct && total && max && max.value > 0 && Math.abs((total.value / max.value) * 100 - pct.value) > 0.06) {
      out.push({ title: 'Percentage does not follow from the total', detail: `${fmt(total.value)} of ${fmt(max.value)} is ${((total.value / max.value) * 100).toFixed(2)}%, but the sheet states ${pct.value}%.`, expected: (total.value / max.value) * 100, stated: pct.value, sourceRunIdx: pct.sourceRunIdx });
    }
    return out;
  }
  if (ledger.docType === 'invoice') {
    const subtotal = findTotal(totals, /sub\s*-?\s*total|taxable/i);
    const lineSum = sumOf((r) => r.credit);
    if (subtotal && lineSum.n >= 2 && !close(subtotal.value, lineSum.value)) out.push({ title: 'Subtotal does not equal the line items', detail: `Line items sum to ${fmt(lineSum.value)}; the subtotal reads ${fmt(subtotal.value)}.`, expected: lineSum.value, stated: subtotal.value, sourceRunIdx: subtotal.sourceRunIdx });
    const taxes = totals.filter((t) => /gst|tax|vat|cess/i.test(t.label) && !/total|taxable/i.test(t.label));
    const adjustments = totals.filter((t) => /round|freight|shipping|charge|packing/i.test(t.label));
    const discounts = totals.filter((t) => /discount|rebate/i.test(t.label));
    const grand = totals.find((t) => /grand\s*total|total\s*(amount|payable|due)|invoice\s*total|^total(\s*\(.*\))?$/i.test(t.label.trim()));
    if (subtotal && grand && taxes.length) {
      const expected =
        subtotal.value + taxes.reduce((s, t) => s + t.value, 0) + adjustments.reduce((s, t) => s + t.value, 0) - discounts.reduce((s, t) => s + Math.abs(t.value), 0);
      if (!close(expected, grand.value)) out.push({ title: 'Invoice total is not subtotal plus tax', detail: `${fmt(subtotal.value)} with tax, adjustments and discounts comes to ${fmt(expected)}, but the total reads ${fmt(grand.value)}.`, expected, stated: grand.value, sourceRunIdx: grand.sourceRunIdx });
    }
  }
  return out;
}

interface LedgerSources {
  layout: Layout;
  /** Ledger from the language model, with every value it could not ground on the page removed. */
  model: LedgerExtraction | null;
  /** Ledger read from table headers, independent of any model. */
  heuristic: LedgerExtraction | null;
  ungrounded: number;
}

/**
 * Keeps only model-reported numbers that are actually printed in the runs the
 * model cites. Text inside a questioned document can try to steer a model;
 * grounding makes the model a reader of the page, never a source of numbers.
 */
export function groundLedger(ledger: LedgerExtraction, layout: Layout): { ledger: LedgerExtraction; ungrounded: number } {
  let ungrounded = 0;
  const printed = (idx: number[], value: number) =>
    idx.some((i) => {
      const r = layout.runs[i];
      if (!r) return false;
      const v = parseAmount(r.str);
      return v !== null && Math.abs(Math.abs(v) - Math.abs(value)) < 0.011;
    });
  const rows = ledger.rows.map((r) => {
    const out: LedgerRow = { ...r, sourceRunIdx: r.sourceRunIdx.filter((i) => Number.isInteger(i) && i >= 0 && i < layout.runs.length) };
    for (const key of ['debit', 'credit', 'balance'] as const) {
      const v = out[key];
      if (v === undefined) continue;
      if (!printed(out.sourceRunIdx, v)) {
        delete out[key];
        ungrounded++;
      }
    }
    return out;
  });
  const totals = ledger.totals.filter((t) => {
    const ok = printed(t.sourceRunIdx, t.value);
    if (!ok) ungrounded++;
    return ok;
  });
  return { ledger: { ...ledger, rows, totals }, ungrounded };
}

async function ledgerSources(ctx: DetectorContext): Promise<LedgerSources> {
  const layout = await buildLayout(ctx);
  const heuristic = heuristicLedger(layout);
  if (!ctx.ledger) return { layout, model: null, heuristic, ungrounded: 0 };
  const g = groundLedger(ctx.ledger, layout);
  return { layout, model: g.ledger, heuristic, ungrounded: g.ungrounded };
}

function primaryLedger(s: LedgerSources): { ledger: LedgerExtraction; source: 'model' | 'layout' } | null {
  if (s.model && s.model.rows.length > 0) return { ledger: s.model, source: 'model' };
  if (s.heuristic) return { ledger: s.heuristic, source: 'layout' };
  return null;
}

function boxFor(layout: Layout, idx: number[]): { page?: number; bbox?: Box } {
  const runs = idx.map((i) => layout.runs[i]).filter((r): r is NonNullable<typeof r> => !!r);
  const numeric = runs.filter((r) => isNumericToken(r.str));
  const pick = numeric[numeric.length - 1] ?? runs[0];
  return pick ? { page: pick.page, bbox: runBox(pick) } : {};
}

export const ledgerArithmetic: Detector = {
  id: 'D10_ledger_arithmetic',
  async run(ctx) {
    const s = await ledgerSources(ctx);
    const readings = [
      ...(s.model ? [{ ledger: s.model, source: 'model' as const }] : []),
      ...(s.heuristic ? [{ ledger: s.heuristic, source: 'layout' as const }] : []),
    ];
    if (readings.length === 0) return result('D10_ledger_arithmetic', [], 'no-ledger');
    // Both readings are checked; a break found by either counts, so a model that was
    // talked out of seeing an inconsistency cannot hide one the table headers expose.
    const seen = new Set<string>();
    const findings: DraftFinding[] = [];
    for (const { ledger, source } of readings) {
      for (const m of checkArithmetic(ledger)) {
        const key = `${m.stated.toFixed(2)}|${m.expected.toFixed(2)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({
          title: m.title,
          detail: m.detail,
          ...boxFor(s.layout, m.sourceRunIdx),
          evidence: {
            expected: Number(m.expected.toFixed(2)),
            stated: Number(m.stated.toFixed(2)),
            ledgerSource: source,
            docType: ledger.docType,
            ungroundedModelValues: s.ungrounded,
          },
        });
      }
    }
    return result('D10_ledger_arithmetic', findings);
  },
};

const PERIOD = /(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\s*(?:to|-|–|until|till)\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/i;
const DAY = 86_400_000;

export const dateSanity: Detector = {
  id: 'D11_date_sanity',
  async run(ctx) {
    const s = await ledgerSources(ctx);
    const primary = primaryLedger(s);
    if (!primary) return result('D11_date_sanity', [], 'no-ledger');
    const got = { ...primary, layout: s.layout };
    const findings: DraftFinding[] = [];
    const text = got.layout.lines.map((l) => l.tokens.map((t) => t.str).join(' ')).join('\n');
    const periodMatch = PERIOD.exec(text);
    const from = parseLedgerDate(got.ledger.period?.from ?? periodMatch?.[1]);
    const to = parseLedgerDate(got.ledger.period?.to ?? periodMatch?.[2]);
    const created = parsePdfDate((await infoAt(ctx.parsed, 0)).CreationDate);
    const outside: LedgerRow[] = [];
    const unordered: { row: LedgerRow; previous: Date }[] = [];
    const afterCreation: LedgerRow[] = [];
    let prev: Date | null = null;
    for (const r of got.ledger.rows) {
      const d = parseLedgerDate(r.date);
      if (!d) continue;
      if (from && to && (d.getTime() < from.getTime() || d.getTime() > to.getTime())) outside.push(r);
      if (got.ledger.docType === 'bank-statement' && prev && d.getTime() < prev.getTime() - DAY / 2) unordered.push({ row: r, previous: prev });
      if (created && d.getTime() > created.getTime() + DAY) afterCreation.push(r);
      prev = d;
    }
    const list = (rows: LedgerRow[]) => rows.slice(0, 4).map((r) => `“${r.description}” (${r.date})`).join(', ') + (rows.length > 4 ? ` and ${rows.length - 4} more` : '');
    if (outside.length && from && to) {
      findings.push({
        title: `${outside.length} transaction(s) fall outside the statement period`,
        detail: `The statement covers ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}, but lists ${list(outside)}.`,
        ...boxFor(got.layout, outside[0]!.sourceRunIdx),
        evidence: { count: outside.length, firstDate: outside[0]!.date ?? null, periodFrom: from.toISOString().slice(0, 10), periodTo: to.toISOString().slice(0, 10) },
      });
    }
    if (unordered.length) {
      const u = unordered[0]!;
      findings.push({
        title: `Rows out of date order at ${u.row.date}`,
        detail: `${unordered.length} row(s) are listed after a later-dated transaction, first “${u.row.description}” (${u.row.date}) after ${u.previous.toISOString().slice(0, 10)}.`,
        ...boxFor(got.layout, u.row.sourceRunIdx),
        evidence: { count: unordered.length, date: u.row.date ?? null, previous: u.previous.toISOString().slice(0, 10) },
      });
    }
    if (afterCreation.length && created) {
      findings.push({
        title: `${afterCreation.length} transaction(s) dated after the file was created`,
        detail: `The file records its own creation at ${created.toISOString().slice(0, 10)}, yet lists ${list(afterCreation)}.`,
        ...boxFor(got.layout, afterCreation[0]!.sourceRunIdx),
        evidence: { count: afterCreation.length, firstDate: afterCreation[0]!.date ?? null, created: created.toISOString() },
      });
    }
    return result('D11_date_sanity', findings);
  },
};
