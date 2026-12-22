import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Calibration } from '@erstwhile/engine';
import { publicKeyFor } from '@erstwhile/engine';

let calibration: Promise<Calibration | undefined> | null = null;

/** The calibration measured on the corpus, shipped with the engine package. */
export function getCalibration(): Promise<Calibration | undefined> {
  calibration ??= readFile(join(process.cwd(), '..', '..', 'packages', 'engine', 'calibration', 'default.json'), 'utf8')
    .then((s) => JSON.parse(s) as Calibration)
    .catch(() => undefined);
  return calibration;
}

export function signingKey(): string | null {
  const k = process.env.ERSTWHILE_SIGNING_KEY?.trim();
  return k && /^[0-9a-f]{64}$/i.test(k) ? k : null;
}

export async function publicKey(): Promise<string | null> {
  const k = signingKey();
  return k ? publicKeyFor(k) : null;
}

export function adaptionKey(): string | null {
  return process.env.ADAPTION_API_KEY?.trim() || null;
}

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Canonical public origin printed into sealed reports; never taken from request headers. */
export function publicOrigin(): string {
  const o = process.env.ERSTWHILE_PUBLIC_ORIGIN?.trim();
  return o && /^https?:\/\/[\w.-]+(?::\d+)?$/.test(o) ? o : 'https://erstwhile-pdf.vercel.app';
}
