import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createErstwhileServer } from '../src/server';

const pdf = readFileSync(new URL('./fixtures/statement-edited.pdf', import.meta.url)).toString('base64');

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = createErstwhileServer();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  return client;
}

const payload = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0]!.text);

describe('MCP server', () => {
  it('lists three read-only tools', async () => {
    const c = await connect();
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['analyze_pdf', 'recover_revisions', 'verify_report']);
  });
  it('recovers the original value through analyze_pdf', async () => {
    const c = await connect();
    const r = payload(await c.callTool({ name: 'analyze_pdf', arguments: { pdf_base64: pdf } }));
    expect(r.recovered[0]).toMatchObject({ before: '32,000.00', after: '82,000.00' });
  });
  it('reports the revision change', async () => {
    const c = await connect();
    const r = payload(await c.callTool({ name: 'recover_revisions', arguments: { pdf_base64: pdf } }));
    expect(r.revisions).toHaveLength(2);
    expect(r.changes).toEqual([{ revision: 1, page: 1, before: '32,000.00', after: '82,000.00' }]);
  });
  it('refuses local paths over the network', async () => {
    const c = await connect();
    const r = await c.callTool({ name: 'analyze_pdf', arguments: { path: 'C:/Windows/win.ini' } });
    expect(r.isError).toBe(true);
  });
});

import { readLocalPdf } from '../src/local';
describe('local evidence reads', () => {
  it('refuses non-PDF paths and files outside the evidence directory', async () => {
    await expect(readLocalPdf('C:/Windows/win.ini')).rejects.toThrow(/\.pdf/);
    const fixture = new URL('./fixtures/statement-edited.pdf', import.meta.url);
    await expect(readLocalPdf(fixture.pathname.replace(/^\/(\w:)/, '$1'), 'C:/Windows')).rejects.toThrow(/outside/);
    expect((await readLocalPdf(fixture.pathname.replace(/^\/(\w:)/, '$1'))).length).toBeGreaterThan(1000);
  });
});
