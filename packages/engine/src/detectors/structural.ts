import { infoAt } from '../bytes/info';
import { dictGet, isDict, isName, isRef, numberOf, type PdfDict, type PdfValue } from '../bytes/lexer';
import type { PageView } from '../pdf/view';
import type { TextRun, UpdateKind } from '../types';
import { MAX_COMPARED_REVISIONS, result, type Detector, type DetectorContext, type DraftFinding } from './context';
import { runBox, visibleRuns } from './visibility';

const BENIGN_KINDS: ReadonlySet<UpdateKind> = new Set(['annotation', 'form-field', 'signature', 'metadata']);

export const incrementalUpdates: Detector = {
  id: 'D01_incremental_updates',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    for (const rev of ctx.parsed.revisions.slice(1)) {
      const material = rev.updateKinds.filter((k) => !BENIGN_KINDS.has(k));
      if (material.length === 0) continue;
      findings.push({
        title: `Revision ${rev.index} rewrote document content`,
        detail: `An update appended at bytes ${rev.byteStart}–${rev.byteEnd} redefines ${rev.objects.length} object(s) and is classified as ${rev.updateKinds.join(', ')}. Earlier bytes are left in place, so the prior state can be reconstructed.`,
        evidence: {
          revision: rev.index,
          kinds: rev.updateKinds.join(','),
          objectsRedefined: rev.objects.length,
          byteStart: rev.byteStart,
          byteEnd: rev.byteEnd,
          revisionSha256: rev.sha256,
        },
      });
    }
    return result('D01_incremental_updates', findings);
  },
};

interface Slot {
  run: TextRun;
  used: boolean;
}

function sameSlot(a: TextRun, b: TextRun): boolean {
  const tol = Math.max(1.5, 0.15 * a.size);
  const leftAligned = Math.abs(a.x - b.x) < tol;
  const rightAligned = Math.abs(a.x + a.w - (b.x + b.w)) < tol;
  return Math.abs(a.baseline - b.baseline) < Math.max(1, 0.12 * a.size) && (leftAligned || rightAligned);
}

export interface TextChange {
  page: number;
  before: string;
  after: string;
  run: TextRun;
}

/** Visible text that differs between two renderings of the same page, paired by position. */
export function diffVisibleText(prev: PageView, cur: PageView): { changed: TextChange[]; added: TextRun[]; removed: TextRun[] } {
  const before: Slot[] = visibleRuns(prev).map((run) => ({ run, used: false }));
  const after: Slot[] = visibleRuns(cur).map((run) => ({ run, used: false }));
  for (const a of after) {
    const exact = before.find((b) => !b.used && b.run.str === a.run.str && sameSlot(b.run, a.run));
    if (exact) {
      exact.used = true;
      a.used = true;
    }
  }
  const changed: TextChange[] = [];
  for (const a of after) {
    if (a.used) continue;
    const slot = before.find((b) => !b.used && sameSlot(b.run, a.run));
    if (slot) {
      slot.used = true;
      a.used = true;
      changed.push({ page: cur.number, before: slot.run.str, after: a.run.str, run: a.run });
    }
  }
  return {
    changed,
    added: after.filter((a) => !a.used).map((a) => a.run),
    removed: before.filter((b) => !b.used).map((b) => b.run),
  };
}

