import { coverage } from '../pdf/matrix';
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

export const overlayAnnotations: Detector = {
  id: 'D06_overlay_annotations',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    for (const n of ctx.pages) {
      const page = await ctx.page(n);
      for (const a of page.annotations) {
        if (!COVERING_SUBTYPES.has(a.subtype)) continue;
        if (a.subtype === 'Widget' && a.fieldType === 'Sig') continue;
        // A transparent form field lets the printed text show through, so it hides nothing.
        if (a.subtype === 'Widget' && !a.backgroundColor) continue;
        const covered = page.runs.filter((r) => r.str.trim().length >= 2 && coverage(runBox(r), a.rect) >= 0.5);
        if (covered.length === 0) continue;
        findings.push({
          title: `${a.subtype} annotation sits on top of “${covered.map((r) => r.str).join(' ')}”`,
          detail: `On page ${n}, a ${a.subtype} annotation${a.contents ? ` reading “${a.contents}”` : ''} is placed over printed text, which it hides from a reader while leaving it in the page content.`,
          page: n,
          bbox: a.rect,
          evidence: {
            subtype: a.subtype,
            annotationText: a.contents || null,
            coveredText: covered.map((r) => r.str).join(' '),
          },
          ...(a.contents
            ? { recovered: { page: n, before: covered.map((r) => r.str).join(' '), after: a.contents, fromRevision: ctx.last, toRevision: ctx.last } }
            : {}),
        });
      }
    }
    return result('D06_overlay_annotations', findings);
  },
};
