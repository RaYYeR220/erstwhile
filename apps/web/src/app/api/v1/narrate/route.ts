import type { Evaluation, Finding } from '@erstwhile/engine';
import { ADAPTION_MODEL, adaptionProvider, draftNarrative } from '@erstwhile/ai';
import { adaptionKey } from '@/lib/server/config';
import { allow, bad, tooMany } from '@/lib/server/limit';

export const maxDuration = 90;

/** Drafts the cited narrative from findings the browser has already masked. Every draft is validated before it is returned. */
export async function POST(req: Request) {
  if (!allow(req, 'model', 12)) return tooMany();
  const key = adaptionKey();
  if (!key) return bad('Model access is not configured on this deployment.', 503);
  const raw = await req.text();
  if (raw.length > 500_000) return bad('Request too large.', 413);
  let body: { findings?: Finding[]; evaluation?: Evaluation | null };
  try {
    body = JSON.parse(raw);
  } catch {
    return bad('Send JSON.');
  }
  if (!Array.isArray(body.findings) || body.findings.length > 200) return bad('Send { findings, evaluation }.');
  const draft = await draftNarrative(body.findings, body.evaluation ?? null, adaptionProvider(key, ADAPTION_MODEL, undefined, 60_000, 3));
  return Response.json({ text: draft.text, ok: draft.ok, attempts: draft.attempts, audits: draft.audits, errors: draft.lastCheck?.errors ?? [] });
}
