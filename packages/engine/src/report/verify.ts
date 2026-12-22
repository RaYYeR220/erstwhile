import { PDFDocument, PDFName, PDFDict, PDFArray, decodePDFRawStream } from 'pdf-lib';
import { verifyChain } from '../custody/chain';
import { parsePdf } from '../bytes/revisions';
import { sha256Hex } from '../util/hash';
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

export interface ReportVerification {
  report: ReportDocument;
  custody: { ok: boolean; brokenAt?: number };
  seal: { ok: boolean; reason?: string };
  /** The PDF must be a single, unedited revision… */
  revisions: number;
  /** …and byte-for-byte the document the sealed JSON renders to. */
  rendering: 'match' | 'differs';
  ok: boolean;
}

/**
 * Verifies a report PDF end to end. The seal covers the attached JSON; the PDF
 * is accepted only if it is exactly the file that JSON renders to. Rendering is
 * deterministic (fonts, dates and attachment all derive from the report), so
 * any added annotation, image, page or byte makes the comparison fail.
 */
export async function verifyReportPdf(pdf: Uint8Array, publicKeyHex: string | undefined): Promise<ReportVerification> {
  const report = await extractAttachedReport(pdf);
  const custody = await verifyChain(report.custody ?? []);
  const seal = !report.seal ? { ok: false, reason: 'unsealed' } : !publicKeyHex ? { ok: false, reason: 'no-public-key' } : await verifySeal(report, publicKeyHex);
  const revisions = (await parsePdf(pdf)).revisions.length;
  const [given, expected] = await Promise.all([sha256Hex(pdf), renderReportPdf(report).then(sha256Hex)]);
  const rendering = given === expected ? 'match' : 'differs';
  return { report, custody, seal, revisions, rendering, ok: custody.ok && seal.ok && revisions === 1 && rendering === 'match' };
}
