'use client';

import { useEffect, useState } from 'react';
import { conclusionSentence } from '@erstwhile/engine';
import { getFile } from '@/lib/cases/store';
import { analyseCase, buildCaseReport, download, narrateCase, sealCase } from '@/lib/cases/pipeline';
import type { CaseRecord } from '@/lib/cases/types';
import { Custody } from './Custody';
import { EnfsiScale } from './EnfsiScale';
import { Findings } from './Findings';
import { LedgerTable } from './LedgerTable';
import { Narrative } from './Narrative';
import { PageViewer } from './PageViewer';
import { Weighing } from './Weighing';

const STEP_TEXT = { reading: 'Reading the text layer…', extracting: 'Model is transcribing the masked ledger; the offline examination is shown meanwhile…', examining: 'Running the twelve detectors…' };

export function CaseView({ initial, ai, onChange }: { initial: CaseRecord; ai: boolean; onChange: (c: CaseRecord) => void }) {
  const [c, setC] = useState(initial);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    setC(initial);
    setActive(null);
    void getFile(initial.id).then(setBytes);
  }, [initial]);

  const run = async (label: string, fn: () => Promise<CaseRecord | { c: CaseRecord; pdf: Uint8Array }>, file?: string) => {
    setBusy(label);
    setError(null);
    try {
      const out = await fn();
      const next = 'pdf' in out ? out.c : out;
      if ('pdf' in out && file) download(out.pdf, file);
      setC({ ...next });
      onChange({ ...next });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (initial.status === 'new' && !busy) void run('examine', () => analyseCase(initial, { ai, onStep: (s) => setBusy(STEP_TEXT[s]), onInterim: (x) => setC({ ...x }) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.id]);

  const a = c.analysis;
  const recovered = a?.findings.filter((f) => f.recovered) ?? [];
  const base = c.fileName.replace(/\.pdf$/i, '');
  return (
    <article className="case">
      <header className="case-head">
        <div>
          <h2>{c.fileName}</h2>
          <p className="case-meta">
            <code title={c.sha256}>sha256 {c.sha256.slice(0, 16)}…</code> · {c.size.toLocaleString('en-US')} bytes
            {a && <> · {a.file.pages} page{a.file.pages === 1 ? '' : 's'} · {a.revisions.length} revision{a.revisions.length === 1 ? '' : 's'}</>}
            {c.aiAssisted && <> · ledger read by model</>}
          </p>
        </div>
        <div className="case-actions">
          <button disabled={!!busy} onClick={() => run('examine', () => analyseCase(c, { ai, onStep: (s) => setBusy(STEP_TEXT[s]), onInterim: (x) => setC({ ...x }) }))}>Re-examine</button>
          <button disabled={!!busy || !a?.findings.length || !ai} onClick={() => run('Drafting the cited narrative…', () => narrateCase(c))} title={ai ? '' : 'Enable model assistance to draft a narrative'}>Draft narrative</button>
          <button disabled={!!busy || !a} onClick={() => run('Building the report…', () => buildCaseReport(c, {}), `${base}-report.pdf`)}>Download report</button>
          <button className="primary" disabled={!!busy || !c.report} onClick={() => run('Re-examining on the server to seal…', () => sealCase(c), `${base}-sealed-report.pdf`)}>Seal report</button>
        </div>
      </header>

      {busy && <div className="busy">{busy.length > 12 ? busy : 'Working…'}</div>}
      {error && <div className="error">{error}</div>}
      {a?.unsupported && <div className="error">This file could not be examined: {a.unsupported === 'no-text-layer' ? 'it has no text layer (a scan). Erstwhile examines born-digital PDFs.' : a.unsupported}.</div>}

      {a?.evaluation && (
        <section className="verdict">
          <p className="verdict-text">{conclusionSentence(a.evaluation.phrase, a.evaluation.favours)}</p>
          <EnfsiScale evaluation={a.evaluation} />
          {a.evaluation.incomplete.length > 0 && <p className="warn">Some detectors could not run on this file ({a.evaluation.incomplete.join(', ')}), so the evaluation is not allowed to favour the original.</p>}
        </section>
      )}

      {recovered.length > 0 && (
        <section className="recovered">
          <h3>Recovered from the file</h3>
          {recovered.map((f) => (
            <button key={f.id} className="rec" onClick={() => setActive(f.id)}>
              <span className="rec-before">{f.recovered!.before}</span>
              <span className="rec-arrow">→</span>
              <span className="rec-after">{f.recovered!.after}</span>
              <span className="rec-src">{f.id} · page {f.recovered!.page}</span>
            </button>
          ))}
        </section>
      )}

      {a && bytes && !a.unsupported && (
        <div className="case-grid">
          <PageViewer bytes={bytes} findings={a.findings} active={active} onSelect={setActive} />
          <Findings findings={a.findings} detectors={a.detectors} active={active} onSelect={setActive} />
        </div>
      )}

      {a?.evaluation && (
        <section className="panel">
          <h3>How the evidence was weighed</h3>
          <Weighing evaluation={a.evaluation} />
        </section>
      )}
      {c.narrative && (
        <section className="panel">
          <h3>Narrative</h3>
          <Narrative narrative={c.narrative} onSelect={setActive} />
        </section>
      )}
      {c.ledger && (
        <section className="panel">
          <h3>Ledger as read</h3>
          <LedgerTable ledger={c.ledger} />
        </section>
      )}
      <section className="panel">
        <h3>Chain of custody {c.status === 'sealed' && <span className="sealed">sealed</span>}</h3>
        <Custody entries={c.custody} />
      </section>
    </article>
  );
}
