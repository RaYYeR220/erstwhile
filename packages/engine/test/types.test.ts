import { describe, expect, it } from 'vitest';
import { DETECTOR_IDS } from '../src/types';

describe('detector catalogue', () => {
  it('lists twelve detectors with unique ids', () => {
    expect(DETECTOR_IDS).toHaveLength(12);
    expect(new Set(DETECTOR_IDS).size).toBe(12);
  });
});
