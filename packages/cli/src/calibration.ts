import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Calibration } from '@erstwhile/engine';

const BUNDLED = fileURLToPath(new URL('../../engine/calibration/default.json', import.meta.url));

/** The calibration measured on the corpus ships with the engine; a path overrides it. */
export async function loadCalibration(path?: string): Promise<Calibration | undefined> {
  for (const p of path ? [path] : [BUNDLED]) {
    try {
      return JSON.parse(await readFile(p, 'utf8')) as Calibration;
    } catch {
      if (path) throw new Error(`Cannot read calibration ${path}`);
    }
  }
  return undefined;
}
