/**
 * Builds the supervised fine-tuning set for the lab ledger reader from the gold corpus.
 *
 *   python -m corpus.gold --n 1450 --seed 11             # PDFs + gold ledgers in model/data/gold
 *   npx tsx model/build-dataset.ts                        # model/data/{train,heldout}.jsonl
 *
 * Each prompt is exactly what Erstwhile sends when it asks a model for a ledger: the
 * extraction instructions and the masked, indexed text layer from `formatLines`. Each
 * completion is the gold ledger in `LEDGER_SCHEMA`, its `sourceRunIdx` pointing at the
 * tokens that print every figure. A document is kept only when every gold figure is found
 * in its text layer and the completion passes `groundLedger` without losing a value.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { groundLedger, isNumericToken, layoutOf, parseAmount, type Layout, type LayoutLine } from '../packages/engine/src/index';
import { EXTRACT_SYSTEM, MAX_LINES, Masker, formatLines, toLedger } from '../packages/ai/src/index';

const DATA = new URL('./data/', import.meta.url);
const GOLD = new URL('./gold/', DATA);
const HELDOUT_PERCENT = 15;
const SAMPLE_ROWS = 20;

interface Source { field: string; page: number; box: [number, number, number, number]; baseline: number; text: string }
interface GoldRow {
  page: number;
  date: string | null;
  description: string;
  debit: number | null;
  credit: number | null;
  balance: number | null;
  sources: Partial<Record<'debit' | 'credit' | 'balance', Source>>;
  exclude: string[];
}
interface Gold {
  id: string;
  file: string;
  docType: string;
  producer: string;
  variant: string;
  altered: boolean;
  totalsConsistent: boolean;
  period: { from: string; to: string } | null;
  rows: GoldRow[];
  totals: { label: string; value: number; source: Source }[];
}

export interface Completion {
  docType: string;
  periodFrom: string | null;
  periodTo: string | null;
  rows: { page: number; date: string | null; description: string; debit: number | null; credit: number | null; balance: number | null; sourceRunIdx: number[] }[];
  totals: { label: string; value: number; sourceRunIdx: number[] }[];
}

export const userMessage = (text: string) => `Document text layer:\n${text}`;
/** The single-turn form the model is trained on: instructions, then the text layer. */
export const trainingPrompt = (text: string) => `${EXTRACT_SYSTEM}\n\n${userMessage(text)}`;

class Rejected extends Error {}

/** Masked words per run index, from the same masking pass `formatLines` makes. */
function maskedRuns(lines: LayoutLine[]): { masked: Map<number, string>; masker: Masker } {
  const masker = new Masker();
  const masked = new Map<number, string>();
  for (const l of lines.slice(0, MAX_LINES)) {
    const words = masker.line(l.tokens.map((t) => t.str));
    l.tokens.forEach((t, k) => {
      if (words[k]) masked.set(t.i, words[k]!);
    });
  }
  return { masked, masker };
}

/** Run indexes that print `value` inside the field's box. */
function locate(layout: Layout, source: Source, value: number): number[] {
  const [x0, , x1] = source.box;
  const hits: number[] = [];
  layout.runs.forEach((r, i) => {
    if (r.page !== source.page) return;
    if (Math.abs(r.baseline - source.baseline) > Math.max(1.5, 0.45 * r.size)) return;
    if (r.x + r.w < x0 - 2 || r.x > x1 + 2) return;
    const v = parseAmount(r.str);
    if (v !== null && Math.abs(Math.abs(v) - Math.abs(value)) < 0.011) hits.push(i);
  });
  if (!hits.length) throw new Rejected(`${source.field}=${source.text} not found in the text layer`);
  return hits.slice(0, 1);
}

const squash = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const ELLIPSIS = /(…|\.\.\.)$/;

/** The masked words on the row's line that spell its description (allowing a truncated cell). */
function describe(row: GoldRow, line: LayoutLine | undefined, used: Set<number>, masked: Map<number, string>, masker: Masker): string {
  const want = squash(row.description);
  let best: { from: number; to: number; chars: number } = { from: 0, to: 0, chars: 0 };
  const tokens = line?.tokens ?? [];
  for (let from = 0; from < tokens.length; from++) {
    let got = '';
    let to = from;
    while (to < tokens.length && !used.has(tokens[to]!.i)) {
      const s = squash(tokens[to]!.str);
      if (want.startsWith(got + s)) {
        got += s;
        to++;
        continue;
      }
      const cut = s.replace(ELLIPSIS, '');
      if (cut !== s && cut && want.startsWith(got + cut)) {
        got += cut;
        to++;
      }
      break;
    }
    if (got.length > best.chars) best = { from, to, chars: got.length };
  }
  if (best.chars >= Math.min(want.length, 4) && best.chars >= 0.5 * want.length) {
    return tokens.slice(best.from, best.to).map((t) => masked.get(t.i)).filter(Boolean).join(' ');
  }
  return masker.text(row.description);
}

