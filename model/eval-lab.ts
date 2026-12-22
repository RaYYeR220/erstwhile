/**
 * Scores ledger transcription on the held-out gold documents: the base and fine-tuned lab
 * models, served on this machine through an OpenAI-compatible endpoint, against the hosted model.
 *
 *   npx tsx model/eval-lab.ts run hosted                                  # gemma-4-26b-a4b-it on Adaption
 *   npx tsx model/eval-lab.ts run base --per-type 8                        # untuned Qwen3.5-2B, GGUF Q4_K_M
 *   npx tsx model/eval-lab.ts run tuned --url http://127.0.0.1:8080/v1    # fine-tuned run 1 (tuned2: run 2), GGUF Q4_K_M
 *   npx tsx model/eval-lab.ts report                                      # eval/results/lab-model.json
 *
 * Every document takes the production path: layoutOf, formatLines, extractFromText (the
 * extraction instructions, LEDGER_SCHEMA as a constrained JSON response, 12,000 output
 * tokens), with no fallback model. Outputs are cached per model in model/.cache/eval/, so a
 * run can be stopped and resumed.
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { checkArithmetic, groundLedger, layoutOf, type Layout, type LedgerExtraction } from '../packages/engine/src/index';
import { ADAPTION_EXTRACT_MODEL, adaptionProvider, extractFromText, formatLines, openAiCompatible, toLedger, type Provider } from '../packages/ai/src/index';
import type { Completion } from './build-dataset';

const DATA = new URL('./data/', import.meta.url);
const GOLD = new URL('./gold/', DATA);
const CACHE = new URL('./.cache/eval/', import.meta.url);
const REPORT = new URL('../eval/results/lab-model.json', import.meta.url);
/** The lab provider's own request timeout in the CLI; longer calls are scored but counted. */
const LAB_TIMEOUT_MS = 60_000;

const MODELS: Record<string, { label: string; local: boolean; serving: string }> = {
  base: { label: 'Qwen3.5-2B (base, no fine-tuning)', local: true, serving: 'llama.cpp llama-server, GGUF Q4_K_M' },
  tuned: { label: 'Qwen3.5-2B + AutoScientist SFT, run 1 (recommended recipe: LoRA r16, 1 epoch, lr 5e-5)', local: true, serving: 'llama.cpp llama-server, GGUF Q4_K_M' },
  tuned2: { label: 'erstwhile-ledger-2b: Qwen3.5-2B + AutoScientist SFT, run 2 (LoRA r16, 2 epochs, lr 1e-4), published', local: true, serving: 'llama.cpp llama-server, GGUF Q4_K_M' },
  hosted: { label: `${ADAPTION_EXTRACT_MODEL} (hosted, Adaption API)`, local: false, serving: 'Adaption OpenAI-compatible API' },
};

interface Held { id: string; docType: string; variant: string; altered: boolean; totalsConsistent: boolean; completion: string }
interface Output { id: string; ok: boolean; error?: string; content?: string; ledger?: LedgerExtraction; latencyMs?: number }

