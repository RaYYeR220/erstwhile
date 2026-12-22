import { analyze, calibrationFor, type LedgerExtraction } from '@erstwhile/engine';
import { nodeRenderBackend } from '@erstwhile/engine/node';
import { MAX_UPLOAD_BYTES } from '@/lib/server/config';
import { allow, bad, tooMany } from '@/lib/server/limit';

export const maxDuration = 60;

/**
 * Examines an uploaded PDF on the server. For integrations (loan pipelines,
 * agents); the web workbench runs the same engine in the browser instead.
 */
export async function POST(req: Request) {
  if (!allow(req, 'analyze', 20)) return tooMany();
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return bad('Send the PDF as multipart field "file".');
  if (file.size > MAX_UPLOAD_BYTES) return bad('PDF exceeds 25 MB.', 413);
  let ledger: LedgerExtraction | undefined;
  const ledgerField = form?.get('ledger');
  if (typeof ledgerField === 'string' && ledgerField.length < 1_000_000) {
    try {
      ledger = JSON.parse(ledgerField) as LedgerExtraction;
    } catch {
      return bad('ledger is not valid JSON.');
    }
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await analyze(bytes, {
    calibration: calibrationFor(ledger ? 'model' : 'layout'),
    renderBackend: nodeRenderBackend,
    ...(ledger ? { ledger } : {}),
  });
  return Response.json(result);
}
