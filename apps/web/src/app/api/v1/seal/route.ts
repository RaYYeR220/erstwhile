import type { LedgerExtraction, ReportDocument } from '@erstwhile/engine';
import { MAX_UPLOAD_BYTES, publicOrigin, signingKey } from '@/lib/server/config';
import { allow, bad, tooMany } from '@/lib/server/limit';
import { SealRefused, sealReport } from '@/lib/server/seal';

export const maxDuration = 60;

/**
 * Seals a report by re-examining the evidence. The file is read into memory,
 * analysed and discarded; nothing is stored.
 */
export async function POST(req: Request) {
  if (!allow(req, 'seal', 10)) return tooMany();
  const key = signingKey();
  if (!key) return bad('Sealing is not configured on this deployment.', 503);
  const form = await req.formData().catch(() => null);
  const evidence = form?.get('evidence');
  const reportField = form?.get('report');
  const ledgerField = form?.get('ledger');
  if (!(evidence instanceof File) || typeof reportField !== 'string') return bad('Send multipart fields "evidence" (PDF) and "report" (JSON).');
  if (evidence.size > MAX_UPLOAD_BYTES || reportField.length > 4_000_000 || (typeof ledgerField === 'string' && ledgerField.length > 2_000_000)) return bad('Upload too large.', 413);
  let draft: ReportDocument;
  let ledger: LedgerExtraction | null = null;
  try {
    draft = JSON.parse(reportField) as ReportDocument;
    if (typeof ledgerField === 'string' && ledgerField) ledger = JSON.parse(ledgerField) as LedgerExtraction;
  } catch {
    return bad('report or ledger is not valid JSON.');
  }
  const origin = publicOrigin();
  try {
    const sealed = await sealReport({ evidence: new Uint8Array(await evidence.arrayBuffer()), draft, ledger, signingKey: key, verifyUrl: `${origin}/verify` });
    return Response.json({ report: sealed });
  } catch (err) {
    if (err instanceof SealRefused) return Response.json({ error: err.message, details: err.details ?? null }, { status: 422 });
    throw err;
  }
}
