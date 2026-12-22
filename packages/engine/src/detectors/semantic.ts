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
  /** Which check failed (running-balance, total-credits, marks-total, …). */
  kind: string;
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
/**
 * A summary line (totals, gross, net pay, carried forward…) is not a line item. The label must start
 * with the summary phrase, and on a bank statement a dated row is always a transaction, so a forged
 * row cannot be hidden from the sums by giving it a summary-sounding name.
 */
const SUMMARY_LABEL = /^\s*(gross|totals?|net\s*(pay|salary|amount|payable)?|sub\s*-?\s*total|grand\s*total|taxable|round\s*-?\s*off|closing|percentage|result|cgpa|sgpa|carried|brought|balance\s+(carried|brought))\b/i;
const isSummary = (r: LedgerRow, docType: LedgerExtraction['docType']) => SUMMARY_LABEL.test(r.description) && (docType !== 'bank-statement' || !r.date);

export function checkArithmetic(ledger: LedgerExtraction): Mismatch[] {
  return arithmetic(ledger).mismatches;
}

/** Runs every check the ledger allows; `evaluated` names the checks that had enough figures to run. */
export interface Coverage {
  /** True when the reading skipped a line that holds a figure, so its sums cannot be trusted. */
  incomplete: boolean;
  /** True when the reading skipped a figure-bearing line between these two rows. */
  gapBetween(a: LedgerRow, b: LedgerRow): boolean;
}