export const revisionTextDiff: Detector = {
  id: 'D02_revision_text_diff',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    const compared = ctx.parsed.revisions.slice(1).slice(-MAX_COMPARED_REVISIONS);
    for (const rev of compared) {
      if (rev.updateKinds.every((k) => BENIGN_KINDS.has(k))) continue;
      const prevView = await ctx.open(rev.index - 1);
      const curView = await ctx.open(rev.index);
      const pages = ctx.pages.filter((p) => p <= Math.min(prevView.pageCount, curView.pageCount));
      for (const n of pages) {
        const diff = diffVisibleText(await prevView.page(n), await curView.page(n));
        for (const c of diff.changed) {
          findings.push({
            title: `Revision ${rev.index} changed “${c.before}” to “${c.after}”`,
            detail: `On page ${n}, the value printed in revision ${rev.index - 1} at this position was “${c.before}”. Revision ${rev.index} shows “${c.after}” in the same place.`,
            page: n,
            bbox: runBox(c.run),
            evidence: { revision: rev.index, before: c.before, after: c.after },
            recovered: { page: n, before: c.before, after: c.after, fromRevision: rev.index - 1, toRevision: rev.index },
          });
        }
        if (diff.added.length + diff.removed.length > 0 && diff.changed.length === 0) {
          findings.push({
            title: `Revision ${rev.index} added or removed text on page ${n}`,
            detail: `${diff.added.length} token(s) appeared and ${diff.removed.length} disappeared between revisions ${rev.index - 1} and ${rev.index}.`,
            page: n,
            evidence: {
              revision: rev.index,
              added: diff.added.slice(0, 12).map((r) => r.str).join(' '),
              removed: diff.removed.slice(0, 12).map((r) => r.str).join(' '),
            },
          });
        }
      }
      if (prevView.pageCount !== curView.pageCount) {
        findings.push({
          title: `Revision ${rev.index} changed the page count`,
          detail: `Revision ${rev.index - 1} has ${prevView.pageCount} page(s); revision ${rev.index} has ${curView.pageCount}.`,
          evidence: { revision: rev.index, pagesBefore: prevView.pageCount, pagesAfter: curView.pageCount },
        });
      }
    }
    return result('D02_revision_text_diff', findings);
  },
};

interface SignatureFact {
  objectNum: number;
  coveredEnd: number;
  signedRevision: number | null;
  docMdp: number | null;
  subFilter: string | null;
}

async function signatures(ctx: DetectorContext): Promise<SignatureFact[]> {
  const table = ctx.parsed.table(ctx.last);
  const out: SignatureFact[] = [];
  const mdpSig = await docMdpSignature(ctx);
  for (const num of table.numbers()) {
    const obj = await table.get(num);
    if (!obj || !isDict(obj.value)) continue;
    const br = dictGet(obj.value, 'ByteRange');
    if (!Array.isArray(br) || br.length !== 4) continue;
    const [a, b, c, d] = br.map((v) => numberOf(v) ?? -1) as [number, number, number, number];
    if (a !== 0 || b < 0 || c < b || d < 0) continue;
    const end = c + d;
    const rev = ctx.parsed.revisions.find((r) => Math.abs(r.byteEnd - end) <= 2) ?? null;
    out.push({
      objectNum: num,
      coveredEnd: end,
      signedRevision: rev ? rev.index : null,
      docMdp: mdpSig && mdpSig.num === num ? mdpSig.p : null,
      subFilter: isName(dictGet(obj.value, 'SubFilter')) ? (dictGet(obj.value, 'SubFilter') as { name: string }).name : null,
    });
  }
  return out;
}

async function docMdpSignature(ctx: DetectorContext): Promise<{ num: number; p: number } | null> {
  const table = ctx.parsed.table(ctx.last);
  const root = await table.resolveDict(dictGet(ctx.parsed.trailer(ctx.last), 'Root'));
  const perms = await table.resolveDict(dictGet(root, 'Perms'));
  const ref = dictGet(perms, 'DocMDP');
  if (!isRef(ref)) return null;
  const sig = await table.resolveDict(ref);
  const refs = (await table.resolve(dictGet(sig, 'Reference'))) as PdfValue[] | undefined;
  for (const r of Array.isArray(refs) ? refs : []) {
    const rd = await table.resolveDict(r);
    if (!isName(dictGet(rd, 'TransformMethod'), 'DocMDP')) continue;
    const params = await table.resolveDict(dictGet(rd, 'TransformParams'));
    return { num: ref.num, p: numberOf(dictGet(params as PdfDict | undefined, 'P')) ?? 2 };
  }
  return { num: ref.num, p: 2 };
}

function allowedAfter(docMdp: number | null): ReadonlySet<UpdateKind> {
  if (docMdp === 1) return new Set(['metadata']);
  if (docMdp === 2) return new Set(['form-field', 'signature', 'metadata']);
  return BENIGN_KINDS;
}

