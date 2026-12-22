import { readFile, writeFile } from 'node:fs/promises';
import { analyze, DETECTOR_IDS, sha256Hex } from '@erstwhile/engine';
import { nodeRenderBackend } from '@erstwhile/engine/node';
import { cachedLedger } from './extract';
import { CORPUS_DIR, RESULTS_DIR, loadLabels } from './corpus';

/** Runs the engine (no model, no calibration) over every corpus document and records which detectors fired. */
const labels = await loadLabels();
const mode = process.argv.includes('--model') ? 'model' : 'layout';
const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
const rows: string[] = [];
const started = Date.now();
let done = 0;
for (const l of labels) {
  if (only && !l.id.includes(only)) continue;
  const bytes = new Uint8Array(await readFile(CORPUS_DIR + l.file));
  const t0 = Date.now();
  const sha = await sha256Hex(bytes);
  const ledger = mode === 'model' ? await cachedLedger(sha) : null;
  const r = await analyze(bytes, { renderBackend: nodeRenderBackend, ...(ledger ? { ledger } : {}) });
  const fired = Object.fromEntries(DETECTOR_IDS.map((d) => [d, r.detectors.find((x) => x.detector === d)?.fired ?? false]));
  const skipped = Object.fromEntries(r.detectors.filter((x) => x.skipped).map((x) => [x.detector, x.skipped]));
  const recovered = r.findings.flatMap((f) => (f.recovered ? [{ before: f.recovered.before, after: f.recovered.after, detector: f.detector }] : []));
  rows.push(JSON.stringify({ id: l.id, sha256: sha, ledger: ledger ? 'model' : 'layout', ms: Date.now() - t0, unsupported: r.unsupported ?? null, revisions: r.revisions.length, fired, skipped, recovered, titles: r.findings.map((f) => `${f.detector.slice(0, 3)} ${f.title}`) }));
  if (++done % 50 === 0) process.stderr.write(`${done} documents, ${((Date.now() - started) / 1000).toFixed(0)} s\n`);
}
await writeFile(RESULTS_DIR + (only ? `engine-${only}.jsonl` : `engine-${mode}.jsonl`), rows.join('\n') + '\n');
process.stderr.write(`done: ${done} documents in ${((Date.now() - started) / 1000).toFixed(0)} s\n`);
