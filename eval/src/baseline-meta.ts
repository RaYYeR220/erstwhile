import { readFile, writeFile } from 'node:fs/promises';
import { infoAt, parsePdf } from '@erstwhile/engine';
import { CORPUS_DIR, RESULTS_DIR, loadLabels } from './corpus';

/**
 * The check a careful reader does by hand in a PDF viewer's "Properties" dialog:
 * the file was "modified" (ModDate differs from CreationDate) or written by a
 * program other than the one that created it (Producer differs from Creator).
 */
const rows: string[] = [];
for (const l of await loadLabels()) {
  const parsed = await parsePdf(new Uint8Array(await readFile(CORPUS_DIR + l.file)));
  const info = await infoAt(parsed, parsed.revisions.length - 1);
  const modified = !!info.ModDate && !!info.CreationDate && info.ModDate !== info.CreationDate;
  const otherProgram = !!info.Producer && !!info.Creator && info.Producer.trim() !== info.Creator.trim();
  rows.push(JSON.stringify({ id: l.id, flagged: modified || otherProgram, modified, otherProgram }));
}
await writeFile(RESULTS_DIR + 'baseline-meta.jsonl', rows.join('\n') + '\n');
console.log(`metadata baseline written for ${rows.length} documents`);
