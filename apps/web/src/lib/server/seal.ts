import 'server-only';
import {
  CustodyLog,
  analyze,
  buildReport,
  calibrationFor,
  reportDigest,
  sha256Hex,
  signDigest,
  validateNarrative,
  verifyChain,
  ENGINE_VERSION,
  type AnalysisResult,
  type Finding,
  type LedgerExtraction,
  type ReportDocument,
} from '@erstwhile/engine';

/** What must agree between the examiner's local run and the server's re-examination. */
function projection(findings: Finding[]) {
  const round = (v: unknown) => (typeof v === 'number' ? Number(v.toFixed(2)) : v);
  return findings.map((f) => ({
    id: f.id,
    detector: f.detector,
    title: f.title,
    page: f.page ?? null,
    evidence: Object.fromEntries(Object.entries(f.evidence).map(([k, v]) => [k, round(v)])),
    recovered: f.recovered ? [f.recovered.before, f.recovered.after] : null,
  }));
}

export class SealRefused extends Error {
  constructor(
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export interface SealInput {
  evidence: Uint8Array;
  draft: ReportDocument;
  ledger: LedgerExtraction | null;
  signingKey: string;
  verifyUrl: string;
}

/**
 * Re-examines the evidence with the same engine and seals the report only if
 * the examiner's draft says exactly what the engine finds. The sealed report is
 * built from the server's own findings and evaluation; the examiner contributes
 * the narrative (re-validated here), the custody log and the identity fields.
 */
export async function sealReport(input: SealInput): Promise<ReportDocument> {
  const { evidence, draft } = input;
  if (draft.engineVersion !== ENGINE_VERSION) throw new SealRefused(`Report was produced by engine ${draft.engineVersion}; this service runs ${ENGINE_VERSION}.`);
  const sha = await sha256Hex(evidence);
  if (sha !== draft.evidence?.sha256) throw new SealRefused('The uploaded file is not the file this report describes.');
  const chain = await verifyChain(draft.custody ?? []);
  if (!chain.ok) throw new SealRefused(`Chain of custody is broken at entry ${chain.brokenAt}.`);

  const calibration = calibrationFor(input.ledger ? 'model' : 'layout');
  const analysis: AnalysisResult = await analyze(evidence, { calibration, ...(input.ledger ? { ledger: input.ledger } : {}) });
  const mine = JSON.stringify(projection(analysis.findings));
  const theirs = JSON.stringify(projection(draft.findings ?? []));
  if (mine !== theirs) {
    throw new SealRefused('Re-examination does not reproduce the findings in this report.', { server: projection(analysis.findings), report: projection(draft.findings ?? []) });
  }

  let narrative = draft.narrative;
  if (narrative?.text) {
    const check = validateNarrative(narrative.text, analysis.findings);
    if (!check.ok) narrative = { text: null, model: narrative.model, validated: false, attempts: narrative.attempts, note: 'The narrative did not pass validation at sealing and was withheld.' };
  }

  const log = new CustodyLog(sha, draft.custody ?? []);
  await log.append({ actor: 'erstwhile-seal-service', action: 'sign', detail: { engine: ENGINE_VERSION, calibration: calibration.version, reexamined: 'true' } });

  const report = await buildReport({
    analysis,
    fileName: String(draft.evidence.fileName ?? 'document.pdf').slice(0, 200),
    calibration,
    custody: log.entries,
    examiner: {
      ...(draft.examiner?.name ? { name: String(draft.examiner.name).slice(0, 120) } : {}),
      ...(draft.examiner?.organisation ? { organisation: String(draft.examiner.organisation).slice(0, 160) } : {}),
    },
    ...(narrative ? { narrative } : {}),
    issuedAt: new Date(),
    verifyUrl: input.verifyUrl,
  });
  const digest = await reportDigest(report);
  report.seal = { algorithm: 'Ed25519', digest, ...(await signDigest(digest, input.signingKey)) };
  return report;
}
