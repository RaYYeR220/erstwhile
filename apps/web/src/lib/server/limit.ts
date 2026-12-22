import 'server-only';

const MAX_BUCKETS = 10_000;
const buckets = new Map<string, { tokens: number; at: number }>();

/**
 * The client address as the platform saw it. On Vercel `x-vercel-forwarded-for`
 * is set by the edge and cannot be supplied by the client; elsewhere the
 * right-most `x-forwarded-for` entry is the one appended by the nearest proxy.
 */
function clientAddress(req: Request): string {
  const vercel = req.headers.get('x-vercel-forwarded-for');
  if (vercel) return vercel.split(',')[0]!.trim();
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',').pop()!.trim();
  return 'local';
}

/** Per-client token bucket (per server instance); not a substitute for platform limits. */
export function allow(req: Request, scope: string, perMinute: number): boolean {
  const key = `${scope}:${clientAddress(req)}`;
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  buckets.delete(key);
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  // Maps iterate in insertion order and every touch re-inserts, so the oldest buckets go first.
  while (buckets.size > MAX_BUCKETS) buckets.delete(buckets.keys().next().value!);
  return true;
}

export function tooMany(): Response {
  return Response.json({ error: 'Too many requests, try again in a minute.' }, { status: 429 });
}

export function bad(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}
