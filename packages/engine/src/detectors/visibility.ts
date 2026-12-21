import type { Box } from '../pdf/matrix';
import { coverage } from '../pdf/matrix';
import type { PageView } from '../pdf/view';
import type { TextRun } from '../types';

export interface Occlusion {
  run: TextRun;
  runIndex: number;
  by: 'fill' | 'text' | 'annotation';
  occluderBox: Box;
  occluderFill: [number, number, number] | null;
  /** Visible text painted over the concealed run, when there is any. */
  overText: string | null;
}

export function runBox(r: TextRun): Box {
  return [r.x, r.y, r.x + r.w, r.y + r.h];
}

const OCCLUSION_THRESHOLD = 0.6;

/**
 * Finds text that a later paint operation covers: an opaque fill drawn after
 * it, or another text run printed over the same spot. These are the marks a
 * white-out-and-retype edit leaves behind.
 */
export function findOcclusions(page: PageView): Occlusion[] {
  const out: Occlusion[] = [];
  const fills = page.events.filter((e) => e.kind === 'fill' || e.kind === 'image');
  page.runs.forEach((run, runIndex) => {
    if (run.renderMode === 3) return;
    const box = runBox(run);
    const coverFill = fills.find(
      (f) => f.paintIndex > run.paintIndex && coverage(box, f.bbox) >= OCCLUSION_THRESHOLD && !isTextBackdrop(f.bbox, box),
    );
    if (coverFill) {
      out.push({
        run,
        runIndex,
        by: 'fill',
        occluderBox: coverFill.bbox,
        occluderFill: coverFill.kind === 'fill' ? coverFill.fill : null,
        overText: textOver(page, box, coverFill.paintIndex),
      });
      return;
    }
    const overRun = page.runs.find(
      (o) => o !== run && o.paintIndex > run.paintIndex && coverage(box, runBox(o)) >= OCCLUSION_THRESHOLD && o.str !== run.str,
    );
    if (overRun) {
      out.push({ run, runIndex, by: 'text', occluderBox: runBox(overRun), occluderFill: null, overText: overRun.str });
    }
  });
  return out;
}

/** A fill far larger than the run (a table band, a page background) is a backdrop, not a cover-up. */
function isTextBackdrop(fill: Box, run: Box): boolean {
  const fw = fill[2] - fill[0];
  const fh = fill[3] - fill[1];
  const rw = run[2] - run[0];
  const rh = run[3] - run[1];
  return fw * fh > 40 * rw * rh && fh > 4 * rh;
}

function textOver(page: PageView, box: Box, afterPaint: number): string | null {
  const over = page.runs.filter((r) => r.paintIndex > afterPaint && coverage(box, runBox(r)) > 0.3);
  return over.length ? over.map((r) => r.str).join(' ') : null;
}

/** Runs a reader actually sees: not invisible and not covered by later paint. */
export function visibleRuns(page: PageView): TextRun[] {
  const hidden = new Set(findOcclusions(page).map((o) => o.runIndex));
  return page.runs.filter((r, i) => r.renderMode !== 3 && !hidden.has(i));
}
