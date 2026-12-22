import { readFile, writeFile } from 'node:fs/promises';
import { RESULTS_DIR } from './corpus';

/** Renders the README results block from the evaluation files. Nothing in it is typed by hand. */
type Rate = { hit: number; n: number };
const f = (r?: Rate) => (r && r.n ? `${r.hit} / ${r.n} (${((100 * r.hit) / r.n).toFixed(1)}%)` : '–');
const read = async (name: string) => JSON.parse(await readFile(RESULTS_DIR + name, 'utf8').catch(() => 'null'));
const L = await read('headline-layout.json');
const M = await read('headline-model.json');
// the lab-model section is rendered once its evaluation is final (eval/results/lab-model.json committed)
const lab = await read('lab-model.json');
const lines: string[] = [];
if (L) {
  lines.push(`Held-out half of a labelled corpus: ${L.test.altered} altered and ${L.test.original} genuine documents (calibration on the other half). A document is flagged when the likelihood ratio favours alteration and exceeds 10.`, '');
  lines.push('| | Altered documents flagged | Genuine documents flagged | Original value recovered exactly |', '|---|---|---|---|');
  lines.push(`| Erstwhile, fully offline | ${f(L.ours.tpr)} | ${f(L.ours.fpr)} | ${f(L.originalsRecovered)} |`);
  if (M) lines.push(`| Erstwhile, model transcribes the ledger | ${f(M.ours.tpr)} | ${f(M.ours.fpr)} | ${f(M.originalsRecovered)} |`);
  if (L.vlmBaseline?.tpr?.n) lines.push(`| Frontier vision model shown the page (${'gemma-4-31b-it'}) | ${f(L.vlmBaseline.tpr)} | ${f(L.vlmBaseline.fpr)} | – |`);
  lines.push(`| "Modified date or producer differs" | ${f(L.metadataBaseline.tpr)} | ${f(L.metadataBaseline.fpr)} | – |`, '');
  if (M?.arithmetic && L.arithmetic) {
    const sh = (r?: Rate) => (r && r.n ? `${r.hit} / ${r.n}` : '–');
    lines.push('What model assistance adds, and what it costs:', '');
    lines.push('| | Offline | Model reads the ledger |', '|---|---|---|');
    lines.push(`| Arithmetic break found in a re-printed document (no edit history) | ${sh(L.arithmetic.reprinted)} | ${sh(M.arithmetic.reprinted)} |`);
    lines.push(`| Arithmetic finding raised on a genuine document | ${sh(L.arithmetic.genuine)} | ${sh(M.arithmetic.genuine)} |`);
    lines.push(`| Comment laid over a figure, flagged | ${sh(L.byVariant.T4?.ours)} | ${sh(M.byVariant.T4?.ours)} |`, '');
    lines.push('The model finds the broken sum in more re-printed documents without a single false one, and each break is shown to the examiner as a finding. Weighed with everything else it is not enough to flag a re-print, because every structural group is silent on such a file; and the text under a comment overlay still adds up, which counts as evidence for the original. Both effects are reported rather than tuned away.', '');
  }
  lines.push('By technique:', '');
  lines.push(M ? '| Technique | n | Flagged, offline | Flagged, with model ledger | Original recovered |' : '| Technique | n | Flagged, offline | Original recovered |', M ? '|---|---|---|---|---|' : '|---|---|---|---|');
  const names: Record<string, string> = { T1: 'Content edited and saved over the original', T2: 'White box and retyped figure, saved over', T3: 'White box and retype, re-saved by an online editor', T4: 'Typewriter comment placed over a figure', T5: 'Figure retyped in another font', T6: 'Edited after a digital signature', T7: 'Edited at the source and re-printed to a new PDF' };
  const short = (r?: Rate) => (r && r.n ? `${r.hit} / ${r.n}` : '–');
  for (const t of Object.keys(names)) {
    const v = L.byVariant[t];
    lines.push(`| ${names[t]} | ${v?.n ?? '–'} | ${short(v?.ours)} |${M ? ` ${short(M.byVariant[t]?.ours)} |` : ''} ${short(v?.recovered)} |`);
  }
  lines.push('', 'Benign updates that must not be called alterations (form fill, reviewer markup, countersignature, optimiser re-save, metadata edit, online re-save): ' + ['B1', 'B2', 'B3', 'B4', 'B5', 'B6'].map((b) => f(L.byVariant[b]?.ours).split(' (')[0]).join(', ') + ' flagged.');
}
if (lab) {
  type LabModel = { model: string; documents: number; jsonValid: number; rowCountAccuracy: number; fieldF1: { f1: number }; groundedFieldF1: { f1: number }; arithmeticVerdictAgreement: number; meanLatencyMs: number };
  const row = (name: string, m?: LabModel) => (m ? `| ${name} | ${m.documents} | ${(100 * m.jsonValid).toFixed(1)}% | ${(100 * m.rowCountAccuracy).toFixed(1)}% | ${m.fieldF1.f1.toFixed(3)} | ${m.groundedFieldF1.f1.toFixed(3)} | ${(100 * m.arithmeticVerdictAgreement).toFixed(1)}% | ${(m.meanLatencyMs / 1000).toFixed(1)} s |` : null);
  lines.push('', `Lab mode: ledger transcription on the examiner's own machine, held-out ${lab.heldOut.documents} documents generated separately from the benchmark corpus (\`eval/results/lab-model.json\`, \`model/\`).`, '');
  lines.push('| Model | Documents | Valid JSON | Exact row count | Field F1 | F1 after grounding | Arithmetic verdict as gold | Mean time |', '|---|---|---|---|---|---|---|---|');
  for (const r of [row('Qwen3.5-2B, base', lab.models.base), row('[erstwhile-ledger-2b](https://huggingface.co/Rayyer220/erstwhile-ledger-2b): Qwen3.5-2B fine-tuned with Adaption AutoScientist, 1.3 GB, local', lab.models.tuned2), row('gemma-4-26b-a4b-it, hosted (Adaption API)', lab.models.hosted)]) if (r) lines.push(r);
  lines.push('', `The base model was run on ${lab.models.base?.documents} of the held-out documents only: untuned, it often writes until the token limit.`);
}
const head: string[] = [];
if (L) {
  const o = L.ours, mb = L.metadataBaseline;
  head.push(`> **${o.tpr.hit} of ${o.tpr.n} edited documents caught, ${o.fpr.hit} false alarms on ${o.fpr.n} genuine ones, and the original figure read back out of the file in ${L.originalsRecovered.hit} cases**, offline, on the held-out half of a labelled corpus. The usual shortcut, "the modified date or producer changed", flags ${mb.fpr.hit} of the same ${mb.fpr.n} genuine documents${L.vlmBaseline?.tpr?.n ? `, and a frontier vision model shown the page catches ${L.vlmBaseline.tpr.hit} of ${L.vlmBaseline.tpr.n} edits while accusing ${L.vlmBaseline.fpr.hit} genuine ones` : ''}.`);
}
const readme0 = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
const readme = readme0.replace(/<!-- headline:start -->[\s\S]*<!-- headline:end -->/, `<!-- headline:start -->\n${head.join('\n')}\n<!-- headline:end -->`);
const out = readme.replace(/<!-- results:start -->[\s\S]*<!-- results:end -->/, `<!-- results:start -->\n${lines.join('\n')}\n<!-- results:end -->`);
await writeFile(new URL('../../README.md', import.meta.url), out);
console.log('README results rendered');
