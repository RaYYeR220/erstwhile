import type { Detector } from './context';
import { concealedText, overlayAnnotations } from './concealment';
import { metadataConsistency } from './metadata';
import { orphanContent } from './orphans';
import { dateSanity, ledgerArithmetic } from './semantic';
import { editorFingerprint, incrementalUpdates, revisionTextDiff, signatureCoverage } from './structural';
import { fontSubsets, runOutliers } from './typography';

/** All detectors, in report order. */
export const DETECTORS: Detector[] = [
  incrementalUpdates,
  revisionTextDiff,
  fontSubsets,
  runOutliers,
  concealedText,
  overlayAnnotations,
  metadataConsistency,
  signatureCoverage,
  orphanContent,
  ledgerArithmetic,
  dateSanity,
  editorFingerprint,
];

export type { Detector, DetectorContext } from './context';
