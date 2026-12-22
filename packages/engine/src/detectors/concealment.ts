import { coverage, type Box } from '../pdf/matrix';
import type { RenderedPage } from '../pdf/view';
import { result, type Detector, type DraftFinding } from './context';
import { findOcclusions, runBox } from './visibility';

const isLight = (c: [number, number, number] | null) => !!c && c.every((v) => v >= 235);

export const concealedText: Detector = {
  id: 'D05_concealed_text',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    for (const n of ctx.pages) {
      const page = await ctx.page(n);
      for (const o of findOcclusions(page)) {
        if (o.run.str.trim().length < 2) continue;
        const how =
          o.by === 'fill'
            ? `${isLight(o.occluderFill) ? 'a white' : 'an opaque'} box painted after it`
            : `other text printed on top of it`;
        findings.push({
          title: `Hidden text “${o.run.str}” on page ${n}`,
          detail: `The text “${o.run.str}” is still in the page content but is covered by ${how}${o.overText ? `; the reader sees “${o.overText}” instead` : ''}.`,
          page: n,
          bbox: runBox(o.run),
          evidence: { concealedText: o.run.str, coveredBy: o.by, visibleText: o.overText },
          ...(o.overText ? { recovered: { page: n, before: o.run.str, after: o.overText, fromRevision: ctx.last, toRevision: ctx.last } } : {}),
        });
      }
      for (const inv of page.runs.filter((r) => r.renderMode === 3)) {
        const over = page.runs.find((v) => v.renderMode !== 3 && coverage(runBox(inv), runBox(v)) > 0.5 && v.str !== inv.str);
        if (!over) continue;
        findings.push({
          title: `Invisible text disagrees with what is printed`,
          detail: `On page ${n}, invisible text reads “${inv.str}” where the visible text reads “${over.str}”.`,
          page: n,
          bbox: runBox(inv),
          evidence: { invisibleText: inv.str, visibleText: over.str },
        });
      }
      const darkBackdrops = page.events.filter((e) => e.kind === 'fill' && !isLight(e.fill));
      for (const r of page.runs) {
        if (r.renderMode === 3 || !isLight(r.fill) || r.str.trim().length < 2) continue;
        const onDark = darkBackdrops.some((f) => f.paintIndex < r.paintIndex && coverage(runBox(r), f.bbox) > 0.5);
        if (onDark) continue;
        findings.push({
          title: `White text on a white page: “${r.str}”`,
          detail: `On page ${n}, “${r.str}” is drawn in a near-white colour with no dark background behind it, so it is present in the file but invisible to a reader.`,
          page: n,
          bbox: runBox(r),
          evidence: { hiddenText: r.str, fill: r.fill.join(',') },
        });
      }
    }
    return result('D05_concealed_text', findings);
  },
};

const COVERING_SUBTYPES = new Set(['FreeText', 'Square', 'Circle', 'Stamp', 'Redact', 'Polygon', 'Ink', 'Widget']);

const RENDER_SCALE = 1.5;

/**
 * Share of a run's ink that disappears once annotations are drawn. Rendering the
 * page with and without annotations shows directly whether an overlay hides the
 * printed text, whatever the annotation's type, background or appearance stream.
 */
function inkHidden(without: RenderedPage, withAnnots: RenderedPage, box: Box): number {
  const s = without.scale;
  const [vx0, , , vy1] = without.view;
  const x0 = Math.max(0, Math.floor((box[0] - vx0) * s));
  const x1 = Math.min(without.width, Math.ceil((box[2] - vx0) * s));
  const y0 = Math.max(0, Math.floor((vy1 - box[3]) * s));
  const y1 = Math.min(without.height, Math.ceil((vy1 - box[1]) * s));
  let ink = 0;
  let gone = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * without.width + x) * 4;
      const lum = (d: Uint8ClampedArray) => 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
      if (lum(without.data) > 140) continue;
      ink++;
      if (Math.abs(lum(withAnnots.data) - lum(without.data)) > 60) gone++;
    }
  }
  return ink === 0 ? 0 : gone / ink;
}

export const overlayAnnotations: Detector = {
  id: 'D06_overlay_annotations',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    const view = await ctx.open(ctx.last);
    for (const n of ctx.pages) {
      const page = await ctx.page(n);
      const candidates = page.annotations
        .filter((a) => COVERING_SUBTYPES.has(a.subtype) && !(a.subtype === 'Widget' && a.fieldType === 'Sig'))
        .map((a) => ({ a, covered: page.runs.filter((r) => r.str.trim().length >= 2 && coverage(runBox(r), a.rect) >= 0.5) }))
        .filter((c) => c.covered.length > 0);
      if (candidates.length === 0) continue;
      let renders: [RenderedPage, RenderedPage] | null = null;
      if (ctx.renderBackend) {
        renders = [
          await view.render(n, RENDER_SCALE, ctx.renderBackend, { annotations: false }),
          await view.render(n, RENDER_SCALE, ctx.renderBackend, { annotations: true }),
        ];
      }
      for (const { a, covered } of candidates) {
        let hidden: number | null = null;
        if (renders) {
          hidden = Math.max(...covered.map((r) => inkHidden(renders![0], renders![1], runBox(r))));
          if (hidden < 0.5) continue;
        } else if (a.subtype === 'Widget' && !a.backgroundColor) {
          // Without a renderer, a form field with no background colour is given the benefit of the doubt.
          continue;
        }
        findings.push({
          title: `${a.subtype} annotation hides “${covered.map((r) => r.str).join(' ')}”`,
          detail: `On page ${n}, a ${a.subtype} annotation${a.contents || a.fieldValue ? ` reading “${a.contents || a.fieldValue}”` : ''} is drawn over printed text${hidden !== null ? `, covering ${Math.round(hidden * 100)}% of its ink` : ''}. The text stays in the page content but a reader no longer sees it.`,
          page: n,
          bbox: a.rect,
          evidence: {
            subtype: a.subtype,
            annotationText: a.contents || a.fieldValue || null,
            coveredText: covered.map((r) => r.str).join(' '),
            inkHidden: hidden === null ? null : Number(hidden.toFixed(3)),
          },
          ...(a.contents || a.fieldValue
            ? { recovered: { page: n, before: covered.map((r) => r.str).join(' '), after: (a.contents || a.fieldValue)!, fromRevision: ctx.last, toRevision: ctx.last } }
            : {}),
        });
      }
    }
    return result('D06_overlay_annotations', findings);
  },
};
