'use client';

import {
  CustodyLog,
  analyze,
  buildReport,
  calibrationFor,
  layoutOf,
  renderReportPdf,
  sha256Hex,
  validateNarrative,
  type Finding,
  type LedgerExtraction,
  type ReportDocument,
} from '@erstwhile/engine';
import { Masker, formatLines, unmask } from '@erstwhile/ai';
import { domBackend, ensureEngine } from '../engine/browser';
import { getFile, putCase, putFile } from './store';
import type { CaseRecord } from './types';

const ACTOR = 'examiner (this browser)';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

async function appendCustody(c: CaseRecord, action: Parameters<CustodyLog['append']>[0]['action'], detail: Record<string, string>) {
  const log = new CustodyLog(c.sha256, c.custody);
  await log.append({ actor: ACTOR, action, detail });
  c.custody = log.entries;
}

/** Takes a file into custody: hashes it and records the intake. Nothing leaves the browser. */
export async function intake(file: Blob, fileName: string, sampleId: string | null = null): Promise<CaseRecord> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const c: CaseRecord = {
    id: uid(),
    createdAt: new Date().toISOString(),
    fileName,
    sampleId,
    sha256: await sha256Hex(bytes),
    size: bytes.length,
    status: 'new',
    custody: [],
    aiAssisted: false,
    analysis: null,
    ledger: null,
    narrative: null,
    report: null,
    error: null,
  };
  await appendCustody(c, 'intake', { fileName, bytes: String(bytes.length), ...(sampleId ? { sample: sampleId } : {}) });
  await putFile(c.id, file);
  await putCase(c);
  return c;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

export interface AnalyseOptions {
  /** Let a language model transcribe the ledger. Only masked text leaves the browser. */
  ai: boolean;
  onStep?: (step: 'reading' | 'extracting' | 'examining') => void;
  /** With model assistance, receives the offline examination while the model is still reading. Not stored. */
  onInterim?: (c: CaseRecord) => void;
}

/** Runs the engine locally; with AI enabled, first sends the masked text layer for ledger transcription. */
export async function analyseCase(c: CaseRecord, opts: AnalyseOptions): Promise<CaseRecord> {
  await ensureEngine();
  const bytes = await getFile(c.id);
  if (!bytes) throw new Error('The evidence file is missing from this browser.');
  let ledger: LedgerExtraction | null = null;
  let maskMap: Record<string, string> | null = null;
  if (opts.ai) {
    // the offline examination takes well under a second; show it while the model reads the ledger
    if (opts.onInterim) {
      opts.onStep?.('examining');
      const offline = await analyze(bytes, { calibration: calibrationFor('layout'), renderBackend: domBackend });
      opts.onInterim({ ...c, analysis: offline, ledger: null, aiAssisted: false, status: 'analysed', narrative: null, report: null, error: null });
    }
    opts.onStep?.('reading');
    const layout = await layoutOf(bytes);
    const masker = new Masker();
    const { text } = formatLines(layout.lines, masker);
    opts.onStep?.('extracting');
    try {
      const res = await postJson<{ ledger: LedgerExtraction; audit: { model: string; promptSha256: string; responseSha256: string } }>('/api/v1/extract', { text });
      // the model saw placeholders; restore the real labels here, in the browser, for the examiner,
      // and keep the map so anything derived from these labels is masked the same way again
      maskMap = { ...masker.map };
      ledger = {
        ...res.ledger,
        rows: res.ledger.rows.map((r) => ({ ...r, description: unmask(r.description, masker.map), ...(r.date ? { date: unmask(r.date, masker.map) } : {}) })),
        totals: res.ledger.totals.map((t) => ({ ...t, label: unmask(t.label, masker.map) })),
      };
      await appendCustody(c, 'ai-extract', { model: res.audit.model, promptSha256: res.audit.promptSha256, responseSha256: res.audit.responseSha256, sent: 'masked text layer' });
    } catch (err) {
      // Fail closed: without a model reading, the engine still reads ledgers from table headers.
      await appendCustody(c, 'ai-extract', { outcome: 'failed', reason: (err as Error).message.slice(0, 120) });
    }
  }
  opts.onStep?.('examining');
  const analysis = await analyze(bytes, { calibration: calibrationFor(ledger ? 'model' : 'layout'), renderBackend: domBackend, ...(ledger ? { ledger } : {}) });
  await appendCustody(c, 'analysis', { engine: analysis.engineVersion, findings: String(analysis.findings.length), calibration: calibrationFor(ledger ? 'model' : 'layout').version });
  Object.assign(c, { analysis, ledger, maskMap: ledger ? maskMap : null, aiAssisted: !!ledger, status: 'analysed' as const, narrative: null, report: null, error: null });
  await putCase(c);
  return c;
}

