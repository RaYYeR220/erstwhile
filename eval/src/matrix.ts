import { readFile } from 'node:fs/promises';
import { DETECTOR_IDS } from '@erstwhile/engine';
import { RESULTS_DIR, loadLabels, variantOf } from './corpus';

const labels = new Map((await loadLabels()).map((l) => [l.id, l]));
const rows = (await readFile(RESULTS_DIR + (process.argv[2] ?? 'engine.jsonl'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const groups = new Map<string, typeof rows>();
for (const r of rows) {
  const l = labels.get(r.id)!;
  const k = `${variantOf(l)}`;
  groups.set(k, [...(groups.get(k) ?? []), r]);
}
const head = ['variant'.padEnd(8), 'n'.padStart(3), ...DETECTOR_IDS.map((d) => d.slice(1, 3)), ' any', ' unsup', ' rec'];
console.log(head.join(' '));
for (const k of [...groups.keys()].sort()) {
  const g = groups.get(k)!;
  const pct = (f: (r: any) => boolean) => String(Math.round((100 * g.filter(f).length) / g.length)).padStart(3);
  console.log([k.padEnd(8), String(g.length).padStart(3), ...DETECTOR_IDS.map((d) => pct((r) => r.fired[d])), ' ' + pct((r) => Object.values(r.fired).some(Boolean)), '  ' + pct((r) => !!r.unsupported), ' ' + pct((r) => r.recovered.length > 0)].join(' '));
}
const skipped = new Map<string, number>();
for (const r of rows) for (const [d, s] of Object.entries(r.skipped)) if (String(s).startsWith('error')) skipped.set(`${d}: ${String(s).slice(0, 90)}`, (skipped.get(`${d}: ${String(s).slice(0, 90)}`) ?? 0) + 1);
for (const [k, v] of skipped) console.log(`ERROR x${v} ${k}`);
const unsup = rows.filter((r) => r.unsupported).map((r) => `${r.id}:${r.unsupported}`);
if (unsup.length) console.log('unsupported:', unsup.slice(0, 10).join(' '), unsup.length);
