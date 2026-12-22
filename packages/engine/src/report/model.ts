import * as ed from '@noble/ed25519';
import type { CustodyEntry } from '../custody/chain';
import type { AnalysisResult, Calibration, Evaluation, Finding, LedgerExtraction, RecoveredValue, UpdateKind } from '../types';
import { canonicalJson } from '../util/canonical';
import { sha256Hex } from '../util/hash';

export const REPORT_SCHEMA = 'erstwhile.report/1';

export const QUESTION = 'Was this document altered after it was first produced?';

export const STANDARD_LIMITATIONS = [
  'Only born-digital PDFs are examined; scanned images of documents are out of scope.',
  'An edit made in the source application before the PDF was produced leaves no trace in the file and cannot be detected.',
  'A document re-printed to a new PDF after editing loses its edit history; only arithmetic and date checks can still catch it.',
  'Signature checks establish which bytes a signature covers. They do not validate the signer’s certificate chain.',
  'Likelihood ratios come from a labelled corpus of generated documents; real-world base rates of each trace may differ.',
  'Detector groups are combined as if independent, except that the silence of all structural groups is weighed once, as measured together; the combined ratio is capped at 1,000,000 in either direction.',
];

export interface NarrativeBlock {
  text: string | null;
  model: string | null;
  validated: boolean;
  attempts: number;
  note: string | null;
}

export interface ReportSeal {
  algorithm: 'Ed25519';
  keyId: string;
  digest: string;
  signature: string;
}

export interface ReportDocument {
  schema: typeof REPORT_SCHEMA;
  reportId: string;
  issuedAt: string;
  engineVersion: string;
  calibration: { version: string; corpusSha256: string } | null;
  question: string;
  evidence: {
    fileName: string;
    sha256: string;
    bytes: number;
    pages: number;
    truncated: boolean;
    revisions: { index: number; byteEnd: number; sha256: string; updateKinds: UpdateKind[] }[];
  };
  examiner: { name: string | null; organisation: string | null };
  findings: Finding[];
  recovered: RecoveredValue[];
  evaluation: Evaluation | null;
  narrative: NarrativeBlock;
  limitations: string[];
  custody: CustodyEntry[];
  /** Where anyone can check this report; part of the sealed content. */
  verifyUrl: string | null;
  /**
   * The ledger transcription the arithmetic and date checks used, when one was
   * supplied from outside the engine (a language model run by the examiner).
   * Its values were grounded on the printed page; it is included so a reader can
   * see exactly what the semantic findings rest on.
   */
  ledger: { suppliedBy: 'examiner'; sha256: string; rows: number; transcription: LedgerExtraction } | null;
  seal: ReportSeal | null;
}

export interface BuildReportInput {
  analysis: AnalysisResult;
  fileName: string;
  calibration?: Calibration;
  narrative?: NarrativeBlock;
  custody?: CustodyEntry[];
  examiner?: { name?: string; organisation?: string };
  issuedAt?: Date;
  verifyUrl?: string;
  ledger?: LedgerExtraction | null;
}

export async function buildReport(input: BuildReportInput): Promise<ReportDocument> {
  const { analysis } = input;
  const issuedAt = (input.issuedAt ?? new Date()).toISOString();
  const recovered = analysis.findings.flatMap((f) => (f.recovered ? [f.recovered] : []));
  const uniqueRecovered = recovered.filter(
    (r, i) => recovered.findIndex((o) => o.before === r.before && o.after === r.after && o.page === r.page) === i,
  );
  return {
    schema: REPORT_SCHEMA,
    reportId: (await sha256Hex(`${analysis.file.sha256}:${issuedAt}`)).slice(0, 20),
    issuedAt,
    engineVersion: analysis.engineVersion,
    calibration: input.calibration ? { version: input.calibration.version, corpusSha256: input.calibration.corpusSha256 } : null,
    question: QUESTION,
    evidence: {
      fileName: input.fileName,
      sha256: analysis.file.sha256,
      bytes: analysis.file.bytes,
      pages: analysis.file.pages,
      truncated: analysis.truncated,
      revisions: analysis.revisions.map((r) => ({ index: r.index, byteEnd: r.byteEnd, sha256: r.sha256, updateKinds: r.updateKinds })),
    },
    examiner: { name: input.examiner?.name ?? null, organisation: input.examiner?.organisation ?? null },
    findings: analysis.findings,
    recovered: uniqueRecovered,
    evaluation: analysis.evaluation,
    narrative: input.narrative ?? { text: null, model: null, validated: false, attempts: 0, note: 'No narrative was requested.' },
    limitations: STANDARD_LIMITATIONS,
    custody: input.custody ?? [],
    verifyUrl: input.verifyUrl ?? null,
    ledger: input.ledger
      ? { suppliedBy: 'examiner', sha256: await sha256Hex(canonicalJson(input.ledger)), rows: input.ledger.rows.length, transcription: input.ledger }
      : null,
    seal: null,
  };
}

/** SHA-256 over the canonical JSON of the report without its seal. This is what gets signed. */
export function reportDigest(report: ReportDocument): Promise<string> {
  const { seal: _seal, ...body } = report;
  return sha256Hex(canonicalJson(body));
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((h) => parseInt(h, 16)));

export async function keyIdFor(publicKey: Uint8Array): Promise<string> {
  return (await sha256Hex(publicKey)).slice(0, 16);
}

export async function signDigest(digestHex: string, privateKeyHex: string): Promise<{ signature: string; keyId: string }> {
  const priv = unhex(privateKeyHex);
  const signature = await ed.signAsync(new TextEncoder().encode(digestHex), priv);
  return { signature: hex(signature), keyId: await keyIdFor(await ed.getPublicKeyAsync(priv)) };
}

export async function verifySeal(report: ReportDocument, publicKeyHex: string): Promise<{ ok: boolean; reason?: string }> {
  if (!report.seal) return { ok: false, reason: 'unsealed' };
  const digest = await reportDigest(report);
  if (digest !== report.seal.digest) return { ok: false, reason: 'content-changed' };
  const pub = unhex(publicKeyHex);
  if ((await keyIdFor(pub)) !== report.seal.keyId) return { ok: false, reason: 'unknown-key' };
  const ok = await ed.verifyAsync(unhex(report.seal.signature), new TextEncoder().encode(digest), pub);
  return ok ? { ok } : { ok, reason: 'bad-signature' };
}

export function publicKeyFor(privateKeyHex: string): Promise<string> {
  return ed.getPublicKeyAsync(unhex(privateKeyHex)).then(hex);
}
