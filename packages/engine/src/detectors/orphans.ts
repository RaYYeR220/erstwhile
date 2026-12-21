import { dictGet, isDict, isName, isRef, numberOf, type PdfDict, type PdfValue } from '../bytes/lexer';
import type { ObjectTable } from '../bytes/objects';
import { collectPageRefs } from '../bytes/revisions';
import { serialize } from '../bytes/serialize';
import { toLatin1 } from '../bytes/xref';
import { openPdf } from '../pdf/view';
import { result, type Detector, type DetectorContext, type DraftFinding } from './context';
import { diffVisibleText } from './structural';
import { runBox, visibleRuns } from './visibility';

/** Every object number reachable from the trailer's Root and Info. */
async function reachable(table: ObjectTable, roots: PdfValue[]): Promise<Set<number>> {
  const seen = new Set<number>();
  const stack: PdfValue[] = [...roots];
  let budget = 200_000;
  while (stack.length && budget-- > 0) {
    const v = stack.pop()!;
    if (isRef(v)) {
      if (seen.has(v.num)) continue;
      seen.add(v.num);
      const obj = await table.get(v.num);
      if (obj) stack.push(obj.value);
    } else if (Array.isArray(v)) {
      stack.push(...v);
    } else if (isDict(v)) {
      stack.push(...v.entries.values());
    }
  }
  return seen;
}

/** Linear scan for a BT … (Tj|TJ|'|") … ET block, without regex backtracking. */
export function hasTextShowing(text: string): boolean {
  let from = 0;
  for (let guard = 0; guard < 100_000; guard++) {
    const bt = text.indexOf('BT', from);
    if (bt < 0) return false;
    const et = text.indexOf('ET', bt + 2);
    if (et < 0) return false;
    const block = text.slice(bt + 2, et);
    if (block.includes('Tj') || block.includes('TJ') || block.includes("'") || block.includes('"')) return true;
    from = et + 2;
  }
  return false;
}

interface Orphan {
  num: number;
  fontKeys: string[];
}

async function findOrphanContent(ctx: DetectorContext): Promise<Orphan[]> {
  const table = ctx.parsed.table(ctx.last);
  const trailer = ctx.parsed.trailer(ctx.last);
  const roots = ['Root', 'Info', 'Encrypt'].map((k) => dictGet(trailer, k)).filter((v): v is PdfValue => v !== undefined);
  const live = await reachable(table, roots);
  const out: Orphan[] = [];
  for (const num of table.numbers()) {
    if (live.has(num)) continue;
    const obj = await table.get(num);
    if (!obj?.isStream || !isDict(obj.value)) continue;
    const type = dictGet(obj.value, 'Type');
    if (isName(type, 'XRef') || isName(type, 'ObjStm') || isName(type, 'Metadata')) continue;
    const data = await table.streamBytes(num);
    if (!data || data.length > 4 * 1024 * 1024) continue;
    const text = toLatin1(data);
    if (!hasTextShowing(text)) continue;
    const fontKeys = [...new Set([...text.matchAll(/\/([^\s/<>[\]()]+)\s+[\d.]+\s+Tf/g)].map((m) => m[1]!))];
    out.push({ num, fontKeys });
  }
  return out;
}

/** Picks the live page whose font resources define the keys the orphan stream uses. */
async function hostPage(ctx: DetectorContext, orphan: Orphan): Promise<{ num: number; gen: number; dict: PdfDict; index: number } | null> {
  const table = ctx.parsed.table(ctx.last);
  const refs = await collectPageRefs(table);
  const root = await table.resolveDict(dictGet(ctx.parsed.trailer(ctx.last), 'Root'));
  const order = await pageOrder(table, dictGet(root, 'Pages'));
  if (refs.pages.size > 2_000) return null;
  let best: { num: number; gen: number; dict: PdfDict; index: number; score: number } | null = null;
  for (const [num, dict] of refs.pages) {
    const resources = await table.resolveDict(dictGet(dict, 'Resources'));
    const fonts = await table.resolveDict(dictGet(resources, 'Font'));
    const score = orphan.fontKeys.filter((k) => fonts?.entries.has(k)).length;
    const index = order.indexOf(num);
    if (!best || score > best.score) best = { num, gen: 0, dict, index: index < 0 ? 0 : index, score };
  }
  return best;
}

