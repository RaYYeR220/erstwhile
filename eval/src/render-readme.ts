import { readFile, writeFile } from 'node:fs/promises';
import { RESULTS_DIR } from './corpus';

/** Renders the README results block from the evaluation files. Nothing in it is typed by hand. */
type Rate = { hit: number; n: number };
const f = (r?: Rate) => (r && r.n ? `${r.hit} / ${r.n} (${((100 * r.hit) / r.n).toFixed(1)}%)` : '–');
const read = async (name: string) => JSON.parse(await readFile(RESULTS_DIR + name, 'utf8').catch(() => 'null'));
const L = await read('headline-layout.json');
const M = await read('headline-model.json');
const lab = await read('lab-model.json');
const lines: string[] = [];
if (L) {
  lines.push(`Held-out half of a labelled corpus: ${L.test.altered} altered and ${L.test.original} genuine documents (calibration on the other half). A document is flagged when the likelihood ratio favours alteration and exceeds 10.`, '');
  lines.push('| | Altered documents flagged | Genuine documents flagged | Original value recovered exactly |', '|---|---|---|---|');
  lines.push(`| Erstwhile, fully offline | ${f(L.ours.tpr)} | ${f(L.ours.fpr)} | ${f(L.originalsRecovered)} |`);
  if (M) lines.push(`| Erstwhile, model transcribes the ledger | ${f(M.ours.tpr)} | ${f(M.ours.fpr)} | ${f(M.originalsRecovered)} |`);
  if (L.vlmBaseline?.tpr?.n) lines.push(`| Frontier vision model shown the page (${'gemma-4-31b-it'}) | ${f(L.vlmBaseline.tpr)} | ${f(L.vlmBaseline.fpr)} | – |`);
  lines.push(`| "Modified date or producer differs" | ${f(L.metadataBaseline.tpr)} | ${f(L.metadataBaseline.fpr)} | – |`, '');
  lines.push('By technique (Erstwhile, offline' + (M ? ' / with model ledger' : '') + '):', '');
  lines.push('| Technique | Flagged |', '|---|---|');
  const names: Record<string, string> = { T1: 'Content edited and saved over the original', T2: 'White box and retyped figure, saved over', T3: 'White box and retype, re-saved by an online editor', T4: 'Typewriter comment placed over a figure', T5: 'Figure retyped in another font', T6: 'Edited after a digital signature', T7: 'Edited at the source and re-printed to a new PDF' };
  for (const t of Object.keys(names)) lines.push(`| ${names[t]} | ${f(L.byVariant[t]?.ours)}${M ? ` / ${f(M.byVariant[t]?.ours)}` : ''} |`);
  lines.push('', 'Benign updates that must not be called alterations (form fill, reviewer markup, countersignature, optimiser re-save, metadata edit, online re-save): ' + ['B1', 'B2', 'B3', 'B4', 'B5', 'B6'].map((b) => f(L.byVariant[b]?.ours).split(' (')[0]).join(', ') + ' flagged.');
}
if (lab) lines.push('', `Lab model (ledger transcription on the examiner's machine): see \`eval/results/lab-model.json\`.`);
const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
const out = readme.replace(/<!-- results:start -->[\s\S]*<!-- results:end -->/, `<!-- results:start -->\n${lines.join('\n')}\n<!-- results:end -->`);
await writeFile(new URL('../../README.md', import.meta.url), out);
console.log('README results rendered');
