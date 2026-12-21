import { PDFDocument, PDFName, PDFDict, PDFArray, decodePDFRawStream } from 'pdf-lib';
import { verifyChain } from '../custody/chain';
import { parsePdf } from '../bytes/revisions';
import { openPdf } from '../pdf/view';
import { verifySeal, type ReportDocument } from './model';
import { renderReportPdf } from './pdf';

export const ATTACHMENT_NAME = 'erstwhile-report.json';

/** Reads the sealed JSON that every report PDF carries as an attachment. */
export async function extractAttachedReport(pdf: Uint8Array): Promise<ReportDocument> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const names = doc.catalog.lookup(PDFName.of('Names'), PDFDict);
  const files = names.lookup(PDFName.of('EmbeddedFiles'), PDFDict).lookup(PDFName.of('Names'), PDFArray);
  for (let i = 0; i + 1 < files.size(); i += 2) {
    const spec = files.lookup(i + 1, PDFDict);
    const ef = spec.lookup(PDFName.of('EF'), PDFDict);
    const stream = ef.lookup(PDFName.of('F')) as Parameters<typeof decodePDFRawStream>[0];
    return JSON.parse(new TextDecoder().decode(decodePDFRawStream(stream).decode())) as ReportDocument;
  }
  throw new Error('No machine-readable report is attached to this PDF');
}

async function pageTexts(pdf: Uint8Array): Promise<string[]> {
  const view = await openPdf(pdf);
  try {
    const out: string[] = [];
    for (let n = 1; n <= view.pageCount; n++) out.push((await view.page(n)).runs.map((r) => r.str).join(' '));
    return out;
  } finally {
    await view.destroy();
  }
}

export interface ReportVerification {
  report: ReportDocument;
  custody: { ok: boolean; brokenAt?: number };
  seal: { ok: boolean; reason?: string };
  /** The PDF must be a single, unedited revision… */
  revisions: number;
  /** …whose visible text is exactly what the sealed JSON renders to. */
  rendering: 'match' | 'differs';
  ok: boolean;
}

/**
 * Verifies a report PDF end to end. The seal covers the attached JSON; the PDF
 * is accepted only if it has never been incrementally edited and its visible
 * text is identical to a fresh rendering of that sealed JSON.
 */
export async function verifyReportPdf(pdf: Uint8Array, publicKeyHex: string | undefined): Promise<ReportVerification> {
  const report = await extractAttachedReport(pdf);
  const custody = await verifyChain(report.custody ?? []);
  const seal = !report.seal ? { ok: false, reason: 'unsealed' } : !publicKeyHex ? { ok: false, reason: 'no-public-key' } : await verifySeal(report, publicKeyHex);
  const revisions = (await parsePdf(pdf)).revisions.length;
  const [given, expected] = await Promise.all([pageTexts(pdf), pageTexts(await renderReportPdf(report))]);
  const rendering = given.length === expected.length && given.every((t, i) => t === expected[i]) ? 'match' : 'differs';
  return { report, custody, seal, revisions, rendering, ok: custody.ok && seal.ok && revisions === 1 && rendering === 'match' };
}
