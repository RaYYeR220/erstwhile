import { keyIdFor } from '@erstwhile/engine';
import { publicKey } from '@/lib/server/config';

/** The public key that verifies this deployment's report seals. */
export async function GET() {
  const pub = await publicKey();
  if (!pub) return Response.json({ error: 'Sealing is not configured on this deployment.' }, { status: 503 });
  const keyId = await keyIdFor(new Uint8Array(pub.match(/../g)!.map((h) => parseInt(h, 16))));
  return Response.json({ algorithm: 'Ed25519', publicKey: pub, keyId });
}
