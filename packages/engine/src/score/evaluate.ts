import type { Calibration, CalibrationGroup, DetectorId, DetectorResult, EnfsiBand, Evaluation } from '../types';

/**
 * Detectors that read the same underlying trace are pooled, so one edit is
 * not counted several times. Groups are treated as conditionally independent, except that the
 * structural groups' joint silence is calibrated as one observation (see Calibration.jointSilence).
 */
export const DETECTOR_GROUPS: { id: string; detectors: DetectorId[] }[] = [
  { id: 'revision-history', detectors: ['D01_incremental_updates', 'D02_revision_text_diff', 'D08_signature_coverage'] },
  { id: 'typography', detectors: ['D03_font_subsets', 'D04_run_outliers'] },
  { id: 'concealment', detectors: ['D05_concealed_text', 'D06_overlay_annotations', 'D09_orphan_content'] },
  { id: 'provenance', detectors: ['D07_metadata_consistency', 'D12_editor_fingerprint'] },
  { id: 'semantics', detectors: ['D10_ledger_arithmetic', 'D11_date_sanity'] },
];

export const LR_FLOOR = 1e-6;
export const LR_CEILING = 1e6;

/** P(outcome | altered) / P(outcome | original), with Laplace smoothing (+0.5). */
export function groupLikelihoodRatio(g: Pick<CalibrationGroup, 'tp' | 'fn' | 'fp' | 'tn'>, fired: boolean): number {
  const pos = g.tp + g.fn + 1;
  const neg = g.fp + g.tn + 1;
  return fired ? (g.tp + 0.5) / pos / ((g.fp + 0.5) / neg) : (g.fn + 0.5) / pos / ((g.tn + 0.5) / neg);
}

const BANDS: { max: number; band: EnfsiBand }[] = [
  { max: 1, band: 'none' },
  { max: 10, band: 'weak' },
  { max: 100, band: 'moderate' },
  { max: 1_000, band: 'moderately-strong' },
  { max: 10_000, band: 'strong' },
  { max: 1_000_000, band: 'very-strong' },
  { max: Infinity, band: 'extremely-strong' },
];

export function bandFor(strength: number): EnfsiBand {
  return BANDS.find((b) => strength <= b.max)!.band;
}

const WORDS: Record<EnfsiBand, string> = {
  none: 'no',
  weak: 'weak',
  moderate: 'moderate',
  'moderately-strong': 'moderately strong',
  strong: 'strong',
  'very-strong': 'very strong',
  'extremely-strong': 'extremely strong',
};

const ALTERED = 'the proposition that the document was altered after it was first produced';
const ORIGINAL = 'the proposition that it is in its original state';
const ORIGINAL_FIRST = 'the proposition that the document is in its original state';
const ALTERED_SECOND = 'the proposition that it was altered after it was first produced';

const NEUTRAL = 'The findings do not support one proposition over the other';

/**
 * The conclusion sentence. It is computed, never written by a model. The ENFSI scale starts weak
 * support at a likelihood ratio of 2; anything nearer to 1 than that supports neither proposition.
 */
export function enfsiPhrase(lr: number): { band: EnfsiBand; favours: Evaluation['favours']; phrase: string } {
  if (lr === 1 || (lr > 0.5 && lr < 2)) return { band: 'none', favours: 'neither', phrase: NEUTRAL };
  if (lr > 1) {
    const band = bandFor(lr);
    return { band, favours: 'altered', phrase: `${WORDS[band]} support for ${ALTERED}, rather than ${ORIGINAL}` };
  }
  const band = bandFor(1 / lr);
  return { band, favours: 'original', phrase: `${WORDS[band]} support for ${ORIGINAL_FIRST}, rather than ${ALTERED_SECOND}` };
}

export function evaluate(results: DetectorResult[], cal: Calibration): Evaluation {
  const byId = new Map(results.map((r) => [r.detector, r]));
  const groups: Evaluation['groups'] = [];
  const uninformative = new Set<string>();
  let lr = 1;
  for (const g of cal.groups) {
    const members = g.detectors.map((d) => byId.get(d)).filter((r): r is DetectorResult => !!r);
    const informative = members.filter((r) => !r.skipped);
    if (informative.length === 0) {
      uninformative.add(g.id);
      groups.push({ id: g.id, fired: false, lr: 1 });
      continue;
    }
    const fired = informative.some((r) => r.fired);
    const glr = groupLikelihoodRatio(g, fired);
    groups.push({ id: g.id, fired, lr: glr });
    lr *= glr;
  }
  // Groups that a fresh production silences together are weighed as one observation when all are silent.
  let joint: Evaluation['joint'];
  const j = cal.jointSilence;
  if (j) {
    const members = groups.filter((g) => j.groups.includes(g.id));
    if (members.length === j.groups.length && members.every((g) => !g.fired && !uninformative.has(g.id))) {
      const jl = groupLikelihoodRatio(j, true);
      for (const m of members) {
        lr /= m.lr;
        m.lr = 1;
        m.pooled = true;
      }
      lr *= jl;
      joint = { groups: [...j.groups], lr: jl };
    }
  }
  lr = Math.min(LR_CEILING, Math.max(LR_FLOOR, lr));
  // A detector that crashed on attacker-controlled structure is not evidence of authenticity:
  // with any failure the evaluation may still point to alteration, but never to the original.
  const incomplete = results.filter((r) => r.skipped?.startsWith('error')).map((r) => r.detector);
  if (incomplete.length > 0 && lr < 1) lr = 1;
  const { band, favours, phrase } = enfsiPhrase(lr);
  return { lr, log10lr: Math.log10(lr), band, favours, phrase, groups, ...(joint ? { joint } : {}), incomplete };
}
