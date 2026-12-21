import { readFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analyze';
import { CustodyLog } from '../src/custody/chain';
import { buildReport, publicKeyFor, reportDigest, signDigest } from '../src/report/model';
import { renderReportPdf } from '../src/report/pdf';
import { verifyReportPdf } from '../src/report/verify';
import { parsePdf } from '../src/bytes/revisions';

const KEY = '5e'.repeat(32);

async function sealedReportPdf(): Promise<Uint8Array> {
  const bytes = new Uint8Array(readFileSync(new URL('./data/statement-edited.pdf', import.meta.url)));
  const analysis = await analyze(bytes);
  const log = new CustodyLog(analysis.file.sha256, [], () => new Date('2026-12-22T10:00:00Z'));
  await log.append({ actor: 'examiner', action: 'intake' });
  const report = await buildReport({ analysis, fileName: 'statement.pdf', custody: log.entries, issuedAt: new Date('2026-12-22T10:00:00Z'), verifyUrl: 'https://example.org/verify' });
  const digest = await reportDigest(report);
  report.seal = { algorithm: 'Ed25519', digest, ...(await signDigest(digest, KEY)) };
  return renderReportPdf(report);
}

describe('report PDF verification', () => {
  it('accepts an untouched sealed report', async () => {
    const v = await verifyReportPdf(await sealedReportPdf(), await publicKeyFor(KEY));
    expect(v).toMatchObject({ ok: true, revisions: 1, rendering: 'match', seal: { ok: true } });
  });

  it('rejects a report whose visible text was changed but whose JSON was kept', async () => {
    const doc = await PDFDocument.load(await sealedReportPdf());
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.getPage(0).drawText('No alteration was found.', { x: 56, y: 700, size: 12, font });
    const v = await verifyReportPdf(await doc.save(), await publicKeyFor(KEY));
    expect(v.seal.ok).toBe(true);
    expect(v.rendering).toBe('differs');
    expect(v.ok).toBe(false);
  });

  it('rejects a report that carries an incremental update', async () => {
    const pdf = await sealedReportPdf();
    const parsed = await parsePdf(pdf);
    const trailer = parsed.trailer(0)!;
    const root = trailer.entries.get('Root') as { num: number; gen: number };
    const size = trailer.entries.get('Size') as number;
    const tail = `\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size ${size} /Root ${root.num} ${root.gen} R /Prev ${parsed.xrefOffset(0)} >>\nstartxref\n${pdf.length + 1}\n%%EOF\n`;
    const edited = new Uint8Array([...pdf, ...new TextEncoder().encode(tail)]);
    const v = await verifyReportPdf(edited, await publicKeyFor(KEY));
    expect(v.revisions).toBe(2);
    expect(v.ok).toBe(false);
  });

  it('fails closed without a public key', async () => {
    const v = await verifyReportPdf(await sealedReportPdf(), undefined);
    expect(v).toMatchObject({ ok: false, seal: { ok: false, reason: 'no-public-key' } });
  });
});