function maskFindings(findings: Finding[], m: Masker): Finding[] {
  return findings.map((f) => {
    const evidence: Finding['evidence'] = {};
    for (const [k, v] of Object.entries(f.evidence)) evidence[k] = typeof v === 'string' ? m.text(v) : v;
    const out: Finding = { ...f, title: m.text(f.title), detail: m.text(f.detail), evidence };
    if (f.recovered) out.recovered = { ...f.recovered, before: m.text(f.recovered.before), after: m.text(f.recovered.after) };
    return out;
  });
}

/** Asks the model for a cited narrative from masked findings, then validates it again here against the real findings. */
export async function narrateCase(c: CaseRecord): Promise<CaseRecord> {
  if (!c.analysis || c.analysis.findings.length === 0) return c;
  const masker = new Masker();
  masker.remember(c.maskMap ?? {});
  const masked = maskFindings(c.analysis.findings, masker);
  const res = await postJson<{ text: string | null; ok: boolean; attempts: number; audits: { model: string; promptSha256: string; responseSha256: string }[] }>('/api/v1/narrate', { findings: masked, evaluation: c.analysis.evaluation });
  for (const a of res.audits) await appendCustody(c, 'ai-narrate', { model: a.model, promptSha256: a.promptSha256, responseSha256: a.responseSha256, sent: 'masked findings' });
  const text = res.text ? unmask(res.text, masker.map) : null;
  const ok = !!text && res.ok && validateNarrative(text, c.analysis.findings).ok;
  c.narrative = ok
    ? { text, model: res.audits[0]?.model ?? null, validated: true, attempts: res.attempts, note: null }
    : { text: null, model: res.audits[0]?.model ?? null, validated: false, attempts: res.attempts, note: 'The drafted narrative did not pass validation and was withheld.' };
  await putCase(c);
  return c;
}

/** Builds the (unsealed) report and its PDF from the local analysis. */
export async function buildCaseReport(c: CaseRecord, examiner: { name?: string; organisation?: string }): Promise<{ c: CaseRecord; pdf: Uint8Array }> {
  if (!c.analysis) throw new Error('Examine the document first.');
  await ensureEngine();
  await appendCustody(c, 'export', { format: 'pdf' });
  const report = await buildReport({
    analysis: c.analysis,
    fileName: c.fileName,
    calibration: calibrationFor(c.ledger ? 'model' : 'layout'),
    custody: c.custody,
    examiner,
    ledger: c.ledger,
    ...(c.narrative ? { narrative: c.narrative } : {}),
  });
  c.report = report;
  c.status = 'reported';
  await putCase(c);
  return { c, pdf: await renderReportPdf(report) };
}

/** Sends the evidence and the draft to be re-examined and sealed. The server keeps nothing. */
export async function sealCase(c: CaseRecord): Promise<{ c: CaseRecord; pdf: Uint8Array }> {
  if (!c.report) throw new Error('Build the report first.');
  const bytes = await getFile(c.id);
  if (!bytes) throw new Error('The evidence file is missing from this browser.');
  const fd = new FormData();
  fd.append('evidence', new Blob([bytes as BlobPart], { type: 'application/pdf' }), c.fileName);
  fd.append('report', JSON.stringify(c.report));
  if (c.ledger) fd.append('ledger', JSON.stringify(c.ledger));
  const res = await fetch('/api/v1/seal', { method: 'POST', body: fd });
  const json = (await res.json()) as { report?: ReportDocument; error?: string };
  if (!res.ok || !json.report) throw new Error(json.error ?? `Sealing failed (${res.status})`);
  c.report = json.report;
  c.custody = json.report.custody;
  c.status = 'sealed';
  await putCase(c);
  await ensureEngine();
  return { c, pdf: await renderReportPdf(json.report) };
}

export function download(bytes: Uint8Array, name: string, type = 'application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
