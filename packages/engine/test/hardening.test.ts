import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { InflateLimitError, inflate, unpredict } from '../src/bytes/inflate';
import { Lexer, type PdfDict } from '../src/bytes/lexer';
import { parseXrefSection, toLatin1 } from '../src/bytes/xref';

const dict = (s: string) => new Lexer(s).readValue() as PdfDict;

describe('hostile input', () => {
  it('aborts a stream that inflates past the limit', async () => {
    const bomb = new Uint8Array(deflateSync(Buffer.alloc(4 * 1024 * 1024)));
    await expect(inflate(bomb, 1024 * 1024)).rejects.toBeInstanceOf(InflateLimitError);
  });

  it('still inflates a normal stream', async () => {
    const data = new Uint8Array(deflateSync(Buffer.from('BT /F1 11 Tf (32,000.00) Tj ET')));
    expect(new TextDecoder().decode(await inflate(data))).toContain('32,000.00');
  });

  it('rejects absurd predictor parameters instead of looping', () => {
    expect(() => unpredict(new Uint8Array(10), dict('<< /Predictor 12 /Columns 999999999 >>'))).toThrow();
    expect(() => unpredict(new Uint8Array(10), dict('<< /Predictor 12 /Colors 4096 >>'))).toThrow();
  });

  it('caps an xref subsection count by the bytes actually present', async () => {
    const src = 'xref\n0 4000000000\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\n';
    const bytes = new TextEncoder().encode(src);
    const section = await parseXrefSection(bytes, toLatin1(bytes), 0).catch((e: Error) => e);
    if (section instanceof Error) expect(section.message).toMatch(/Malformed xref/);
    else expect(section.entries.length).toBeLessThan(10);
  });
});
