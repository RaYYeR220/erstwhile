import type { ParsedPdf } from '../bytes/revisions';
import { revisionPrefix } from '../bytes/revisions';
import { openPdf, type PageView, type PdfView } from '../pdf/view';
import type { DetectorId, DetectorResult, Finding, LedgerExtraction, RenderBackend } from '../types';

export interface DetectorContext {
  bytes: Uint8Array;
  parsed: ParsedPdf;
  /** 1-based page numbers the analysis covers (capped). */
  pages: number[];
  ledger?: LedgerExtraction;
  /** pdf.js view of the document as of revision `index` (cached). */
  open(index: number): Promise<PdfView>;
  /** Final-revision page view (cached). */
  page(n: number): Promise<PageView>;
  last: number;
  /** Releases every pdf.js document this context opened. */
  dispose(): Promise<void>;
  /** Raster backend for checks that must see the page (browser: OffscreenCanvas; Node: @napi-rs/canvas). */
  renderBackend?: RenderBackend;
}

export interface Detector {
  id: DetectorId;
  run(ctx: DetectorContext): Promise<DetectorResult>;
}

export type DraftFinding = Omit<Finding, 'id' | 'detector'>;

export function result(id: DetectorId, findings: DraftFinding[], skipped?: string): DetectorResult {
  const out: DetectorResult = {
    detector: id,
    fired: findings.length > 0,
    findings: findings.map((f) => ({ ...f, id: '', detector: id })),
  };
  if (skipped) out.skipped = skipped;
  return out;
}

/** Earlier revisions kept open at once; the final revision is always kept. */
const OPEN_REVISION_SLOTS = 3;
/** Most revisions an examination compares against each other (the newest ones). */
export const MAX_COMPARED_REVISIONS = 24;

export function createContext(bytes: Uint8Array, parsed: ParsedPdf, _maxPages: number, ledger?: LedgerExtraction): DetectorContext {
  const views = new Map<number, Promise<PdfView>>();
  const last = parsed.revisions.length - 1;
  const release = (v: Promise<PdfView>) => v.then((x) => x.destroy()).catch(() => undefined);
  const open = (index: number): Promise<PdfView> => {
    let v = views.get(index);
    if (v) {
      views.delete(index);
      views.set(index, v);
      return v;
    }
    const rev = parsed.revisions[index];
    if (!rev) throw new Error(`No revision ${index}`);
    v = openPdf(index === last ? bytes : revisionPrefix(bytes, rev));
    views.set(index, v);
    const older = [...views.keys()].filter((k) => k !== last);
    while (older.length > OPEN_REVISION_SLOTS) {
      const evict = older.shift()!;
      void release(views.get(evict)!);
      views.delete(evict);
    }
    return v;
  };
  const ctx: DetectorContext = {
    bytes,
    parsed,
    pages: [],
    open,
    last,
    page: async (n) => (await open(last)).page(n),
    async dispose() {
      for (const v of views.values()) {
        try {
          await (await v).destroy();
        } catch {
          /* a view that failed to open has nothing to release */
        }
      }
      views.clear();
    },
  };
  if (ledger) ctx.ledger = ledger;
  return ctx;
}

export async function closeContext(ctx: DetectorContext): Promise<void> {
  await ctx.dispose();
}

export const NUMERIC = /^[-−(]?[₹$€£]?\s?\d{1,3}(?:[,\s]\d{2,3})*(?:\.\d{1,2})?\)?(?:\s?(?:Cr|Dr|CR|DR))?$|^[-−]?\d+(?:\.\d{1,2})?$/;

export function isNumericToken(s: string): boolean {
  return NUMERIC.test(s.trim()) && /\d/.test(s);
}

export function parseAmount(s: string): number | null {
  const negative = /^[-−(]/.test(s.trim()) || /\bDr\b/i.test(s);
  const digits = s.replace(/[^\d.]/g, '');
  if (!digits || digits === '.') return null;
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}