/** Page objects in document order; each node is visited once and the walk has a fixed budget. */
async function pageOrder(table: ObjectTable, root: PdfValue | undefined): Promise<number[]> {
  const out: number[] = [];
  const seen = new Set<number>();
  const stack: { node: PdfValue; depth: number }[] = root === undefined ? [] : [{ node: root, depth: 0 }];
  let budget = 50_000;
  while (stack.length && budget-- > 0) {
    const { node, depth } = stack.pop()!;
    if (!isRef(node) || seen.has(node.num) || depth > 64) continue;
    seen.add(node.num);
    const d = await table.resolveDict(node);
    if (isName(dictGet(d, 'Type'), 'Page')) {
      out.push(node.num);
      continue;
    }
    const kids = await table.resolve(dictGet(d, 'Kids'));
    if (Array.isArray(kids)) for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i]!, depth: depth + 1 });
  }
  return out;
}

/**
 * Builds an in-memory copy of the file with one extra update that points the
 * host page's /Contents at the orphaned stream, so a renderer reads what the
 * stream used to draw. The evidence file itself is never modified.
 */
function resurrect(ctx: DetectorContext, pageNum: number, page: PdfDict, orphanNum: number): Uint8Array {
  const trailer = ctx.parsed.trailer(ctx.last)!;
  const prev = ctx.parsed.xrefOffset(ctx.last)!;
  const size = numberOf(dictGet(trailer, 'Size')) ?? 0;
  const entries = new Map(page.entries);
  entries.set('Contents', { kind: 'ref', num: orphanNum, gen: 0 });
  entries.delete('Annots');
  const body = `\n${pageNum} 0 obj\n${serialize({ kind: 'dict', entries })}\nendobj\n`;
  const objOffset = ctx.bytes.length + 1;
  const xrefOffset = ctx.bytes.length + body.length;
  const newTrailer = new Map<string, PdfValue>([
    ['Size', Math.max(size, pageNum + 1)],
    ['Root', dictGet(trailer, 'Root')!],
    ['Prev', prev],
  ]);
  const tail =
    `xref\n0 1\n0000000000 65535 f \n${pageNum} 1\n${String(objOffset).padStart(10, '0')} 00000 n \n` +
    `trailer\n${serialize({ kind: 'dict', entries: newTrailer })}\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const extra = body + tail;
  const out = new Uint8Array(ctx.bytes.length + extra.length);
  out.set(ctx.bytes, 0);
  for (let i = 0; i < extra.length; i++) out[ctx.bytes.length + i] = extra.charCodeAt(i) & 0xff;
  return out;
}

export const orphanContent: Detector = {
  id: 'D09_orphan_content',
  async run(ctx) {
    if (ctx.parsed.encrypted) return result('D09_orphan_content', [], 'encrypted');
    const findings: DraftFinding[] = [];
    for (const orphan of (await findOrphanContent(ctx)).slice(0, 8)) {
      const host = await hostPage(ctx, orphan);
      if (!host) continue;
      const pageNumber = host.index + 1;
      let recoveredText = '';
      let changes: { before: string; after: string; bbox: [number, number, number, number] }[] = [];
      try {
        const scratch = await openPdf(resurrect(ctx, host.num, host.dict, orphan.num));
        const ghost = await scratch.page(pageNumber);
        recoveredText = visibleRuns(ghost).map((r) => r.str).join(' ');
        const diff = diffVisibleText(ghost, await ctx.page(pageNumber));
        changes = diff.changed.map((c) => ({ before: c.before, after: c.after, bbox: runBox(c.run) }));
        await scratch.destroy();
      } catch {
        /* an orphan that will not render is still reported, without its text */
      }
      findings.push({
        title: `Superseded page content left in the file (object ${orphan.num})`,
        detail: `Object ${orphan.num} is a page content stream that nothing in the document references any more. ${
          changes.length
            ? `Read against page ${pageNumber}, it shows ${changes.map((c) => `“${c.before}” where the page now shows “${c.after}”`).join('; ')}.`
            : recoveredText
              ? `It still draws: “${recoveredText.slice(0, 160)}${recoveredText.length > 160 ? '…' : ''}”.`
              : 'Its text could not be rendered.'
        }`,
        page: pageNumber,
        ...(changes[0] ? { bbox: changes[0].bbox } : {}),
        evidence: { object: orphan.num, orphanText: recoveredText.slice(0, 500), differences: changes.length },
        ...(changes[0]
          ? { recovered: { page: pageNumber, before: changes[0].before, after: changes[0].after, fromRevision: ctx.last, toRevision: ctx.last } }
          : {}),
      });
    }
    return result('D09_orphan_content', findings);
  },
};