const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function heldOut(): Promise<Held[]> {
  return (await readFile(new URL('heldout.jsonl', DATA), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as Held);
}

async function adaptionKey(): Promise<string> {
  if (process.env.ADAPTION_API_KEY) return process.env.ADAPTION_API_KEY;
  throw new Error('Set ADAPTION_API_KEY');
}

/** Keeps the raw reply of the last call so malformed JSON can be inspected later. */
function recording(inner: Provider): Provider & { last?: string } {
  const wrapped: Provider & { last?: string } = {
    id: inner.id,
    model: inner.model,
    async complete(req) {
      wrapped.last = undefined;
      const res = await inner.complete(req);
      wrapped.last = res.content;
      return res;
    },
  };
  return wrapped;
}

const layouts = new Map<string, Layout>();
async function layoutFor(id: string): Promise<Layout> {
  let layout = layouts.get(id);
  if (!layout) {
    layout = await layoutOf(new Uint8Array(await readFile(new URL(`${id}.pdf`, GOLD))));
    layouts.set(id, layout);
  }
  return layout;
}

async function run(name: string) {
  const spec = MODELS[name];
  if (!spec) throw new Error(`unknown model ${name}`);
  const url = flag('url') ?? 'http://127.0.0.1:8080/v1';
  const inner = spec.local
    ? openAiCompatible({ id: 'lab', baseUrl: url, model: flag('served-name') ?? 'erstwhile-lab', timeoutMs: 600_000, attempts: 1 })
    : adaptionProvider(await adaptionKey(), ADAPTION_EXTRACT_MODEL, undefined, 180_000, 7);
  const provider = recording(inner);
  const dir = new URL(`${name}/`, CACHE);
  await mkdir(dir, { recursive: true });
  const done = new Set((await readdir(dir)).map((f) => f.replace(/\.json$/, '')));
  const perType = Number(flag('per-type') ?? Infinity);
  const seen = new Map<string, number>();
  const docs = (await heldOut())
    .filter((d) => {
      seen.set(d.docType, (seen.get(d.docType) ?? 0) + 1);
      return seen.get(d.docType)! <= perType;
    })
    .slice(0, Number(flag('limit') ?? Infinity))
    .filter((d) => !done.has(d.id));
  const started = Date.now();
  let n = 0;
  const workers = Number(flag('concurrency') ?? (spec.local ? 1 : 2));
  const queue = [...docs];
  await Promise.all(Array.from({ length: workers }, async () => {
    const own = workers === 1 ? provider : recording(inner);
    for (let doc = queue.shift(); doc; doc = queue.shift()) {
      const layout = await layoutFor(doc.id);
      const { text } = formatLines(layout.lines);
      const t0 = Date.now();
      let out: Output;
      try {
        const { ledger, audit } = await extractFromText(text, own);
        out = { id: doc.id, ok: true, ledger, latencyMs: audit.latencyMs, content: own.last };
      } catch (err) {
        out = { id: doc.id, ok: false, error: `${(err as Error).name}: ${(err as Error).message}`, content: own.last, latencyMs: Date.now() - t0 };
      }
      await writeFile(new URL(`${doc.id}.json`, dir), JSON.stringify(out));
      n++;
      process.stderr.write(`${name} ${n}/${docs.length} ${doc.id} ${out.ok ? 'ok' : out.error} ${out.latencyMs} ms (${((Date.now() - started) / 1000).toFixed(0)} s)\n`);
    }
  }));
}

type Kind = 'debit' | 'credit' | 'balance' | 'total';
const KINDS: Kind[] = ['debit', 'credit', 'balance', 'total'];

/** A debit or credit cell printing 0.00 means no movement, so a zero there counts as empty. */
function fields(ledger: LedgerExtraction): Record<Kind, number[]> {
  const out: Record<Kind, number[]> = { debit: [], credit: [], balance: [], total: [] };
  for (const r of ledger.rows) {
    for (const k of ['debit', 'credit', 'balance'] as const) if (r[k] !== undefined && (k === 'balance' || r[k] !== 0)) out[k].push(r[k]!);
  }
  for (const t of ledger.totals) out.total.push(t.value);
  return out;
}

/** True positives between two multisets of figures, equal within ±0.01. */
function matched(gold: number[], pred: number[]): number {
  const left = [...pred].sort((a, b) => a - b);
  let tp = 0;
  for (const g of [...gold].sort((a, b) => a - b)) {
    const k = left.findIndex((p) => Math.abs(p - g) <= 0.0100001);
    if (k >= 0) {
      left.splice(k, 1);
      tp++;
    }
  }
  return tp;
}

interface Tally { tp: number; fp: number; fn: number }
const tally = (): Tally => ({ tp: 0, fp: 0, fn: 0 });
function add(t: Tally, gold: LedgerExtraction, pred: LedgerExtraction | null, kinds = KINDS) {
  const g = fields(gold);
  const p = pred ? fields(pred) : { debit: [], credit: [], balance: [], total: [] };
  for (const k of kinds) {
    const tp = matched(g[k], p[k]);
    t.tp += tp;
    t.fn += g[k].length - tp;
    t.fp += p[k].length - tp;
  }
}
const f1 = (t: Tally) => {
  const precision = t.tp / Math.max(1, t.tp + t.fp);
  const recall = t.tp / Math.max(1, t.tp + t.fn);
  return { precision: round(precision), recall: round(recall), f1: round(precision + recall ? (2 * precision * recall) / (precision + recall) : 0) };
};
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};

/**
 * The gold ledger plus printed totals the prompt cannot index (a percentage printed as 53.60%):
 * a model that transcribes them is right, even though grounding later drops them.
 */
async function printedGold(id: string, gold: LedgerExtraction): Promise<LedgerExtraction> {
  const full = JSON.parse(await readFile(new URL(`${id}.json`, GOLD), 'utf8')) as { totals: { label: string; value: number }[] };
  const have = new Set(gold.totals.map((t) => t.label));
  const extra = full.totals.filter((t) => !have.has(t.label)).map((t) => ({ label: t.label, value: t.value, sourceRunIdx: [] }));
  return { ...gold, totals: [...gold.totals, ...extra] };
}

