import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { buildLayout, parsePdf, sha256Hex, type LedgerExtraction } from '@erstwhile/engine';
import { createContext } from '../../packages/engine/src/detectors/context';
import { ADAPTION_EXTRACT_MODEL, ADAPTION_MODEL, adaptionProvider, extractFromText, formatLines, type CallAudit } from '@erstwhile/ai';
import { CORPUS_DIR, loadLabels } from './corpus';

/** Extracts a ledger for every corpus document with the hosted model and caches it by file hash. */
export const CACHE = new URL('../.cache/ledgers-v2/', import.meta.url);

export async function cachedLedger(sha: string): Promise<LedgerExtraction | null> {
  try {
    return (JSON.parse(await readFile(new URL(`${sha}.json`, CACHE), 'utf8')) as { ledger: LedgerExtraction }).ledger;
  } catch {
    return null;
  }
}

async function apiKey(): Promise<string> {
  if (process.env.ADAPTION_API_KEY) return process.env.ADAPTION_API_KEY;
  const m = /^ADAPTION_API_KEY=(.*)$/m.exec(await readFile(`${homedir()}/.config/erstwhile/secrets.env`, 'utf8'));
  if (!m) throw new Error('ADAPTION_API_KEY missing');
  return m[1]!.trim();
}

if (import.meta.url === `file:///${process.argv[1]!.replace(/\\/g, '/')}` || process.argv[1]!.endsWith('extract.ts')) {
  await mkdir(CACHE, { recursive: true });
  const provider = adaptionProvider(await apiKey(), ADAPTION_EXTRACT_MODEL, undefined, 120_000, 7);
  const fallback = adaptionProvider(await apiKey(), ADAPTION_MODEL, undefined, 150_000, 5);
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
  const limit = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? Infinity);
  const labels = (await loadLabels()).filter((l) => !only || only.includes(l.id)).slice(0, limit);
  let done = 0, cached = 0, failed = 0, tokensMs = 0;
  const audits: CallAudit[] = [];
  const queue = [...labels];
  const started = Date.now();
  await Promise.all(Array.from({ length: Number(process.env.CONCURRENCY ?? 2) }, async () => {
    for (let l = queue.shift(); l; l = queue.shift()) {
      const bytes = new Uint8Array(await readFile(CORPUS_DIR + l.file));
      const sha = await sha256Hex(bytes);
      if (await cachedLedger(sha)) { cached++; continue; }
      try {
        const parsed = await parsePdf(bytes);
        const ctx = createContext(bytes, parsed, 40);
        ctx.pages = Array.from({ length: Math.min(40, (await ctx.open(ctx.last)).pageCount) }, (_, i) => i + 1);
        const layout = await buildLayout(ctx);
        await ctx.dispose();
        const { text, truncated } = formatLines(layout.lines);
        const { ledger, audit } = await extractFromText(text, provider, fallback);
        audits.push(audit);
        tokensMs += audit.latencyMs;
        await writeFile(new URL(`${sha}.json`, CACHE), JSON.stringify({ id: l.id, ledger, audit, truncated }));
        done++;
      } catch (err) {
        failed++;
        process.stderr.write(`${l.id}: ${(err as Error).message}\n`);
      }
      if ((done + failed) % 25 === 0) process.stderr.write(`${done} extracted, ${cached} cached, ${failed} failed, ${((Date.now() - started) / 1000).toFixed(0)} s\n`);
    }
  }));
  process.stderr.write(`done: ${done} extracted, ${cached} cached, ${failed} failed in ${((Date.now() - started) / 1000).toFixed(0)} s; mean model latency ${(tokensMs / Math.max(1, audits.length)).toFixed(0)} ms\n`);
}
