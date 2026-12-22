export const DETECTOR_IDS = [
  'D01_incremental_updates',
  'D02_revision_text_diff',
  'D03_font_subsets',
  'D04_run_outliers',
  'D05_concealed_text',
  'D06_overlay_annotations',
  'D07_metadata_consistency',
  'D08_signature_coverage',
  'D09_orphan_content',
  'D10_ledger_arithmetic',
  'D11_date_sanity',
  'D12_editor_fingerprint',
] as const;

export type DetectorId = (typeof DETECTOR_IDS)[number];

export type UpdateKind =
  | 'initial'
  | 'content'
  | 'annotation'
  | 'form-field'
  | 'signature'
  | 'metadata'
  | 'structure'
  | 'unknown';

export interface RevisionObject {
  num: number;
  gen: number;
  type?: string;
  subtype?: string;
}

export interface RevisionInfo {
  index: number;
  byteStart: number;
  byteEnd: number;
  xrefKind: 'table' | 'stream' | 'hybrid';
  objects: RevisionObject[];
  updateKinds: UpdateKind[];
  sha256: string;
}

/** One word-level token of drawn text, in PDF user space (origin bottom-left). */
export interface TextRun {
  page: number;
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Baseline height in user space. */
  baseline: number;
  /** Effective glyph size in user-space units. */
  size: number;
  /** pdf.js resource key for the font (stable within one page). */
  fontKey: string;
  fontName: string;
  subsetTag: string | null;
  embedded: boolean;
  renderMode: number;
  fill: [number, number, number];
  paintIndex: number;
  /** Applied advance ÷ the advance the font's metrics predict; 1 means no extra tracking or scaling. */
  spacing: number;
}

export type EvidenceValue = string | number | boolean | null;

export interface RecoveredValue {
  page: number;
  before: string;
  after: string;
  fromRevision: number;
  toRevision: number;
}

export interface Finding {
  id: string;
  detector: DetectorId;
  title: string;
  detail: string;
  page?: number;
  bbox?: [number, number, number, number];
  evidence: Record<string, EvidenceValue>;
  recovered?: RecoveredValue;
}

export interface DetectorResult {
  detector: DetectorId;
  fired: boolean;
  findings: Finding[];
  skipped?: string;
}

export interface CalibrationGroup {
  id: string;
  detectors: DetectorId[];
  tp: number;
  fn: number;
  fp: number;
  tn: number;
}

export interface Calibration {
  version: string;
  corpusSha256: string;
  split: 'calib';
  groups: CalibrationGroup[];
  /**
   * Groups whose silence is calibrated as one observation. A document produced afresh (for example,
   * edited at its source and printed again) silences them together, so multiplying their separate
   * silences would overstate the case for the original. tp/fn: altered documents with all of these
   * groups silent / not; fp/tn: the same among original documents.
   */
  jointSilence?: { groups: string[]; tp: number; fn: number; fp: number; tn: number };
}

export type EnfsiBand =
  | 'none'
  | 'weak'
  | 'moderate'
  | 'moderately-strong'
  | 'strong'
  | 'very-strong'
  | 'extremely-strong';

export interface Evaluation {
  lr: number;
  log10lr: number;
  band: EnfsiBand;
  favours: 'altered' | 'original' | 'neither';
  phrase: string;
  /** `pooled`: silent, and weighed as part of `joint` instead of on its own. */
  groups: { id: string; fired: boolean; lr: number; pooled?: boolean }[];
  /** Present when the jointly calibrated groups were all silent: their single likelihood ratio. */
  joint?: { groups: string[]; lr: number };
  /** Detectors that failed on this file. While any did, the evaluation never favours the original. */
  incomplete: DetectorId[];
}

export interface LedgerRow {
  page: number;
  date?: string;
  description: string;
  debit?: number;
  credit?: number;
  balance?: number;
  sourceRunIdx: number[];
}

export interface LedgerTotal {
  label: string;
  value: number;
  sourceRunIdx: number[];
}

export type DocType = 'bank-statement' | 'salary-slip' | 'marksheet' | 'certificate' | 'invoice' | 'other';

export interface LedgerExtraction {
  docType: DocType;
  rows: LedgerRow[];
  totals: LedgerTotal[];
  period?: { from: string; to: string };
}

export type Unsupported = 'encrypted' | 'unparseable' | 'no-text-layer';

export interface AnalysisResult {
  engineVersion: string;
  file: { sha256: string; bytes: number; pages: number };
  unsupported?: Unsupported;
  truncated: boolean;
  revisions: RevisionInfo[];
  detectors: DetectorResult[];
  findings: Finding[];
  evaluation: Evaluation | null;
}

/** Minimal 2D canvas surface; the browser passes OffscreenCanvas, Node passes @napi-rs/canvas. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): unknown;
}

export interface RenderBackend {
  createCanvas(width: number, height: number): CanvasLike;
}