async function score(name: string, docs: Held[]) {
  const dir = new URL(`${name}/`, CACHE);
  const outputs = new Map<string, Output>();
  for (const d of docs) {
    try {
      outputs.set(d.id, JSON.parse(await readFile(new URL(`${d.id}.json`, dir), 'utf8')) as Output);
    } catch {
      /* not run for this model */
    }
  }
  const scored = docs.filter((d) => outputs.has(d.id));
  if (!scored.length) return null;
  const all = tally();
  const grounded = tally();
  const byType = new Map<string, Tally>();
  let valid = 0, rowsExact = 0, verdictAgree = 0, withinLabTimeout = 0;
  const latencies: number[] = [];
  for (const d of scored) {
    const out = outputs.get(d.id)!;
    const layout = await layoutFor(d.id);
    const gold = toLedger(JSON.parse(d.completion) as Completion as Parameters<typeof toLedger>[0]);
    const printed = await printedGold(d.id, gold);
    const pred = out.ok && out.ledger ? out.ledger : null;
    const kept = pred ? groundLedger(pred, layout).ledger : null;
    if (pred) valid++;
    if (pred && pred.rows.length === gold.rows.length) rowsExact++;
    add(all, printed, pred);
    add(grounded, gold, kept);
    const t = byType.get(d.docType) ?? tally();
    add(t, printed, pred);
    byType.set(d.docType, t);
    const goldFires = checkArithmetic(gold).length > 0;
    if (kept && checkArithmetic(kept).length > 0 === goldFires) verdictAgree++;
    if (out.latencyMs !== undefined) latencies.push(out.latencyMs);
    if (out.ok && (out.latencyMs ?? Infinity) <= LAB_TIMEOUT_MS) withinLabTimeout++;
  }
  const n = scored.length;
  return {
    model: MODELS[name]!.label,
    serving: MODELS[name]!.serving,
    documents: n,
    jsonValid: round(valid / n),
    rowCountAccuracy: round(rowsExact / n),
    fieldF1: f1(all),
    groundedFieldF1: f1(grounded),
    arithmeticVerdictAgreement: round(verdictAgree / n),
    meanLatencyMs: Math.round(mean(latencies)),
    medianLatencyMs: Math.round(median(latencies)),
    withinLabTimeout: round(withinLabTimeout / n),
    fieldF1ByDocType: Object.fromEntries([...byType].sort().map(([k, t]) => [k, f1(t).f1])),
  };
}

async function report() {
  const docs = await heldOut();
  const byType: Record<string, number> = {};
  for (const d of docs) byType[d.docType] = (byType[d.docType] ?? 0) + 1;
  const models: Record<string, unknown> = {};
  const ran: string[] = [];
  for (const name of Object.keys(MODELS)) {
    const s = await score(name, docs);
    if (s) {
      models[name] = s;
      ran.push(name);
    }
  }
  // The documents every model answered, so all of them are compared on the same set.
  const answered = await Promise.all(ran.map(async (name) => new Set((await readdir(new URL(`${name}/`, CACHE))).map((f) => f.replace(/\.json$/, '')))));
  const common = docs.filter((d) => answered.every((set) => set.has(d.id)));
  const commonModels: Record<string, unknown> = {};
  for (const name of ran) commonModels[name] = await score(name, common);
  const result = {
    generatedAt: new Date().toISOString(),
    task: 'Ledger transcription from the masked, indexed text layer (production prompt and schema)',
    heldOut: {
      documents: docs.length,
      byDocType: byType,
      altered: docs.filter((d) => d.altered).length,
      inconsistentTotals: docs.filter((d) => !d.totalsConsistent).length,
      source: 'corpus.gold --seed 11 (disjoint from the evaluation corpus); split by document',
    },
    metrics: {
      jsonValid: 'share of documents whose reply parses as the ledger schema',
      rowCountAccuracy: 'share of documents with exactly the gold number of rows',
      fieldF1: 'micro F1 over every printed debit, credit, balance and total figure, equal within ±0.01 (multiset per field kind; a 0.00 debit or credit cell counts as empty)',
      groundedFieldF1: 'the same after groundLedger keeps only figures printed in the cited tokens (what the engine uses), against the gold figures the prompt indexes',
      arithmeticVerdictAgreement: 'share of documents where the arithmetic check on the grounded ledger agrees with the check on the gold ledger',
      withinLabTimeout: `share answered validly within the CLI lab timeout (${LAB_TIMEOUT_MS / 1000} s)`,
    },
    models,
    commonSubset: {
      documents: common.length,
      byDocType: Object.fromEntries([...new Set(common.map((d) => d.docType))].map((t) => [t, common.filter((d) => d.docType === t).length])),
      note: 'documents every listed model answered; the untuned base model ran only on the first held-out documents of each type (byDocType), because it often runs to the 12,000-token limit (about 100 s a document)',
      models: commonModels,
    },
  };
  await mkdir(new URL('.', REPORT), { recursive: true });
  await writeFile(REPORT, JSON.stringify(result, null, 2) + '\n');
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

const [command, name] = process.argv.slice(2);
if (command === 'run' && name) await run(name);
else if (command === 'report') await report();
else process.stderr.write('usage: eval-lab.ts run <base|tuned|hosted> [--url URL] [--limit N] | report\n');
