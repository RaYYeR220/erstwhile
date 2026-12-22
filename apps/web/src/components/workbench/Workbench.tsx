'use client';

import { useCallback, useEffect, useState } from 'react';
import { deleteCase, listCases } from '@/lib/cases/store';
import { intake } from '@/lib/cases/pipeline';
import type { CaseRecord } from '@/lib/cases/types';
import { CaseView } from './CaseView';

interface Sample {
  id: string;
  file: string;
  title: string;
  kind: string;
  note: string;
}

const verdictLabel = (c: CaseRecord) => {
  const e = c.analysis?.evaluation;
  if (!e) return c.analysis?.unsupported ? 'not examined' : 'pending';
  if (e.favours === 'neither') return 'no support';
  return `${e.band.replace('-', ' ')} · ${e.favours === 'altered' ? 'altered' : 'original'}`;
};

export function Workbench() {
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [current, setCurrent] = useState<CaseRecord | null>(null);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [ai, setAi] = useState(true);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    void listCases().then(setCases);
    void fetch('/samples/manifest.json').then((r) => r.json()).then(setSamples);
    const stored = localStorage.getItem('erstwhile.ai');
    if (stored) setAi(stored === 'on');
  }, []);

  const add = useCallback(async (blob: Blob, name: string, sampleId: string | null = null) => {
    const c = await intake(blob, name, sampleId);
    setCases((cs) => [c, ...cs]);
    setCurrent(c);
  }, []);

  const onFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (f) void add(f, f.name);
  };

  const openSample = async (s: Sample) => {
    const blob = await (await fetch(`/samples/${s.file}`)).blob();
    await add(blob, s.file, s.id);
  };

  const update = (c: CaseRecord) => setCases((cs) => cs.map((x) => (x.id === c.id ? c : x)));

  return (
    <div className="bench">
      <header className="topbar">
        <a className="brand" href="/">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3.5" y="1.5" width="13" height="17" rx="2.5" stroke="#f2f1ee" strokeWidth="1.4" /><path d="M3.5 12.5h13" stroke="#ffb224" strokeWidth="1.4" /><path d="M6.5 5.5h7M6.5 8.5h5" stroke="#a4a39f" strokeWidth="1.2" strokeLinecap="round" /></svg>
          Erstwhile
        </a>
        <nav><a className="on" href="/app">Workbench</a><a href="/verify">Verify a report</a><a href="/benchmark">Benchmark</a><a href="/#integrate">API &amp; MCP</a></nav>
      </header>
      <aside className="rail">
        <label
          className={`drop ${dragging ? 'over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            onFiles(e.dataTransfer.files);
          }}
        >
          <input type="file" accept="application/pdf,.pdf" onChange={(e) => onFiles(e.target.files)} hidden />
          <strong>Open a questioned PDF</strong>
          <span>Drop it here or choose a file. It is examined in this browser and stored only here.</span>
        </label>

        <div className="ai-toggle">
          <label>
            <input type="checkbox" checked={ai} onChange={(e) => { setAi(e.target.checked); localStorage.setItem('erstwhile.ai', e.target.checked ? 'on' : 'off'); }} />
            Model assistance
          </label>
          <p>{ai ? 'The text layer is masked here (account and ID numbers, contact details and labelled names replaced) before a hosted model reads the ledger. The file itself never leaves this browser unless you seal a report.' : 'Fully offline: ledgers are read from table headers only.'}</p>
        </div>

        <h3>Cases</h3>
        <ul className="case-list">
          {cases.map((c) => (
            <li key={c.id} className={current?.id === c.id ? 'on' : ''}>
              <button onClick={() => setCurrent(c)}>
                <span className="cl-name">{c.fileName}</span>
                <span className={`cl-verdict ${c.analysis?.evaluation?.favours ?? ''}`}>{verdictLabel(c)}</span>
              </button>
              <button className="cl-del" aria-label={`Delete ${c.fileName}`} onClick={async () => { await deleteCase(c.id); setCases((cs) => cs.filter((x) => x.id !== c.id)); if (current?.id === c.id) setCurrent(null); }}>×</button>
            </li>
          ))}
          {cases.length === 0 && <li className="muted">No cases yet.</li>}
        </ul>

        <h3>Sample documents</h3>
        <ul className="samples">
          {samples.map((s) => (
            <li key={s.id}>
              <button onClick={() => void openSample(s)}>
                <span className="s-title">{s.title}</span>
                <span className="s-note">{s.note}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <main className="bench-main">
        {current ? (
          <CaseView key={current.id} initial={current} ai={ai} onChange={update} />
        ) : (
          <div className="empty">
            <h2>Examine a document</h2>
            <p>Open a PDF, or start with one of the sample documents: each was altered in a different way, and one is genuine.</p>
          </div>
        )}
      </main>
    </div>
  );
}
