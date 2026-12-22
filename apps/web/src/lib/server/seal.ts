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
  groundLedger,
  layoutOf,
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

const DOC_TYPES = new Set(['bank-statement', 'salary-slip', 'marksheet', 'certificate', 'invoice', 'other']);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const idx = (v: unknown) => (Array.isArray(v) ? v.filter((i): i is number => Number.isInteger(i) && i >= 0).slice(0, 64) : []);

/** Rebuilds a client-supplied ledger from known, typed fields only; anything else is dropped. */
function sanitizeLedger(raw: unknown): LedgerExtraction {
  const l = raw as Record<string, unknown> | null;
  if (!l || !Array.isArray(l.rows) || !Array.isArray(l.totals) || l.rows.length > 2000 || l.totals.length > 200) {
    throw new SealRefused('The ledger transcription is malformed.');
  }
  const docType = DOC_TYPES.has(l.docType as string) ? (l.docType as LedgerExtraction['docType']) : 'other';
  const rows = (l.rows as Record<string, unknown>[]).map((r) => {
    const row: LedgerExtraction['rows'][number] = { page: num(r.page) ?? 1, description: str(r.description, 300) ?? '', sourceRunIdx: idx(r.sourceRunIdx) };
    const date = str(r.date, 32);
    if (date) row.date = date;
    for (const k of ['debit', 'credit', 'balance'] as const) {
      const v = num(r[k]);
      if (v !== undefined) row[k] = v;
    }
    return row;
  });
  const totals = (l.totals as Record<string, unknown>[]).flatMap((t) => {
    const value = num(t.value);
    return value === undefined ? [] : [{ label: str(t.label, 120) ?? '', value, sourceRunIdx: idx(t.sourceRunIdx) }];
  });
  const out: LedgerExtraction = { docType, rows, totals };
  const period = l.period as Record<string, unknown> | undefined;
  const from = str(period?.from, 32);
  const to = str(period?.to, 32);
  if (from && to) out.period = { from, to };
  return out;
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

  // The sealed transcription is exactly what the engine used: typed fields only, and only values
  // printed in the runs they cite. Everything else the client sent is discarded and counted.
  let ledger: LedgerExtraction | null = null;
  let ungrounded = 0;
  if (input.ledger) {
    const grounded = groundLedger(sanitizeLedger(input.ledger), await layoutOf(evidence));
    ledger = grounded.ledger;
    ungrounded = grounded.ungrounded;
  }
  const calibration = calibrationFor(ledger ? 'model' : 'layout');
  const analysis: AnalysisResult = await analyze(evidence, { calibration, ...(ledger ? { ledger } : {}) });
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
      ledger: ledger ? `supplied by the examiner, grounded on the page (${ungrounded} unprinted value(s) discarded)` : 'read from table headers by the engine',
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
    ledger,
  });
  const digest = await reportDigest(report);
  report.seal = { algorithm: 'Ed25519', digest, ...(await signDigest(digest, input.signingKey)) };
  return report;
}
