import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { calibrationFor, type Calibration } from '@erstwhile/engine';
import { readLocalPdf } from './local';
import { createErstwhileServer } from './server';

const calibration: Calibration = calibrationFor('layout');
const server = createErstwhileServer({
  ...(calibration ? { calibration } : {}),
  ...(process.env.ERSTWHILE_PUBLIC_KEY ? { publicKey: process.env.ERSTWHILE_PUBLIC_KEY } : {}),
  readFile: (p) => readLocalPdf(p),
});
await server.connect(new StdioServerTransport());
