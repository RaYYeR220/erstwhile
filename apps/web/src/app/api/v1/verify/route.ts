import { sha256Hex, verifyChain, verifyReportPdf, verifySeal, type ReportDocument } from '@erstwhile/engine';
import { MAX_UPLOAD_BYTES, publicKey } from '@/lib/server/config';
import { allow, bad, tooMany } from '@/lib/server/limit';

export const maxDuration = 60;

/** Verifies a report (PDF or JSON) and, optionally, that it describes a given evidence file. */
export async function POST(req: Request) {
  if (!allow(req, 'verify', 30)) return tooMany();
  const form = await req.formData().catch(() => null);
  const report = form?.get('report');
  const evidence = form?.get('evidence');
  if (!(report instanceof File)) return bad('Send the report as multipart field "report".');
  if (report.size > MAX_UPLOAD_BYTES || (evidence instanceof File && evidence.size > MAX_UPLOAD_BYTES)) return bad('Upload too large.', 413);
  const key = (await publicKey()) ?? undefined;
  const bytes = new Uint8Array(await report.arrayBuffer());
  let result: Record<string, unknown>;
  let doc: ReportDocument;
  if (report.name.toLowerCase().endsWith('.json')) {
    doc = JSON.parse(new TextDecoder().decode(bytes)) as ReportDocument;
    const custody = await verifyChain(doc.custody ?? []);
    const seal = !doc.seal ? { ok: false, reason: 'unsealed' } : !key ? { ok: false, reason: 'no-public-key' } : await verifySeal(doc, key);
    result = { custody, seal, ok: custody.ok && seal.ok };
  } else {
    try {
      const v = await verifyReportPdf(bytes, key);
      doc = v.report;
      result = { custody: v.custody, seal: v.seal, revisions: v.revisions, rendering: v.rendering, ok: v.ok };
    } catch (err) {
      return bad(`Not an Erstwhile report: ${(err as Error).message.slice(0, 120)}`, 422);
    }
  }
  if (evidence instanceof File) {
    const match = (await sha256Hex(new Uint8Array(await evidence.arrayBuffer()))) === doc.evidence?.sha256;
    result.evidence = match ? 'match' : 'different';
    result.ok = result.ok === true && match;
  }
  return Response.json({ reportId: doc.reportId, issuedAt: doc.issuedAt, evaluation: doc.evaluation?.phrase ?? null, ...result });
}
