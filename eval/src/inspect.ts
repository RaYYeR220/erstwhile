import { readFile } from 'node:fs/promises';
import { analyze, buildLayout, heuristicLedger } from '@erstwhile/engine';
import { CORPUS_DIR } from './corpus';
const [id, det] = [process.argv[2]!, process.argv[3] ?? 'D04'];
const bytes = new Uint8Array(await readFile(CORPUS_DIR + id + '.pdf'));
const r = await analyze(bytes);
for (const f of r.findings.filter((f) => f.detector.startsWith(det))) console.log(f.id, f.title, '|', f.detail, '|', JSON.stringify(f.evidence));