export function arithmetic(ledger: LedgerExtraction, coverage?: Coverage): { mismatches: Mismatch[]; evaluated: Set<string>; passed: Map<string, Set<number>> } {
  const out: Mismatch[] = [];
  const evaluated = new Set<string>();
  /** For every check that held, the runs of the printed figure it was checked against. */
  const passed = new Map<string, Set<number>>();
  const pass = (kind: string, ok: boolean, runs: number[]) => {
    if (!ok) return;
    const set = passed.get(kind) ?? new Set<number>();
    runs.forEach((i) => set.add(i));
    passed.set(kind, set);
  };
  const { totals } = ledger;
  const items = ledger.rows.filter((r) => !isSummary(r, ledger.docType));
  // a sum over a transcription that skipped a line of figures says nothing about the document
  const sumsTrusted = !coverage?.incomplete;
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
      // a totals or carried-forward row is not a transaction; it neither breaks nor continues the running balance
      if (isSummary(r, ledger.docType) && !/brought|opening/i.test(r.description)) continue;
      if (prev && coverage?.gapBetween(prev, r)) prev = undefined;
      if (prev?.balance !== undefined && r.balance !== undefined && (r.credit !== undefined || r.debit !== undefined)) {
        const expected = prev.balance + (r.credit ?? 0) - (r.debit ?? 0);
        evaluated.add('running-balance');
        pass('running-balance', close(expected, r.balance), r.sourceRunIdx);
        if (!close(expected, r.balance)) {
          out.push({
            kind: 'running-balance',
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
      evaluated.add('summary');
      pass('summary', close(expected, closing.value), closing.sourceRunIdx);
      if (!close(expected, closing.value)) {
        out.push({
          kind: 'summary',
          title: 'Summary does not reconcile',
          detail: `Opening ${fmt(opening.value)} + credits ${fmt(creditsTotal.value)} − debits ${fmt(debitsTotal.value)} = ${fmt(expected)}, but the closing balance reads ${fmt(closing.value)}.`,
          expected,
          stated: closing.value,
          sourceRunIdx: closing.sourceRunIdx,
        });
      }
    }
    const lastBal = [...rows].reverse().find((r) => r.balance !== undefined)?.balance;
    if (closing && lastBal !== undefined) {
      evaluated.add('closing');
      pass('closing', close(closing.value, lastBal), closing.sourceRunIdx);
    }
    if (closing && lastBal !== undefined && !close(closing.value, lastBal)) {
      out.push({ kind: 'closing', title: 'Closing balance disagrees with the last row', detail: `The closing balance reads ${fmt(closing.value)}; the final row's balance is ${fmt(lastBal)}.`, expected: lastBal, stated: closing.value, sourceRunIdx: closing.sourceRunIdx });
    }
    for (const [re, pick, what] of [
      [/total\s*credit|total\s*deposit/i, (r: LedgerRow) => r.credit, 'credits'],
      [/total\s*debit|total\s*withdraw/i, (r: LedgerRow) => r.debit, 'debits'],
    ] as const) {
      const t = findTotal(totals, re);
      const s = sumOf(pick);
      if (!sumsTrusted) continue;
      if (t && s.n >= 2) {
        evaluated.add(`total-${what}`);
        pass(`total-${what}`, close(t.value, s.value), t.sourceRunIdx);
      }
      if (t && s.n >= 2 && !close(t.value, s.value)) out.push({ kind: `total-${what}`, title: `Total ${what} do not add up`, detail: `The rows sum to ${fmt(s.value)}, but the total reads ${fmt(t.value)}.`, expected: s.value, stated: t.value, sourceRunIdx: t.sourceRunIdx });
    }
    return { mismatches: out, evaluated, passed };
  }
  if (ledger.docType === 'salary-slip') {
    const gross = findTotal(totals, /gross|total\s*earning/i);
    const ded = findTotal(totals, /total\s*deduction/i);
    const net = findTotal(totals, /net/i);
    const earnings = sumOf((r) => r.credit);
    const deductions = sumOf((r) => r.debit);
    if (sumsTrusted && gross && earnings.n >= 2) {
      evaluated.add('gross');
      pass('gross', close(gross.value, earnings.value), gross.sourceRunIdx);
    }
    if (sumsTrusted && ded && deductions.n >= 2) {
      evaluated.add('deductions');
      pass('deductions', close(ded.value, deductions.value), ded.sourceRunIdx);
    }
    if (gross && ded && net) {
      evaluated.add('net');
      pass('net', close(gross.value - ded.value, net.value), net.sourceRunIdx);
    }
    if (sumsTrusted && gross && earnings.n >= 2 && !close(gross.value, earnings.value)) out.push({ kind: 'gross', title: 'Gross pay does not equal the earnings listed', detail: `Earnings sum to ${fmt(earnings.value)}; gross reads ${fmt(gross.value)}.`, expected: earnings.value, stated: gross.value, sourceRunIdx: gross.sourceRunIdx });
    if (sumsTrusted && ded && deductions.n >= 2 && !close(ded.value, deductions.value)) out.push({ kind: 'deductions', title: 'Total deductions do not equal the items listed', detail: `Deductions sum to ${fmt(deductions.value)}; the total reads ${fmt(ded.value)}.`, expected: deductions.value, stated: ded.value, sourceRunIdx: ded.sourceRunIdx });
    if (gross && ded && net && !close(gross.value - ded.value, net.value)) out.push({ kind: 'net', title: 'Net pay is not gross minus deductions', detail: `${fmt(gross.value)} − ${fmt(ded.value)} = ${fmt(gross.value - ded.value)}, but net pay reads ${fmt(net.value)}.`, expected: gross.value - ded.value, stated: net.value, sourceRunIdx: net.sourceRunIdx });
    return { mismatches: out, evaluated, passed };
  }
  if (ledger.docType === 'marksheet') {
    // "Total" on a marksheet can be the marks obtained, the maximum marks, a CGPA or a percentage;
    // only the first is a sum of the subject marks, and a sheet may print it in more than one place.
    const NOT_OBTAINED = /cgpa|sgpa|\bgpa\b|grade|percent|%|max|out\s*of|credit/i;
    const candidates = [
      ...totals.filter((t) => /total/i.test(t.label) && !NOT_OBTAINED.test(t.label)),
      ...ledger.rows.filter((r) => /total/i.test(r.description) && !NOT_OBTAINED.test(r.description) && r.credit !== undefined).map((r) => ({ label: r.description, value: r.credit!, sourceRunIdx: r.sourceRunIdx })),
    ];
    const markSum = sumOf((r) => r.credit);
    const marks = markSum.value;
    // A label that says the marks were obtained must agree; a bare "Total Marks" may be the maximum,
    // so among those only one needs to agree. Any explicit total that disagrees is reported.
    const explicit = candidates.filter((c) => /obtained|secured|scored|grand\s*total|marks\s*total/i.test(c.label));
    const total = explicit.find((c) => !close(c.value, marks)) ?? explicit[0] ?? candidates.find((c) => close(c.value, marks)) ?? candidates[0];
    if (sumsTrusted && total && markSum.n >= 2) {
      evaluated.add('marks-total');
      pass('marks-total', close(total.value, marks), total.sourceRunIdx);
    }
    if (sumsTrusted && total && markSum.n >= 2 && !close(total.value, marks)) out.push({ kind: 'marks-total', title: 'Total marks do not equal the subject marks', detail: `Subject marks sum to ${fmt(marks)}; the total reads ${fmt(total.value)}.`, expected: marks, stated: total.value, sourceRunIdx: total.sourceRunIdx });
    const pct = findTotal(totals, /percent|%/i);
    const max = findTotal(totals, /max|out\s*of/i);
    const obtained = candidates.find((c) => close(c.value, marks)) ?? total;
    if (pct && obtained && max && max.value > 0) {
      evaluated.add('percentage');
      pass('percentage', Math.abs((obtained.value / max.value) * 100 - pct.value) <= 0.06, pct.sourceRunIdx);
    }
    if (pct && obtained && max && max.value > 0 && Math.abs((obtained.value / max.value) * 100 - pct.value) > 0.06) {
      out.push({ kind: 'percentage', title: 'Percentage does not follow from the total', detail: `${fmt(obtained.value)} of ${fmt(max.value)} is ${((obtained.value / max.value) * 100).toFixed(2)}%, but the sheet states ${pct.value}%.`, expected: (obtained.value / max.value) * 100, stated: pct.value, sourceRunIdx: pct.sourceRunIdx });
    }
    return { mismatches: out, evaluated, passed };
  }
  if (ledger.docType === 'invoice') {
    const subtotal = findTotal(totals, /sub\s*-?\s*total|taxable/i);
    const lineSum = sumOf((r) => r.credit);
    if (sumsTrusted && subtotal && lineSum.n >= 2) {
      evaluated.add('subtotal');
      pass('subtotal', close(subtotal.value, lineSum.value), subtotal.sourceRunIdx);
    }
    if (sumsTrusted && subtotal && lineSum.n >= 2 && !close(subtotal.value, lineSum.value)) out.push({ kind: 'subtotal', title: 'Subtotal does not equal the line items', detail: `Line items sum to ${fmt(lineSum.value)}; the subtotal reads ${fmt(subtotal.value)}.`, expected: lineSum.value, stated: subtotal.value, sourceRunIdx: subtotal.sourceRunIdx });
    const taxes = totals.filter((t) => /gst|tax|vat|cess/i.test(t.label) && !/total|taxable/i.test(t.label));
    const adjustments = totals.filter((t) => /round|freight|shipping|charge|packing/i.test(t.label));
    const discounts = totals.filter((t) => /discount|rebate/i.test(t.label));
    const grand = totals.find((t) => /grand\s*total|total\s*(amount|payable|due)|invoice\s*total|^total(\s*\(.*\))?$/i.test(t.label.trim()));
    if (subtotal && grand && taxes.length) {
      const expected =
        subtotal.value + taxes.reduce((s, t) => s + t.value, 0) + adjustments.reduce((s, t) => s + t.value, 0) - discounts.reduce((s, t) => s + Math.abs(t.value), 0);
      evaluated.add('invoice-total');
      pass('invoice-total', close(expected, grand.value), grand.sourceRunIdx);
      if (!close(expected, grand.value)) out.push({ kind: 'invoice-total', title: 'Invoice total is not subtotal plus tax', detail: `${fmt(subtotal.value)} with tax, adjustments and discounts comes to ${fmt(expected)}, but the total reads ${fmt(grand.value)}.`, expected, stated: grand.value, sourceRunIdx: grand.sourceRunIdx });
    }
  }
  return { mismatches: out, evaluated, passed };
}

/**
 * Where a reading cites figures, line by line. A line between the first and last line the reading
 * cites that holds a figure the reading never cited was skipped; a transcription that skips rows
 * produces false breaks, so sums over it are not run and running balances do not cross the gap.
 */
export function coverageOf(ledger: LedgerExtraction, layout: Layout): Coverage {
  const lineOf = new Map<number, number>();
  layout.lines.forEach((ln, li) => ln.tokens.forEach((t) => lineOf.set(t.i, li)));
  const cited = new Set<number>([...ledger.rows.flatMap((r) => r.sourceRunIdx), ...ledger.totals.flatMap((t) => t.sourceRunIdx)]);
  const citedLines = new Set([...cited].map((i) => lineOf.get(i)).filter((l): l is number => l !== undefined));
  const firstLine = (idx: number[]) => Math.min(...idx.map((i) => lineOf.get(i) ?? Infinity));
  const rowLines = ledger.rows.map((r) => firstLine(r.sourceRunIdx)).filter(Number.isFinite);
  // the columns the reading takes its figures from: left and right edges of every cited figure
  const edges = (i: number) => {
    const r = layout.runs[i];
    return r ? { left: r.x, right: r.x + r.w } : null;
  };
  const columns = [...cited].filter((i) => isNumericToken(layout.runs[i]?.str ?? '')).map(edges).filter((e): e is { left: number; right: number } => !!e);
  const inColumn = (i: number) => {
    const e = edges(i);
    return !!e && columns.some((c) => Math.abs(c.left - e.left) < 6 || Math.abs(c.right - e.right) < 6);
  };
  const skipped: number[] = [];
  if (rowLines.length >= 2) {
    const lo = Math.min(...rowLines);
    const hi = Math.max(...rowLines);
    for (let li = lo + 1; li < hi; li++) {
      if (citedLines.has(li)) continue;
      if (layout.lines[li]?.tokens.some((t) => isNumericToken(t.str) && parseAmount(t.str) !== null && inColumn(t.i))) skipped.push(li);
    }
  }
  return {
    incomplete: skipped.length > 0,
    gapBetween(a, b) {
      const la = firstLine(a.sourceRunIdx);
      const lb = firstLine(b.sourceRunIdx);
      if (!Number.isFinite(la) || !Number.isFinite(lb)) return false;
      return skipped.some((li) => li > Math.min(la, lb) && li < Math.max(la, lb));
    },
  };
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
    // Both readings are checked. A break the table headers expose always counts, so a model that
    // was talked out of seeing an inconsistency cannot hide it. A break only the model reports
    // counts unless the layout reading ran the same check and found the figures consistent: a
    // misread figure rarely adds up by chance, so a consistent grounded reading outweighs it.
    const layoutCheck = s.heuristic ? arithmetic(s.heuristic) : null;
    // overruled only when the layout reading checked the very figure the model says is wrong and found it consistent
    const confirmedConsistent = (m: Mismatch) => m.sourceRunIdx.some((i) => layoutCheck?.passed.get(m.kind)?.has(i));
    const checked = readings.map(({ ledger, source }) => {
      const coverage = source === 'model' ? coverageOf(ledger, s.layout) : undefined;
      const run = source === 'layout' ? layoutCheck! : arithmetic(ledger, coverage);
      const all = run.mismatches;
      return { ledger, source, incomplete: !!coverage?.incomplete, evaluated: run.evaluated.size, mismatches: source === 'model' ? all.filter((m) => !confirmedConsistent(m)) : all, overruled: source === 'model' ? all.filter(confirmedConsistent).length : 0 };
    });
    // Silence means the figures were checked and add up. A ledger with nothing checkable, or a model
    // reading that skipped rows while the layout reading checked nothing, is no evidence either way.
    const anyFinding = checked.some((c) => c.mismatches.length > 0);
    if (!anyFinding && checked.every((c) => c.evaluated === 0)) return result('D10_ledger_arithmetic', [], 'nothing-checkable');
    if (!anyFinding && checked.some((c) => c.incomplete) && (layoutCheck?.evaluated.size ?? 0) === 0) return result('D10_ledger_arithmetic', [], 'incomplete-reading');
    const overruled = checked.reduce((n, c) => n + c.overruled, 0);
    const seen = new Set<string>();
    const findings: DraftFinding[] = [];
    for (const { ledger, source, mismatches } of checked) {
      for (const m of mismatches) {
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
            check: m.kind,
            docType: ledger.docType,
            ungroundedModelValues: s.ungrounded,
            modelBreaksOverruledByLayout: overruled,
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
