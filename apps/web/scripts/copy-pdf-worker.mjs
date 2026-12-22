import { copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pkg = dirname(require.resolve('pdfjs-dist/package.json'));
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'pdf.worker.min.mjs');
await copyFile(join(pkg, 'build', 'pdf.worker.min.mjs'), out);
