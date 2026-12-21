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
