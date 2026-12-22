import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { calibrationFor } from '@erstwhile/engine';
import { createErstwhileServer } from '@erstwhile/mcp';
import { publicKey } from '@/lib/server/config';
import { allow, tooMany } from '@/lib/server/limit';

export const maxDuration = 60;

/** Stateless MCP endpoint (Streamable HTTP). Tools never read server files. */
async function handle(req: Request): Promise<Response> {
  if (!allow(req, 'mcp', 30)) return tooMany();
  const pub = await publicKey();
  const server = createErstwhileServer({ calibration: calibrationFor('layout'), ...(pub ? { publicKey: pub } : {}) });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
