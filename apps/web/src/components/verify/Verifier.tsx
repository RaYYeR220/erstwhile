'use client';

import { useState } from 'react';
import { conclusionSentence, sha256Hex, verifyReportPdf, type ReportVerification } from '@erstwhile/engine';
import { ensureEngine } from '@/lib/engine/browser';

interface Outcome {
  v: ReportVerification;
  evidence: 'match' | 'different' | null;
  keyId: string | null;
}

/** Verifies a report entirely in the browser against this deployment's published key. */
export function Verifier() {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [evidence, setEvidence] = useState<File | null>(null);

  const check = async (report: File) => {
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      await ensureEngine();
      const keys = (await (await fetch('/api/v1/keys')).json().catch(() => null)) as { publicKey?: string; keyId?: string } | null;
      const v = await verifyReportPdf(new Uint8Array(await report.arrayBuffer()), keys?.publicKey);
      let ev: Outcome['evidence'] = null;
      if (evidence) ev = (await sha256Hex(new Uint8Array(await evidence.arrayBuffer()))) === v.report.evidence.sha256 ? 'match' : 'different';
      setOutcome({ v, evidence: ev, keyId: keys?.keyId ?? null });
    } catch (err) {
      setError(`This is not an Erstwhile report, or it is damaged: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const row = (ok: boolean, label: string, detail: string) => (
    <li className={ok ? 'ok' : 'no'}>
      <span className="v-mark">{ok ? '✓' : '✕'}</span>
      <span className="v-label">{label}</span>
      <span className="v-detail">{detail}</span>
    </li>
  );

  const o = outcome;
  return (
    <div className="verifier">
      <div className="v-inputs">
        <label className="v-drop">
          <input type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && void check(e.target.files[0])} />
          <strong>Choose a report PDF</strong>
          <span>Checked in this browser. Nothing is uploaded.</span>
        </label>
        <label className="v-drop secondary">
          <input type="file" accept="application/pdf" hidden onChange={(e) => setEvidence(e.target.files?.[0] ?? null)} />
          <strong>{evidence ? evidence.name : 'Optional: the examined document'}</strong>
          <span>To confirm the report describes exactly this file. Choose it before the report.</span>
        </label>
      </div>
      {busy && <p className="muted">Verifying…</p>}
      {error && <p className="v-error">{error}</p>}
      {o && (
        <div className={`v-result ${o.v.ok && o.evidence !== 'different' ? 'pass' : 'fail'}`}>
          <h2>{o.v.ok && o.evidence !== 'different' ? 'Verified' : 'Not verified'}</h2>
          <p className="v-sub">
            Report {o.v.report.reportId} · issued {o.v.report.issuedAt.replace('T', ' ').slice(0, 16)} UTC · {o.v.report.evidence.fileName}
          </p>
          <ul>
            {row(o.v.seal.ok, 'Seal', o.v.seal.ok ? `Ed25519 signature by key ${o.v.report.seal?.keyId} matches this deployment's published key.` : `Not valid: ${o.v.seal.reason}.`)}
            {row(o.v.revisions === 1, 'Report file unedited', o.v.revisions === 1 ? 'The PDF has a single revision.' : `The PDF was edited after it was issued (${o.v.revisions} revisions).`)}
            {row(o.v.rendering === 'match', 'Visible content', o.v.rendering === 'match' ? 'Byte-for-byte the document the sealed report renders to.' : 'The PDF differs from what the sealed report renders to.')}
            {row(o.v.custody.ok, 'Chain of custody', o.v.custody.ok ? `${o.v.report.custody.length} hash-chained entries, intact.` : `Broken at entry ${o.v.custody.brokenAt}.`)}
            {o.evidence && row(o.evidence === 'match', 'Evidence', o.evidence === 'match' ? 'The document you chose is exactly the one examined.' : 'The document you chose is not the one this report describes.')}
          </ul>
          {o.v.report.evaluation && <p className="v-conclusion">{conclusionSentence(o.v.report.evaluation.phrase, o.v.report.evaluation.favours)}</p>}
        </div>
      )}
    </div>
  );
}
