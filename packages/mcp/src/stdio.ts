import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Calibration } from '@erstwhile/engine';
import { readLocalPdf } from './local';
import { createErstwhileServer } from './server';

async function bundledCalibration(): Promise<Calibration | undefined> {
  try {
    const path = fileURLToPath(new URL('../../engine/calibration/default.json', import.meta.url));
    return JSON.parse(await readFile(path, 'utf8')) as Calibration;
  } catch {
    return undefined;
  }
}

const calibration = await bundledCalibration();
const server = createErstwhileServer({
  ...(calibration ? { calibration } : {}),
  ...(process.env.ERSTWHILE_PUBLIC_KEY ? { publicKey: process.env.ERSTWHILE_PUBLIC_KEY } : {}),
  readFile: (p) => readLocalPdf(p),
});
await server.connect(new StdioServerTransport());
