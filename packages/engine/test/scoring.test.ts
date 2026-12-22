import { describe, expect, it } from 'vitest';
import { DETECTOR_GROUPS, bandFor, enfsiPhrase, evaluate, groupLikelihoodRatio } from '../src/score/evaluate';
import type { Calibration, DetectorResult } from '../src/types';

const cal: Calibration = { version: 't', corpusSha256: 'x', split: 'calib', groups: DETECTOR_GROUPS.map((g) => ({ ...g, tp: 90, fn: 10, fp: 1, tn: 99 })) };
const res = (id: DetectorResult['detector'], fired: boolean, skipped?: string): DetectorResult => ({ detector: id, fired, findings: [], ...(skipped ? { skipped } : {}) });

describe('likelihood ratio', () => {
  it('uses Laplace-smoothed rates for fired and silent groups', () => {
    const g = { tp: 90, fn: 10, fp: 1, tn: 99 };
    expect(groupLikelihoodRatio(g, true)).toBeCloseTo((90.5 / 101) / (1.5 / 101), 10);
    expect(groupLikelihoodRatio(g, false)).toBeCloseTo((10.5 / 101) / (99.5 / 101), 10);
  });

  it('maps ENFSI bands at their exact boundaries', () => {
    expect(bandFor(10)).toBe('weak');
    expect(bandFor(10.0001)).toBe('moderate');
    expect(bandFor(1000)).toBe('moderately-strong');
    expect(bandFor(1_000_000)).toBe('very-strong');
  });

  it('words the conclusion exactly', () => {
    expect(enfsiPhrase(250).phrase).toBe(
      'moderately strong support for the proposition that the document was altered after it was first produced, rather than the proposition that it is in its original state',
    );
    expect(enfsiPhrase(1 / 50).favours).toBe('original');
  });

  it('clamps to one million either way', () => {
    const all = DETECTOR_GROUPS.flatMap((g) => g.detectors.map((d) => res(d, true)));
    expect(evaluate(all, cal).lr).toBe(1_000_000);
  });

  it('never favours the original when a detector failed', () => {
    const silent = DETECTOR_GROUPS.flatMap((g) => g.detectors.map((d) => res(d, false)));
    expect(evaluate(silent, cal).favours).toBe('original');
    silent[0] = res(silent[0]!.detector, false, 'error: malformed xref');
    const e = evaluate(silent, cal);
    expect(e.favours).toBe('neither');
    expect(e.incomplete).toEqual(['D01_incremental_updates']);
  });

  it('states a likelihood ratio between one half and two as supporting neither proposition', () => {
    expect(enfsiPhrase(1.6)).toMatchObject({ band: 'none', favours: 'neither' });
    expect(enfsiPhrase(0.7)).toMatchObject({ band: 'none', favours: 'neither' });
    expect(enfsiPhrase(2).band).toBe('weak');
    expect(enfsiPhrase(0.4).favours).toBe('original');
  });

  it('weighs jointly calibrated groups once when all of them are silent', () => {
    const structural = DETECTOR_GROUPS.filter((g) => g.id !== 'semantics').map((g) => g.id);
    const withJoint: Calibration = { ...cal, jointSilence: { groups: structural, tp: 10, fn: 90, fp: 90, tn: 10 } };
    const silent = DETECTOR_GROUPS.flatMap((g) => g.detectors.map((d) => res(d, false)));
    const e = evaluate(silent, withJoint);
    const sem = groupLikelihoodRatio({ tp: 90, fn: 10, fp: 1, tn: 99 }, false);
    expect(e.lr).toBeCloseTo(groupLikelihoodRatio(withJoint.jointSilence!, true) * sem, 10);
    expect(e.joint?.groups).toEqual(structural);
    expect(e.groups.filter((g) => g.pooled).map((g) => g.id)).toEqual(structural);
    // one structural group firing: each group is weighed on its own again
    silent[0] = res(silent[0]!.detector, true);
    expect(evaluate(silent, withJoint).joint).toBeUndefined();
  });

  it('treats a group with only skipped members as no evidence', () => {
    const r = DETECTOR_GROUPS.flatMap((g) => g.detectors.map((d) => res(d, false, g.id === 'semantics' ? 'no-ledger' : undefined)));
    expect(evaluate(r, cal).groups.find((g) => g.id === 'semantics')!.lr).toBe(1);
  });
});

import { fontFamily } from '../src/detectors/typography';
describe('font family', () => {
  it('strips subset, weight and style', () => {
    expect(fontFamily('AAAAAA+NotoSans-Bold')).toBe(fontFamily('NotoSans-Regular'));
    expect(fontFamily('Arial-BoldMT')).toBe(fontFamily('ArialMT'));
    expect(fontFamily('Helvetica')).not.toBe(fontFamily('NotoSans'));
  });
});
