import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import { openPdf } from '@erstwhile/engine';
import { nodeRenderBackend } from '@erstwhile/engine/node';
import { ADAPTION_MODEL, adaptionProvider } from '@erstwhile/ai';
import { CORPUS_DIR, RESULTS_DIR, loadLabels } from './corpus';

/**
 * The baseline most document-checking tools amount to: show a frontier vision
 * model the page and ask. The prompt is deliberately generous: it names every
 * cue a human examiner would look for, including whether the figures add up.
 */
const PROMPT = [
  'You are a forensic document examiner. The image is page 1 of a PDF document (a bank statement, salary slip, marksheet, certificate or invoice).',
  'Decide whether the document was altered after it was originally produced, for example a changed amount, a retyped figure, a covered or pasted value, mismatched fonts or alignment, or figures and totals that no longer add up.',
  'Check the arithmetic of any running balance or totals you can read.',
  'Answer only from what you can see.',
].join(' ');

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['edited', 'confidence', 'reason'],
  properties: { edited: { type: 'boolean' }, confidence: { type: 'number' }, reason: { type: 'string' } },
};

const key = process.env.ADAPTION_API_KEY;
if (!key) throw new Error('Set ADAPTION_API_KEY');
const provider = adaptionProvider(key, ADAPTION_MODEL, undefined, 90_000);
const out = RESULTS_DIR + 'baseline-vlm.jsonl';
const done = new Set<string>();
try {
  // rows that failed (rate limit, timeout) are retried on the next run
  for (const l of (await readFile(out, 'utf8')).split('\n').filter(Boolean)) { const r = JSON.parse(l); if (r.edited !== null) done.add(r.id); }
} catch {
  await writeFile(out, '');
}
const limit = Number(process.env.LIMIT ?? Infinity);
const queue = (await loadLabels()).filter((l) => l.split === 'test' && !done.has(l.id)).slice(0, limit);
let n = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let l = queue.shift(); l; l = queue.shift()) {
    const view = await openPdf(new Uint8Array(await readFile(CORPUS_DIR + l.file)));
    const img = await view.render(1, 1.6, nodeRenderBackend);
    await view.destroy();
    const c = createCanvas(img.width, img.height);
    const ctx = c.getContext('2d');
    const data = ctx.createImageData(img.width, img.height);
    data.data.set(img.data);
    ctx.putImageData(data, 0, 0);
    const png = c.toBuffer('image/png').toString('base64');
    let row: Record<string, unknown>;
    try {
      const res = await provider.complete({
        messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: `data:image/png;base64,${png}` } }] as never }],
        schema: { name: 'verdict', schema: SCHEMA },
        maxTokens: 400,
      });
      const v = JSON.parse(res.content) as { edited: boolean; confidence: number; reason: string };
      row = { id: l.id, edited: v.edited, confidence: v.confidence, reason: v.reason, model: res.audit.model, latencyMs: res.audit.latencyMs };
    } catch (err) {
      row = { id: l.id, edited: null, error: (err as Error).message };
    }
    await appendFile(out, JSON.stringify(row) + '\n');
    if (++n % 25 === 0) process.stderr.write(`${n} judged\n`);
  }
}));
process.stderr.write(`done: ${n} judged\n`);
