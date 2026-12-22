import { ADAPTION_EXTRACT_MODEL, ADAPTION_MODEL, MAX_EXTRACT_CHARS, adaptionProvider, extractFromText } from '@erstwhile/ai';
import { adaptionKey } from '@/lib/server/config';
import { allow, bad, tooMany } from '@/lib/server/limit';

export const maxDuration = 120;

/** Transcribes a ledger from a text layer the browser has already formatted and masked. */
export async function POST(req: Request) {
  if (!allow(req, 'model', 12)) return tooMany();
  const key = adaptionKey();
  if (!key) return bad('Model access is not configured on this deployment.', 503);
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  if (!body || typeof body.text !== 'string' || body.text.length === 0) return bad('Send { text }.');
  if (body.text.length > MAX_EXTRACT_CHARS) return bad('Text layer too large.', 413);
  try {
    const { ledger, audit } = await extractFromText(body.text, adaptionProvider(key, ADAPTION_EXTRACT_MODEL, undefined, 55_000, 2), adaptionProvider(key, ADAPTION_MODEL, undefined, 55_000, 1));
    return Response.json({ ledger, audit });
  } catch (err) {
    return bad(`The model could not read this ledger: ${(err as Error).message.slice(0, 160)}`, 502);
  }
}
