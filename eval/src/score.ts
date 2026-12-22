import { readFile, writeFile } from 'node:fs/promises';
import { DETECTOR_GROUPS, DETECTOR_IDS, evaluate, type Calibration, type DetectorResult } from '@erstwhile/engine';
import { RESULTS_DIR, loadLabels, variantOf, type Label } from './corpus';

interface EngineRow {
  id: string;
  fired: Record<string, boolean>;
  skipped: Record<string, string>;
  recovered: { before: string; after: string }[];
  ledger?: string;
}

const mode = process.argv.includes('--model') ? 'model' : 'layout';
const readJsonl = async <T>(f: string): Promise<T[]> =>
  (await readFile(RESULTS_DIR + f, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

const labels = await loadLabels();
const manifest = JSON.parse(await readFile(new URL('../../corpus/out/manifest.json', import.meta.url), 'utf8'));
const engine = new Map((await readJsonl<EngineRow>(`engine-${mode}.jsonl`)).map((r) => [r.id, r]));
const results = (r: EngineRow): DetectorResult[] =>
  DETECTOR_IDS.map((d) => ({ detector: d, fired: !!r.fired[d], findings: [], ...(r.skipped[d] ? { skipped: r.skipped[d] } : {}) }));

// Calibrate on the calibration split only.
const calibration: Calibration = {
  version: `corpus-${mode}-1`,
  corpusSha256: manifest.labelsSha256 ?? manifest.labels_sha256 ?? 'unknown',
  split: 'calib',
  groups: DETECTOR_GROUPS.map((g) => {
    const c = { tp: 0, fn: 0, fp: 0, tn: 0 };
    for (const l of labels.filter((x) => x.split === 'calib')) {
      const r = engine.get(l.id);
      if (!r) continue;
      const informative = g.detectors.filter((d) => !r.skipped[d]);
      if (informative.length === 0) continue;
      const fired = informative.some((d) => r.fired[d]);
      if (l.label === 'altered') fired ? c.tp++ : c.fn++;
      else fired ? c.fp++ : c.tn++;
    }
    return { id: g.id, detectors: g.detectors, ...c };
  }),
  jointSilence: (() => {
    // the structural groups: everything except the ledger and date checks, which read the content itself
    const ids = DETECTOR_GROUPS.filter((g) => g.id !== 'semantics').map((g) => g.id);
    const c = { tp: 0, fn: 0, fp: 0, tn: 0 };
    for (const l of labels.filter((x) => x.split === 'calib')) {
      const r = engine.get(l.id);
      if (!r) continue;
      const outcomes = DETECTOR_GROUPS.filter((g) => ids.includes(g.id)).map((g) => {
        const informative = g.detectors.filter((d) => !r.skipped[d]);
        return informative.length === 0 ? null : informative.some((d) => r.fired[d]);
      });
      if (outcomes.some((o) => o === null)) continue;
      const allSilent = outcomes.every((o) => o === false);
      if (l.label === 'altered') allSilent ? c.tp++ : c.fn++;
      else allSilent ? c.fp++ : c.tn++;
    }
    return { groups: ids, ...c };
  })(),
};
await writeFile(RESULTS_DIR + `calibration-${mode}.json`, JSON.stringify(calibration, null, 2) + '\n');

// Score the held-out test split.
const norm = (s: string) => s.replace(/[\s,₹]/g, '');
const test = labels.filter((l) => l.split === 'test');
const meta = new Map((await readJsonl<{ id: string; flagged: boolean }>('baseline-meta.jsonl')).map((r) => [r.id, r.flagged]));
let vlm = new Map<string, boolean>();
try {
  vlm = new Map((await readJsonl<{ id: string; edited: boolean | null }>('baseline-vlm.jsonl')).filter((r) => r.edited !== null).map((r) => [r.id, r.edited!]));
} catch {
  /* VLM baseline not run yet */
}

interface Scored { l: Label; ours: boolean; lr: number; band: string; recovered: boolean; meta: boolean; vlm: boolean | undefined; arithmetic: boolean }
const scored: Scored[] = test.flatMap((l) => {
  const r = engine.get(l.id);
  if (!r) return [];
  const e = evaluate(results(r), calibration);
  const change = l.changes[0];
  const recovered = !!change && r.recovered.some((x) => norm(x.before) === norm(change.original) && norm(x.after) === norm(change.forged));
  return [{ l, ours: e.favours === 'altered' && e.lr > 10, lr: e.lr, band: e.favours === 'altered' ? e.band : e.favours === 'original' ? `original:${e.band}` : 'none', recovered, meta: meta.get(l.id) ?? false, vlm: vlm.get(l.id), arithmetic: !!r.fired.D10_ledger_arithmetic }];
});

const rate = (xs: Scored[], f: (s: Scored) => boolean | undefined) => {
  const known = xs.filter((s) => f(s) !== undefined);
  return { hit: known.filter((s) => f(s)).length, n: known.length };
};
const altered = scored.filter((s) => s.l.label === 'altered');
const original = scored.filter((s) => s.l.label === 'original');
const summarise = (f: (s: Scored) => boolean | undefined) => ({ tpr: rate(altered, f), fpr: rate(original, f) });
const byVariant: Record<string, unknown> = {};
for (const v of [...new Set(scored.map((s) => variantOf(s.l)))].sort()) {
  const xs = scored.filter((s) => variantOf(s.l) === v);
  byVariant[v] = { n: xs.length, ours: rate(xs, (s) => s.ours), meta: rate(xs, (s) => s.meta), vlm: rate(xs, (s) => s.vlm), recovered: rate(xs, (s) => s.recovered), medianLog10Lr: median(xs.map((s) => Math.log10(s.lr))) };
}
function median(v: number[]) { const s = [...v].sort((a, b) => a - b); return s.length ? Number(s[Math.floor(s.length / 2)]!.toFixed(2)) : null; }
const bands: Record<string, number> = {};
for (const s of altered) bands[s.band] = (bands[s.band] ?? 0) + 1;
const headline = {
  mode,
  calibration: calibration.version,
  decisionRule: 'flag as altered when the likelihood ratio favours alteration and exceeds 10 (ENFSI "moderate" or stronger)',
  test: { altered: altered.length, original: original.length },
  ours: summarise((s) => s.ours),
  metadataBaseline: summarise((s) => s.meta),
  vlmBaseline: summarise((s) => s.vlm),
  originalsRecovered: rate(altered, (s) => s.recovered),
  // what the ledger check sees on its own, before any weighing: breaks found in re-printed documents
  // (no edit history at all) and arithmetic findings raised on genuine documents
  arithmetic: { reprinted: rate(altered.filter((s) => variantOf(s.l) === 'T7'), (s) => s.arithmetic), genuine: rate(original, (s) => s.arithmetic) },
  alteredBands: bands,
  byVariant,
};
await writeFile(RESULTS_DIR + `headline-${mode}.json`, JSON.stringify(headline, null, 2) + '\n');
const pct = (r: { hit: number; n: number }) => (r.n ? `${r.hit}/${r.n} (${((100 * r.hit) / r.n).toFixed(1)}%)` : '–');
console.log(`mode ${mode}: test ${altered.length} altered / ${original.length} original`);
console.log(`ours     TPR ${pct(headline.ours.tpr)}  FPR ${pct(headline.ours.fpr)}`);
console.log(`metadata TPR ${pct(headline.metadataBaseline.tpr)}  FPR ${pct(headline.metadataBaseline.fpr)}`);
console.log(`vlm      TPR ${pct(headline.vlmBaseline.tpr)}  FPR ${pct(headline.vlmBaseline.fpr)}`);
console.log(`originals recovered ${pct(headline.originalsRecovered)}`);
console.log('bands', JSON.stringify(bands));
for (const [v, x] of Object.entries(byVariant)) {
  const b = x as { n: number; ours: never; meta: never; vlm: never; recovered: never; medianLog10Lr: number };
  console.log(`  ${v.padEnd(5)} n=${String(b.n).padStart(3)} ours ${pct(b.ours).padEnd(14)} meta ${pct(b.meta).padEnd(14)} vlm ${pct(b.vlm).padEnd(14)} rec ${pct(b.recovered).padEnd(14)} log10LR ${b.medianLog10Lr}`);
}
console.log(JSON.stringify(calibration.groups.map((g) => [g.id, g.tp, g.fn, g.fp, g.tn])));
