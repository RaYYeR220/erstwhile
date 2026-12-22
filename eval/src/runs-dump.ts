import { readFile } from 'node:fs/promises';
import { openPdf } from '@erstwhile/engine';
import { CORPUS_DIR } from './corpus';
const [id, y0, y1] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4])];
const v = await openPdf(new Uint8Array(await readFile(CORPUS_DIR + id + '.pdf')));
const p = await v.page(1);
for (const r of p.runs.filter((r) => r.baseline >= y0 && r.baseline <= y1)) console.log(JSON.stringify({ s: r.str, x: +r.x.toFixed(1), w: +r.w.toFixed(1), b: +r.baseline.toFixed(1), f: r.fontName, sp: +r.spacing.toFixed(3) }));
