import { readFile } from 'node:fs/promises';
import { calibrationFor, type Calibration } from '@erstwhile/engine';

/** The corpus calibration ships with the engine; a path overrides it. */
export async function loadCalibration(path: string | undefined, ledgerSource: 'layout' | 'model'): Promise<Calibration> {
  if (path) return JSON.parse(await readFile(path, 'utf8')) as Calibration;
  return calibrationFor(ledgerSource);
}
