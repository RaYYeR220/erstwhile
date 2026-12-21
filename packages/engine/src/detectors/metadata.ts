import { infoAt, parsePdfDate, parseXmp } from '../bytes/info';
import { result, type Detector, type DraftFinding } from './context';

const MINUTE = 60_000;

function normaliseProducer(s: string | undefined): string {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseIsoish(s: string | undefined): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const metadataConsistency: Detector = {
  id: 'D07_metadata_consistency',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    const first = await infoAt(ctx.parsed, 0);
    const final = ctx.last === 0 ? first : await infoAt(ctx.parsed, ctx.last);
    const created = parsePdfDate(final.CreationDate);
    const modified = parsePdfDate(final.ModDate);

    if (created && modified && modified.getTime() < created.getTime() - MINUTE) {
      findings.push({
        title: 'Modification date precedes creation date',
        detail: `The document claims it was modified on ${modified.toISOString()} but created on ${created.toISOString()}.`,
        evidence: { creationDate: final.CreationDate ?? null, modDate: final.ModDate ?? null },
      });
    }

    if (ctx.last > 0 && first.CreationDate && final.CreationDate && first.CreationDate !== final.CreationDate) {
      findings.push({
        title: 'Creation date was rewritten by a later revision',
        detail: `Revision 0 records creation at ${first.CreationDate}; the latest revision records ${final.CreationDate}. A creation date is set once by the producing program.`,
        evidence: { creationDateRevision0: first.CreationDate, creationDateLatest: final.CreationDate },
      });
    }

    const view = await ctx.open(ctx.last);
    const xmp = parseXmp(view.xmp);
    if (xmp) {
      if (xmp.producer && final.Producer && normaliseProducer(xmp.producer) !== normaliseProducer(final.Producer)) {
        findings.push({
          title: 'Document information and XMP name different producers',
          detail: `The information dictionary says ${JSON.stringify(final.Producer)}; the XMP packet says ${JSON.stringify(xmp.producer)}. Editors often update one and not the other.`,
          evidence: { infoProducer: final.Producer, xmpProducer: xmp.producer },
        });
      }
      const xmpModify = parseIsoish(xmp.modifyDate);
      if (xmpModify && modified && Math.abs(xmpModify.getTime() - modified.getTime()) > 2 * MINUTE) {
        findings.push({
          title: 'Document information and XMP disagree on the modification time',
          detail: `ModDate is ${modified.toISOString()} but xmp:ModifyDate is ${xmpModify.toISOString()}.`,
          evidence: { infoModDate: final.ModDate ?? null, xmpModifyDate: xmp.modifyDate ?? null },
        });
      }
      const edits = xmp.history.filter((h) => /saved|edited|modified|converted|derived/i.test(h.action));
      if (edits.length > 0) {
        findings.push({
          title: `XMP history records ${edits.length} save/edit event(s)`,
          detail: `The embedded edit history lists ${edits.map((h) => `${h.action}${h.softwareAgent ? ` by ${h.softwareAgent}` : ''}${h.when ? ` at ${h.when}` : ''}`).join('; ')}.`,
          evidence: { historyEvents: edits.length, agents: [...new Set(edits.map((h) => h.softwareAgent).filter(Boolean))].join('; ') || null },
        });
      }
    }
    return result('D07_metadata_consistency', findings);
  },
};
