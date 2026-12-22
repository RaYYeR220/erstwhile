import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { buildLayout, parsePdf } from '@erstwhile/engine';
import { adaptionProvider, extractLedger } from '@erstwhile/ai';
import { createContext } from '../../packages/engine/src/detectors/context';
import { CORPUS_DIR } from './corpus';
const key = /^ADAPTION_API_KEY=(.*)$/m.exec(await readFile(`${homedir()}/.config/erstwhile/secrets.env`, 'utf8'))![1]!.trim();
const cache = new URL('../.cache/ledgers/', import.meta.url);
for (const f of (await readdir(cache)).slice(0, 2)) {
  const ref = JSON.parse(await readFile(new URL(f, cache), 'utf8'));
  const bytes = new Uint8Array(await readFile(CORPUS_DIR + ref.id + '.pdf'));
  const parsed = await parsePdf(bytes);
  const ctx = createContext(bytes, parsed, 40);
  ctx.pages = Array.from({ length: (await ctx.open(ctx.last)).pageCount }, (_, i) => i + 1);
  const layout = await buildLayout(ctx);
  await ctx.dispose();
  for (const model of ['gemma-4-26b-a4b-it', 'qwen4-35b-a3b']) {
    try {
      const { ledger, audit } = await extractLedger(layout.lines, adaptionProvider(key, model, undefined, 120_000));
      const same = (k: 'debit' | 'credit' | 'balance') => ledger.rows.filter((r, i) => r[k] === ref.ledger.rows[i]?.[k]).length;
      console.log(ref.id, model, `${audit.latencyMs} ms`, `rows ${ledger.rows.length}/${ref.ledger.rows.length}`, `balance-match ${same('balance')}`, `totals ${ledger.totals.length}/${ref.ledger.totals.length}`, 'ref ms', ref.audit.latencyMs);
    } catch (e) { console.log(ref.id, model, 'ERR', (e as Error).message); }
  }
}
