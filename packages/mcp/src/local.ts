import { open, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { MAX_PDF_BYTES } from './server';

/**
 * Reads an evidence file for the stdio server. Only regular `.pdf` files up to
 * the size cap are read, and when ERSTWHILE_EVIDENCE_DIR is set, only files
 * inside it (after resolving links).
 */
export async function readLocalPdf(path: string, root = process.env.ERSTWHILE_EVIDENCE_DIR): Promise<Uint8Array> {
  if (extname(path).toLowerCase() !== '.pdf') throw new Error('Only .pdf files can be examined');
  const real = await realpath(resolve(path));
  if (root) {
    const base = await realpath(resolve(root));
    if (real !== base && !real.startsWith(base + sep)) throw new Error('File is outside the evidence directory');
  }
  const handle = await open(real, 'r');
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Error('Not a regular file');
    if (st.size > MAX_PDF_BYTES) throw new Error('PDF exceeds 25 MB');
    const buf = new Uint8Array(st.size);
    const { bytesRead } = await handle.read(buf, 0, st.size, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
