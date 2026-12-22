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

export const SERVICE_ACTOR = 'erstwhile-seal-service';

function validateLedgerShape(l: LedgerExtraction): void {
  const ok =
    l && Array.isArray(l.rows) && Array.isArray(l.totals) && l.rows.length <= 2000 && l.totals.length <= 200 &&
    l.rows.every((r) => Array.isArray(r.sourceRunIdx) && r.sourceRunIdx.length <= 64 && typeof r.description === 'string' && r.description.length <= 500) &&
    l.totals.every((t) => typeof t.value === 'number' && Array.isArray(t.sourceRunIdx) && t.sourceRunIdx.length <= 64);
  if (!ok) throw new SealRefused('The ledger transcription is malformed.');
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
  if ((draft.custody ?? []).some((c) => c.actor === SERVICE_ACTOR || c.action === 'sign')) {
    throw new SealRefused('Entries in the examiner\'s custody log may not claim to be the seal service.');
  }
  if ((draft.custody ?? []).length > 200) throw new SealRefused('Custody log too long.');
  if (input.ledger) validateLedgerShape(input.ledger);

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

  const examinerEntries = draft.custody ?? [];
  const log = new CustodyLog(sha, examinerEntries);
  await log.append({
    actor: SERVICE_ACTOR,
    action: 'sign',
    detail: {
      engine: ENGINE_VERSION,
      calibration: calibration.version,
      reexamined: 'true',
      // Everything before this entry was recorded by the examiner's browser; only this entry is the service's own.
      examinerEntries: String(examinerEntries.length),
      examinerChainHead: examinerEntries[examinerEntries.length - 1]?.hash ?? 'none',
      ledger: input.ledger ? 'supplied by the examiner, grounded on the page' : 'read from table headers by the engine',
    },
  });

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
    ledger: input.ledger,
  });
  const digest = await reportDigest(report);
  report.seal = { algorithm: 'Ed25519', digest, ...(await signDigest(digest, input.signingKey)) };
  return report;
}
