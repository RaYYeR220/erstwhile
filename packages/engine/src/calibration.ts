import layout from '../calibration/layout.json';
import model from '../calibration/model.json';
import type { Calibration } from './types';

/**
 * Measured on the calibration half of the labelled corpus. The semantic group
 * behaves differently depending on who read the ledger, so there are two:
 * `layout` (table headers only, fully offline) and `model` (a language model
 * transcribed the ledger, grounded against the printed figures).
 */
export const CALIBRATIONS: Record<'layout' | 'model', Calibration> = {
  layout: layout as Calibration,
  model: model as Calibration,
};

export function calibrationFor(ledgerSource: 'layout' | 'model'): Calibration {
  return CALIBRATIONS[ledgerSource];
}
