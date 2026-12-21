import { describe, expect, it } from 'vitest';
import { CustodyLog, verifyChain } from '../src/custody/chain';
import { buildReport, publicKeyFor, reportDigest, signDigest, verifySeal } from '../src/report/model';
import { validateNarrative } from '../src/report/validate';
import type { AnalysisResult, Finding } from '../src/types';

const findings: Finding[] = [
  { id: 'F1', detector: 'D01_incremental_updates', title: 'Revision 1 rewrote document content', detail: 'An update appended at bytes 1714–3214.', evidence: { revision: 1 } },
  { id: 'F2', detector: 'D02_revision_text_diff', title: 'Revision 1 changed “32,000.00” to “82,000.00”', detail: 'x', evidence: { before: '32,000.00', after: '82,000.00' },
    recovered: { page: 1, before: '32,000.00', after: '82,000.00', fromRevision: 0, toRevision: 1 } },
];

describe('narrative validator', () => {
  it('accepts cited sentences grounded in their findings', () => {
    expect(validateNarrative('Revision 1 replaced 32,000.00 with 82,000.00 [F2]. The update was appended to the original file [F1].', findings).ok).toBe(true);
  });
  it('rejects categorical, uncited, unknown and unsupported claims', () => {
    const reasons = (t: string) => validateNarrative(t, findings).errors.map((e) => e.reason);
    expect(reasons('The document is forged [F1].')).toContain('categorical-term');
    expect(reasons('The balance was changed.')).toContain('uncited');
    expect(reasons('The amount changed [F9].')).toContain('unknown-finding');
    expect(reasons('The amount 99,000 appears [F2].')).toContain('unsupported-number');
    expect(reasons('This provides strong support for the proposition that it was altered [F1].')).toContain('states-conclusion');
  });
});

describe('custody chain', () => {
  it('detects any edited entry', async () => {
    const log = new CustodyLog('ab'.repeat(32));
    await log.append({ actor: 'examiner', action: 'intake', detail: { fileName: 'a.pdf' } });
    await log.append({ actor: 'erstwhile', action: 'analysis' });
    await log.append({ actor: 'erstwhile', action: 'export' });
    expect(await verifyChain(log.entries)).toEqual({ ok: true });
    const tampered = structuredClone(log.entries);
    tampered[1]!.detail = { note: 'changed' };
    expect(await verifyChain(tampered)).toEqual({ ok: false, brokenAt: 1 });
  });
});

describe('report seal', () => {
  it('verifies an untouched report and rejects an edited one', async () => {
    const analysis: AnalysisResult = { engineVersion: '0.1.0', file: { sha256: 'cd'.repeat(32), bytes: 3214, pages: 1 }, truncated: false, revisions: [], detectors: [], findings, evaluation: null };
    const report = await buildReport({ analysis, fileName: 'statement.pdf', issuedAt: new Date('2026-12-22T00:00:00Z') });
    const key = '1f'.repeat(32);
    const digest = await reportDigest(report);
    const { signature, keyId } = await signDigest(digest, key);
    report.seal = { algorithm: 'Ed25519', keyId, digest, signature };
    const pub = await publicKeyFor(key);
    expect(await verifySeal(report, pub)).toEqual({ ok: true });
    report.findings[1]!.recovered!.before = '62,000.00';
    expect(await verifySeal(report, pub)).toEqual({ ok: false, reason: 'content-changed' });
  });
});