export function completionFor(gold: Gold, layout: Layout): { completion: Completion; text: string } {
  if (layout.lines.length > MAX_LINES) throw new Rejected('text layer longer than the prompt keeps');
  const { text } = formatLines(layout.lines);
  const { masked, masker } = maskedRuns(layout.lines);
  const lineOf = new Map<number, LayoutLine>();
  for (const l of layout.lines) for (const t of l.tokens) lineOf.set(t.i, l);
  // A figure can be cited only if the prompt prints it with its index.
  const indexed = (i: number) => isNumericToken(layout.runs[i]!.str) && masked.get(i) === layout.runs[i]!.str;
  const shown = (idx: number[]) => {
    for (const i of idx) if (!indexed(i)) throw new Rejected(`value token ${i} is not indexed in the prompt`);
    return idx;
  };

  const rowIdx = gold.rows.map((row) =>
    shown((['debit', 'credit', 'balance'] as const).flatMap((k) => (row[k] !== null && row.sources[k] ? locate(layout, row.sources[k]!, row[k]!) : []))).sort((a, b) => a - b),
  );
  const used = new Set(rowIdx.flat());
  const rows = gold.rows.map((row, n) => {
    const idx = rowIdx[n]!;
    const line = lineOf.get(idx[0]!);
    return {
      page: layout.runs[idx[0]!]!.page,
      date: row.date,
      description: describe(row, line, used, masked, masker),
      debit: row.debit,
      credit: row.credit,
      balance: row.balance,
      sourceRunIdx: idx,
    };
  });
  const totals = gold.totals
    .map((t) => ({ label: t.label, value: t.value, sourceRunIdx: locate(layout, t.source, t.value) }))
    .filter((t) => t.sourceRunIdx.every(indexed));
  const completion: Completion = {
    docType: gold.docType,
    periodFrom: gold.period?.from ?? null,
    periodTo: gold.period?.to ?? null,
    rows,
    totals,
  };
  const { ungrounded } = groundLedger(toLedger(completion as Parameters<typeof toLedger>[0]), layout);
  if (ungrounded) throw new Rejected(`${ungrounded} figures fail grounding`);
  return { completion, text };
}

const heldOut = (id: string) => createHash('sha256').update(`erstwhile-lab:${id}`).digest().readUInt32BE(0) % 100 < HELDOUT_PERCENT;

async function main() {
  const index = (await readFile(new URL('index.jsonl', GOLD), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { id: string });
  const limit = Number(process.argv[2] ?? Infinity);
  const out = { train: [] as string[], heldout: [] as string[] };
  const rejected = new Map<string, number>();
  let longest = 0;
  for (const [n, item] of index.slice(0, limit).entries()) {
    const gold = JSON.parse(await readFile(new URL(`${item.id}.json`, GOLD), 'utf8')) as Gold;
    const bytes = new Uint8Array(await readFile(new URL(gold.file, GOLD)));
    try {
      const { completion, text } = completionFor(gold, await layoutOf(bytes));
      const answer = JSON.stringify(completion);
      longest = Math.max(longest, answer.length + text.length);
      const record = {
        id: gold.id,
        docType: gold.docType,
        producer: gold.producer,
        variant: gold.variant,
        altered: gold.altered,
        totalsConsistent: gold.totalsConsistent,
        prompt: trainingPrompt(text),
        completion: answer,
        system: EXTRACT_SYSTEM,
        user: userMessage(text),
      };
      out[heldOut(gold.id) ? 'heldout' : 'train'].push(JSON.stringify(record));
    } catch (err) {
      if (!(err instanceof Rejected)) throw err;
      const reason = err.message.replace(/[\d,.]+/g, '#');
      rejected.set(reason, (rejected.get(reason) ?? 0) + 1);
      process.stderr.write(`${gold.id} (${gold.variant}): ${err.message}\n`);
    }
    if ((n + 1) % 100 === 0) process.stderr.write(`${n + 1}/${index.length}\n`);
  }
  await mkdir(DATA, { recursive: true });
  await writeFile(new URL('train.jsonl', DATA), out.train.join('\n') + '\n');
  await writeFile(new URL('heldout.jsonl', DATA), out.heldout.join('\n') + '\n');
  const sample = out.train.filter((_, k) => k % Math.max(1, Math.floor(out.train.length / SAMPLE_ROWS)) === 0).slice(0, SAMPLE_ROWS);
  await writeFile(new URL('sample.jsonl', DATA), sample.join('\n') + '\n');
  process.stdout.write(`train ${out.train.length}, held out ${out.heldout.length}, rejected ${[...rejected.values()].reduce((a, b) => a + b, 0)}; longest row ${longest} chars\n`);
  for (const [reason, count] of rejected) process.stdout.write(`  ${count} × ${reason}\n`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('model/build-dataset.ts')) await main();
