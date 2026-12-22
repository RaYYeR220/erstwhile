import { readFile, writeFile } from 'node:fs/promises';
import { analyze, calibrationFor, ENGINE_VERSION, parsePdf } from '@erstwhile/engine';
import { RESULTS_DIR, loadLabels } from './corpus';

/**
 * Writes the figures the website and README quote, straight from engine runs and
 * evaluation results, so no number on the page is typed by hand.
 */
const sampleBytes = new Uint8Array(await readFile(new URL('../../apps/web/public/samples/aravalli-statement.pdf', import.meta.url)));
const parsed = await parsePdf(sampleBytes);
const sample = await analyze(sampleBytes, { calibration: calibrationFor('layout') });
const read = async (f: string) => {
  try {
    return JSON.parse(await readFile(RESULTS_DIR + f, 'utf8'));
  } catch {
    return null;
  }
};
const labels = await loadLabels();
const site = {
  engineVersion: ENGINE_VERSION,
  sample: {
    file: 'aravalli-statement.pdf',
    bytes: sampleBytes.length,
    eof: parsed.revisions.map((r) => r.byteEnd),
    lr: Math.round(sample.evaluation!.lr),
    log10lr: Number(sample.evaluation!.log10lr.toFixed(2)),
    band: sample.evaluation!.band,
    phrase: sample.evaluation!.phrase,
    findings: sample.findings.length,
    silent: sample.detectors.filter((d) => !d.fired).length,
  },
  corpus: {
    documents: labels.length,
    altered: labels.filter((l) => l.label === 'altered').length,
    original: labels.filter((l) => l.label === 'original').length,
    techniques: [...new Set(labels.map((l) => l.technique).filter((t) => t !== 'none'))].length,
    controls: [...new Set(labels.map((l) => l.control).filter(Boolean))].length,
  },
  layout: await read('headline-layout.json'),
  model: await read('headline-model.json'),
  lab: await (async () => {
    const l = await read('lab-model.json');
    if (!l) return null;
    const pick = (m: Record<string, any> | undefined) => (m ? { model: m.model, documents: m.documents, jsonValid: m.jsonValid, rowCountAccuracy: m.rowCountAccuracy, fieldF1: m.fieldF1.f1, groundedFieldF1: m.groundedFieldF1.f1, arithmeticVerdictAgreement: m.arithmeticVerdictAgreement, meanLatencyMs: m.meanLatencyMs } : null);
    return { heldOut: l.heldOut.documents, base: pick(l.models.base), tuned: pick(l.models.tuned2), hosted: pick(l.models.hosted) };
  })(),
};
await writeFile(new URL('../../apps/web/src/data/site.json', import.meta.url), JSON.stringify(site, null, 2) + '\n');
console.log(JSON.stringify(site.sample), site.corpus);
