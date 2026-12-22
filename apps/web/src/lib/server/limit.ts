import 'server-only';

const buckets = new Map<string, { tokens: number; at: number }>();

/**
 * Per-client token bucket (per server instance). Keeps one visitor from
 * exhausting the model budget or CPU; not a substitute for platform limits.
 */
export function allow(req: Request, scope: string, perMinute: number): boolean {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'local';
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 10_000) buckets.clear();
  return true;
}

export function tooMany(): Response {
  return Response.json({ error: 'Too many requests, try again in a minute.' }, { status: 429 });
}

export function bad(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}
