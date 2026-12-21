import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { analyze, buildLayout } from '@erstwhile/engine';
import { adaptionProvider, draftNarrative, extractLedger } from '../src/index';

const key = process.env.ADAPTION_API_KEY ?? (() => { try { return /^ADAPTION_API_KEY=(.*)$/m.exec(readFileSync(`${homedir()}/.config/erstwhile/secrets.env`, 'utf8'))?.[1]?.trim(); } catch { return undefined; } })();
const fixture = new URL('../../engine/test/spike/whiteout.pdf', import.meta.url);

describe.skipIf(!key || !process.env.ERSTWHILE_LIVE)('live model', () => {
  it('extracts the ledger and drafts a cited narrative', async () => {
    const provider = adaptionProvider(key!);
    let ledgerLines = 0;
    const result = await analyze(new Uint8Array(readFileSync(fixture)), {
      onLayout: async (layout) => {
        const { ledger, audit } = await extractLedger(layout.lines, provider);
        ledgerLines = ledger.rows.length;
        console.log(JSON.stringify(ledger), audit.latencyMs);
        return ledger;
      },
    });
    expect(ledgerLines).toBeGreaterThanOrEqual(3);
    const d = await draftNarrative(result.findings, result.evaluation, provider);
    console.log(d.text, d.attempts, d.lastCheck?.errors);
    expect(d.ok).toBe(true);
  });
});
void buildLayout;
