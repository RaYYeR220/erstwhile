import type { TextRun } from '../types';
import type { DetectorContext } from './context';
import { visibleRuns } from './visibility';

export interface LayoutToken {
  /** Index into `Layout.runs`; the ledger's `sourceRunIdx` values point here. */
  i: number;
  str: string;
  x: number;
}

export interface LayoutLine {
  page: number;
  baseline: number;
  tokens: LayoutToken[];
}

export interface Layout {
  runs: TextRun[];
  lines: LayoutLine[];
}

/** Layout of a file's final revision without running the detectors (for ledger extraction). */
export async function layoutOf(bytes: Uint8Array, maxPages = 40): Promise<Layout> {
  const { parsePdf } = await import('../bytes/revisions');
  const { createContext } = await import('./context');
  const parsed = await parsePdf(bytes);
  const ctx = createContext(bytes, parsed, maxPages);
  try {
    const pages = (await ctx.open(ctx.last)).pageCount;
    ctx.pages = Array.from({ length: Math.min(pages, maxPages) }, (_, i) => i + 1);
    return await buildLayout(ctx);
  } finally {
    await ctx.dispose();
  }
}

/** Reading-order lines of the text a reader sees, across the analysed pages. */
export async function buildLayout(ctx: DetectorContext): Promise<Layout> {
  const runs: TextRun[] = [];
  const lines: LayoutLine[] = [];
  for (const n of ctx.pages) {
    const pageRuns = visibleRuns(await ctx.page(n)).sort((a, b) => b.baseline - a.baseline || a.x - b.x);
    const pageLines: { baseline: number; size: number; runs: TextRun[] }[] = [];
    for (const r of pageRuns) {
      const line = pageLines.find((l) => Math.abs(l.baseline - r.baseline) < 0.4 * Math.max(l.size, r.size));
      if (line) line.runs.push(r);
      else pageLines.push({ baseline: r.baseline, size: r.size, runs: [r] });
    }
    for (const l of pageLines) {
      l.runs.sort((a, b) => a.x - b.x);
      const tokens: LayoutToken[] = l.runs.map((r) => {
        runs.push(r);
        return { i: runs.length - 1, str: r.str, x: Math.round(r.x * 10) / 10 };
      });
      lines.push({ page: n, baseline: Math.round(l.baseline * 10) / 10, tokens });
    }
  }
  return { runs, lines };
}
