import { canonicalJson } from '../util/canonical';
import { sha256Hex } from '../util/hash';

export type CustodyAction = 'intake' | 'analysis' | 'ai-extract' | 'ai-narrate' | 'export' | 'sign';

export interface CustodyEntry {
  seq: number;
  at: string;
  actor: string;
  action: CustodyAction;
  detail: Record<string, string>;
  evidenceSha256: string;
  prev: string | null;
  hash: string;
}

/**
 * Append-only, hash-chained log of everything done to one piece of evidence.
 * Each entry commits to the previous entry's hash, so editing or removing any
 * entry breaks every hash after it.
 */
export class CustodyLog {
  readonly entries: CustodyEntry[];

  constructor(
    readonly evidenceSha256: string,
    entries: CustodyEntry[] = [],
    private readonly now: () => Date = () => new Date(),
  ) {
    this.entries = [...entries];
  }

  async append(input: { actor: string; action: CustodyAction; detail?: Record<string, string> }): Promise<CustodyEntry> {
    const prev = this.entries[this.entries.length - 1]?.hash ?? null;
    const body = {
      seq: this.entries.length,
      at: this.now().toISOString(),
      actor: input.actor,
      action: input.action,
      detail: input.detail ?? {},
      evidenceSha256: this.evidenceSha256,
      prev,
    };
    const entry: CustodyEntry = { ...body, hash: await entryHash(body) };
    this.entries.push(entry);
    return entry;
  }
}

export function entryHash(body: Omit<CustodyEntry, 'hash'>): Promise<string> {
  return sha256Hex(canonicalJson(body));
}

export async function verifyChain(entries: CustodyEntry[]): Promise<{ ok: boolean; brokenAt?: number }> {
  let prev: string | null = null;
  for (let i = 0; i < entries.length; i++) {
    const { hash, ...body } = entries[i]!;
    if (body.seq !== i || body.prev !== prev || (await entryHash(body)) !== hash) return { ok: false, brokenAt: i };
    prev = hash;
  }
  return { ok: true };
}
