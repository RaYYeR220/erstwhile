import { parsePdf, revisionPrefix, type ParsedPdf } from './bytes/revisions';
import { MAX_COMPARED_REVISIONS } from './detectors/context';
import { diffVisibleText } from './detectors/structural';
import { openPdf } from './pdf/view';

export interface RevisionTextChange {
  revision: number;
  page: number;
  before: string;
  after: string;
}

/** Visible text that each content revision changed, compared with the revision before it. */
export async function diffRevisionText(bytes: Uint8Array, parsed?: ParsedPdf, maxPages = 40): Promise<RevisionTextChange[]> {
  const p = parsed ?? (await parsePdf(bytes));
  const out: RevisionTextChange[] = [];
  const revs = p.revisions.slice(1).slice(-MAX_COMPARED_REVISIONS);
  for (const rev of revs) {
    if (!rev.updateKinds.some((k) => k === 'content' || k === 'structure' || k === 'unknown')) continue;
    const before = await openPdf(revisionPrefix(bytes, p.revisions[rev.index - 1]!));
    const after = await openPdf(revisionPrefix(bytes, rev));
    try {
      const pages = Math.min(before.pageCount, after.pageCount, maxPages);
      for (let n = 1; n <= pages; n++) {
        for (const c of diffVisibleText(await before.page(n), await after.page(n)).changed) {
          out.push({ revision: rev.index, page: n, before: c.before, after: c.after });
        }
      }
    } finally {
      await before.destroy();
      await after.destroy();
    }
  }
  return out;
}