export const signatureCoverage: Detector = {
  id: 'D08_signature_coverage',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    for (const sig of await signatures(ctx)) {
      if (sig.signedRevision === null) {
        findings.push({
          title: 'Signature byte range does not match any revision boundary',
          detail: `Signature object ${sig.objectNum} covers bytes up to ${sig.coveredEnd}, which is not where any revision of this file ends.`,
          evidence: { signatureObject: sig.objectNum, coveredEnd: sig.coveredEnd, fileLength: ctx.bytes.length },
        });
        continue;
      }
      const allowed = allowedAfter(sig.docMdp);
      const later = ctx.parsed.revisions.filter((r) => r.index > sig.signedRevision!);
      const violating = later.filter((r) => r.updateKinds.some((k) => !allowed.has(k)));
      if (violating.length === 0) continue;
      findings.push({
        title: `Content changed after the document was signed`,
        detail: `The signature in object ${sig.objectNum} covers revision ${sig.signedRevision} only. ${violating.length} later revision(s) (${violating.map((r) => `${r.index}: ${r.updateKinds.join('/')}`).join('; ')}) change what the signature does not protect${sig.docMdp ? `, under a DocMDP P=${sig.docMdp} certification` : ''}.`,
        evidence: {
          signatureObject: sig.objectNum,
          signedRevision: sig.signedRevision,
          laterContentRevisions: violating.length,
          docMdp: sig.docMdp,
          subFilter: sig.subFilter,
        },
      });
    }
    return result('D08_signature_coverage', findings);
  },
};

/** Producer/Creator substrings of tools that edit existing PDFs (rather than produce them from a source). */
export const EDITOR_SIGNATURES: { pattern: RegExp; label: string }[] = [
  { pattern: /ilovepdf/i, label: 'iLovePDF' },
  { pattern: /smallpdf/i, label: 'Smallpdf' },
  { pattern: /sejda/i, label: 'Sejda' },
  { pattern: /pdfescape/i, label: 'PDFescape' },
  { pattern: /pdffiller/i, label: 'pdfFiller' },
  { pattern: /dochub/i, label: 'DocHub' },
  { pattern: /foxit\s+(?:pdf\s+editor|phantompdf)/i, label: 'Foxit PDF Editor' },
  { pattern: /pdf-xchange\s+editor/i, label: 'PDF-XChange Editor' },
  { pattern: /nitro/i, label: 'Nitro' },
  { pattern: /pdfelement|wondershare/i, label: 'Wondershare PDFelement' },
  { pattern: /acrobat\s+pro(?!.*(?:distiller|pdfmaker))/i, label: 'Adobe Acrobat Pro' },
  { pattern: /pypdf/i, label: 'pypdf' },
  { pattern: /pikepdf/i, label: 'pikepdf' },
  { pattern: /\bqpdf\b/i, label: 'qpdf' },
  { pattern: /pdf24/i, label: 'PDF24' },
  { pattern: /canva/i, label: 'Canva' },
];

export function matchEditor(s: string | undefined): string | null {
  if (!s) return null;
  return EDITOR_SIGNATURES.find((e) => e.pattern.test(s))?.label ?? null;
}

export const editorFingerprint: Detector = {
  id: 'D12_editor_fingerprint',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    const first = await infoAt(ctx.parsed, 0);
    let prevProducer = first.Producer;
    for (const rev of ctx.parsed.revisions) {
      const info = rev.index === 0 ? first : await infoAt(ctx.parsed, rev.index);
      const editor = matchEditor(info.Producer) ?? matchEditor(info.Creator);
      // A countersignature or form fill legitimately rewrites the producer; only material updates count.
      const material = rev.updateKinds.some((k) => !BENIGN_KINDS.has(k));
      const changed = rev.index > 0 && material && info.Producer !== undefined && info.Producer !== prevProducer;
      if (editor) {
        findings.push({
          title: `${editor} wrote revision ${rev.index}`,
          detail: `The document information of revision ${rev.index} names ${JSON.stringify(info.Producer ?? info.Creator)}, a tool that edits existing PDFs rather than generating them from source.`,
          evidence: { revision: rev.index, producer: info.Producer ?? null, creator: info.Creator ?? null, editor },
        });
      } else if (changed) {
        findings.push({
          title: `Producer changed in revision ${rev.index}`,
          detail: `Revision ${rev.index} replaced the producer ${JSON.stringify(prevProducer)} with ${JSON.stringify(info.Producer)}.`,
          evidence: { revision: rev.index, producerBefore: prevProducer ?? null, producerAfter: info.Producer ?? null },
        });
      }
      if (info.Producer !== undefined) prevProducer = info.Producer;
    }
    return result('D12_editor_fingerprint', findings);
  },
};
