import { describe, expect, it } from 'vitest';
import type { Finding } from '@erstwhile/engine';
import { Masker, maskLines } from '../src/mask';
import { draftNarrative } from '../src/narrate';
import { openAiCompatible, type Provider } from '../src/provider';

const findings: Finding[] = [
  { id: 'F1', detector: 'D02_revision_text_diff', title: 'Revision 1 changed “32,000.00” to “82,000.00”', detail: 'On page 1 the value changed.', evidence: { before: '32,000.00', after: '82,000.00' } },
];

const scripted = (replies: string[]): Provider & { calls: number } => {
  const p = { id: 'adaption' as const, model: 'test', calls: 0, async complete() {
    const content = replies[Math.min(p.calls++, replies.length - 1)]!;
    return { content, audit: { provider: 'adaption', model: 'test', promptSha256: 'p', responseSha256: 'r', latencyMs: 1 } };
  } };
  return p;
};

describe('masking across passes', () => {
  it('keeps a value masked at extraction masked in text derived from it later', () => {
    const first = new Masker();
    first.line(['Name:', 'Meera', 'Joshi']);
    first.line(['UPI/CR/61149979/rohit@sgbupi']);
    const later = new Masker();
    later.remember(first.map);
    const out = later.text('Running balance breaks at “UPI/CR/61149979/rohit@sgbupi” for Meera Joshi');
    expect(out).not.toMatch(/Meera|Joshi|rohit@sgbupi/);
  });
});

describe('PII masking', () => {
  it('replaces identifiers and keeps amounts and dates', () => {
    const { masked, map } = maskLines([['Name:', 'Ramesh', 'Kumar', 'A/C', '30214567891', 'IFSC', 'SBIN0001234', 'PAN', 'ABCDE1234F'], ['01-11-2026', 'Salary', '82,000.00', 'ramesh@okicici', '9876543210']]);
    expect(masked[0]).toEqual(['Name:', '[PERSON_1]', '[PERSON_2]', 'A/C', '[ACCT_1]', 'IFSC', '[IFSC_1]', 'PAN', '[PAN_1]']);
    expect(masked[1]).toEqual(['01-11-2026', 'Salary', '82,000.00', '[UPI_1]', '[PHONE_1]']);
    expect(map['[ACCT_1]']).toBe('30214567891');
  });
  it('masks Aadhaar numbers split across tokens', () => {
    expect(new Masker().line(['Aadhaar', '1234', '5678', '9012'])).toEqual(['Aadhaar', '[AADHAAR_1]', '', '']);
  });
});

describe('narrative drafting', () => {
  it('retries once after a rejected draft and accepts a valid one', async () => {
    const p = scripted([JSON.stringify({ narrative: 'The statement is forged [F1].' }), JSON.stringify({ narrative: 'Revision 1 replaced 32,000.00 with 82,000.00 [F1].' })]);
    const d = await draftNarrative(findings, null, p);
    expect(d).toMatchObject({ ok: true, attempts: 2, text: 'Revision 1 replaced 32,000.00 with 82,000.00 [F1].' });
  });
  it('ships no narrative after two rejected drafts', async () => {
    const d = await draftNarrative(findings, null, scripted([JSON.stringify({ narrative: 'It was changed.' })]));
    expect(d).toMatchObject({ ok: false, text: null, attempts: 2 });
  });
});

describe('provider', () => {
  it('fails closed on timeout', async () => {
    const hang: typeof fetch = (_u, init) => new Promise((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    const p = openAiCompatible({ id: 'adaption', baseUrl: 'http://x', model: 'm', timeoutMs: 50, fetchImpl: hang });
    await expect(p.complete({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow();
  });
});

describe('masking inside tokens and free text', () => {
  it('finds identifiers glued to labels and masks learned names elsewhere', () => {
    const m = new Masker();
    expect(m.line(['A/C:30214567891', 'XXXXXXXX4417', 'UPI/ramesh@okicici/rent'])).toEqual(['A/C:[ACCT_1]', '[ACCT_2]', 'UPI/[UPI_1]/rent']);
    m.line(['Account', 'holder:', 'Meera', 'Joshi']);
    expect(m.text('Transfer from Meera Joshi, ref 998877665544, amount 82,000.00 on 01-11-2026')).toMatch(/^Transfer from \[PERSON_1\] \[PERSON_2\], ref \[(ACCT|AADHAAR)_\d\], amount 82,000\.00 on 01-11-2026$/);
  });
  it('leaves amounts and dates intact', () => {
    expect(new Masker().text('Balance 1,23,400.00 and 94400.00 on 30-11-2026')).toBe('Balance 1,23,400.00 and 94400.00 on 30-11-2026');
  });
});

describe('masking resists separator tricks', () => {
  it('masks Aadhaar written with unicode spaces or no spaces', () => {
    const m = new Masker();
    expect(m.text('UID 1234\u00a05678\u20099012')).toBe('UID [AADHAAR_1]');
    expect(m.text('UID 432156789012')).toMatch(/\[(AADHAAR|ACCT)_\d\]/);
  });
});
