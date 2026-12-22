import { readFile } from 'node:fs/promises';
import { openPdf } from '@erstwhile/engine';
import { CORPUS_DIR } from './corpus';
const v = await openPdf(new Uint8Array(await readFile(CORPUS_DIR + process.argv[2] + '.pdf')));
console.log(JSON.stringify((await v.page(1)).annotations));
