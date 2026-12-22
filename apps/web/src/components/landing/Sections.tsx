import site from '@/data/site.json';

type Rate = { hit: number; n: number };
const pct = (r: Rate | undefined) => (r && r.n ? `${((100 * r.hit) / r.n).toFixed(1)}%` : '–');
const frac = (r: Rate | undefined) => (r && r.n ? `${r.hit} of ${r.n}` : '–');

const GROUPS = [
  { name: 'Revision history', items: [['Incremental updates', 'An update appended after the file was produced, and what kind of objects it rewrote.'], ['Revision text diff', 'Every earlier revision rendered and compared, value by value.'], ['Signature coverage', 'Bytes a signature covers, and anything changed after it.']] },
  { name: 'Typography', items: [['Font subsets', 'A second embedding of the same font, or an unembedded font among embedded ones.'], ['Column outliers', 'A figure whose font, size, baseline or tracking departs from its column.']] },
  { name: 'Concealment', items: [['Concealed text', 'Text still in the page under a box painted after it, or drawn invisibly.'], ['Overlay annotations', 'Comments and stamps that hide printed text, measured at pixel level.'], ['Orphaned content', 'Superseded page content left in the file, re-attached and read.']] },
  { name: 'Provenance', items: [['Metadata consistency', 'Dates and producers that contradict each other.'], ['Editor fingerprint', 'A program that edits PDFs wrote the file or one of its revisions.']] },
  { name: 'Semantics', items: [['Ledger arithmetic', 'The table is read and re-added: running balances, totals, gross and net.'], ['Date sanity', 'Transactions outside the period, out of order, or after the file was created.']] },
];

export function Sections() {
  const L = site.layout as null | { test: { altered: number; original: number }; ours: { tpr: Rate; fpr: Rate }; metadataBaseline: { tpr: Rate; fpr: Rate }; vlmBaseline: { tpr: Rate; fpr: Rate }; originalsRecovered: Rate; arithmetic?: { reprinted: Rate; genuine: Rate }; byVariant: Record<string, { ours: Rate }> };
  const M = site.model as typeof L;
  return (
    <>
      <section className="sec" id="how">
        <div className="sec-in">
          <div className="sec-h">
            <h2>Recover, examine, report. Each step on the real file.</h2>
            <p>The statement above is the sample the workbench opens: {site.sample.eof.length} revisions, {site.sample.findings} findings, {site.sample.silent} detectors that stayed silent. Analysis runs in your browser; the file stays there.</p>
          </div>
          <div className="steps">
            <div className="step"><h3>Recover</h3><p>Many PDF editors append their changes and leave the original bytes underneath. Erstwhile cuts the file at every <code>%%EOF</code>, renders each revision and diffs them.</p><div className="data">revision 0 · bytes 0–{site.sample.eof[0]!.toLocaleString('en-US')}<br />revision 1 · appended up to byte {site.sample.eof[1]!.toLocaleString('en-US')}</div></div>
            <div className="step"><h3>Examine</h3><p>Twelve independent detectors read the bytes, the fonts, the glyphs, the metadata and the arithmetic itself. A language model may read the ledger; code re-adds it.</p><div className="data">credit <em>32,000.00 → 82,000.00</em><br />expected 94,400.00 · stated 44,400.00</div></div>
            <div className="step"><h3>Report</h3><p>Every sentence of the examiner’s report cites a finding. The weight is stated as support for a proposition on the ENFSI scale, never as a verdict.</p><div className="data">likelihood ratio {site.sample.lr.toLocaleString('en-US')} · {site.sample.band.replace('-', ' ')} support<br />SHA-256 chain of custody · Section 63 annex</div></div>
          </div>
        </div>
      </section>

      {L && (
        <section className="sec" id="results">
          <div className="sec-in">
            <div className="sec-h">
              <h2>Measured on {site.corpus.documents} labelled documents.</h2>
              <p>A corpus of statements, salary slips, marksheets, certificates and invoices, altered with {site.corpus.techniques} real-world techniques and left genuine under {site.corpus.controls} benign updates such as form fills, countersignatures and online re-saves. Calibrated on one half, scored on the held-out half.</p>
            </div>
            <div className="stats">
              <div className="stat"><span className="big">{frac(L.ours.fpr).split(' of ')[0]}</span><span className="lab">false alarms on {L.test.original} genuine documents</span></div>
              <div className="stat"><span className="big">{pct(L.ours.tpr)}</span><span className="lab">of {L.test.altered} altered documents flagged, fully offline</span></div>
              <div className="stat"><span className="big">{frac(L.originalsRecovered).split(' of ')[0]}</span><span className="lab">original values recovered exactly, out of {L.test.altered}</span></div>
            </div>
            <table className="cmp">
              <thead><tr><th>On the held-out half</th><th>Altered caught</th><th>Genuine flagged</th></tr></thead>
              <tbody>
                <tr className="us"><td>Erstwhile, offline</td><td>{frac(L.ours.tpr)}</td><td>{frac(L.ours.fpr)}</td></tr>
                {M && <tr className="us"><td>Erstwhile, model reads the ledger</td><td>{frac(M.ours.tpr)}</td><td>{frac(M.ours.fpr)}</td></tr>}
                {L.vlmBaseline.tpr.n > 0 && <tr><td>A frontier vision model asked to inspect the page</td><td>{frac(L.vlmBaseline.tpr)}</td><td>{frac(L.vlmBaseline.fpr)}</td></tr>}
                <tr><td>“Modified date or producer differs” (a viewer’s Properties dialog)</td><td>{frac(L.metadataBaseline.tpr)}</td><td>{frac(L.metadataBaseline.fpr)}</td></tr>
              </tbody>
            </table>
            <p className="honest">What it cannot see: a document edited at its source and printed again to a fresh PDF has no edit history. Structure alone flags {frac(L.byVariant['T7']?.ours)} of those{M?.arithmetic ? <>. With the ledger read by a model and re-added, the broken sum shows up in {frac(M.arithmetic.reprinted)}, with no false arithmetic finding on any genuine document; with nothing else in the file, the conclusion on those stays neutral rather than pointing to alteration</> : null}. <a href="/benchmark">Full benchmark</a></p>
          </div>
        </section>
      )}

      <section className="sec" id="detectors">
        <div className="sec-in">
          <div className="sec-h"><h2>Twelve detectors, five independent lines of evidence.</h2><p>Detectors that read the same trace are pooled into one group, so a single edit is never counted twice. Each group’s likelihood ratio was measured on the corpus.</p></div>
          <div className="groups">
            {GROUPS.map((g) => (
              <div key={g.name} className="group">
                <h3>{g.name}</h3>
                {g.items.map(([n, d]) => <div key={n} className="det"><b>{n}</b><span>{d}</span></div>)}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="sec" id="privacy">
        <div className="sec-in two">
          <div className="sec-h col"><h2>The evidence stays on your machine.</h2><p>The engine runs in the browser. With model assistance on, only the text layer leaves, and only after account numbers, IFSC, PAN, Aadhaar, phone numbers, emails, UPI IDs and labelled names are replaced here. Amounts and dates stay: they are what is under examination. Every value the model returns is checked against the printed page before it counts.</p></div>
          <div className="mask">
            <div className="mask-row"><span className="k">on the page</span><code>Account holder: Meera Joshi · A/c XXXXXXXX4417 · IFSC ARVL0001234</code></div>
            <div className="mask-row"><span className="k">sent</span><code>Account holder: [PERSON_1] [PERSON_2] · A/c [ACCT_1] · IFSC [IFSC_1]</code></div>
            <div className="mask-row"><span className="k">kept</span><code>01-11-2026 Salary credit ACME 82,000.00⟨112⟩ 44,400.00⟨113⟩</code></div>
          </div>
        </div>
      </section>

      <section className="sec" id="report">
        <div className="sec-in two">
          <div className="sec-h col"><h2>A report you can hand to a court.</h2><p>The narrative is drafted by a model and accepted only if every sentence cites a finding and every number appears in what it cites; the conclusion itself is computed, in ENFSI wording. The PDF carries a hash-chained chain of custody and a draft certificate under section 63(4)(c) of the Bharatiya Sakshya Adhiniyam, 2023, with the file’s SHA-256 filled in. Sealing re-examines the file on the server and signs only what the engine reproduces.</p><p><a className="link" href="/verify">Verify a report →</a></p></div>
          <div className="quote">
            <p>Revision 1 changed the value “32,000.00” to “82,000.00” on page 1 <span className="cite">F2</span>. The running balance on page 1 shows 44,400.00 instead of the expected 94,400.00 following the “Salary credit ACME” entry <span className="cite">F3</span>.</p>
            <p className="concl">The findings provide {site.sample.band.replace('-', ' ')} support for the proposition that the document was altered after it was first produced, rather than the proposition that it is in its original state.</p>
          </div>
        </div>
      </section>

      <section className="sec" id="integrate">
        <div className="sec-in">
          <div className="sec-h"><h2>The same engine, wherever documents arrive.</h2><p>A command line for case files, an HTTP API for intake pipelines, and an MCP server so an agent can check a document before it acts on one.</p></div>
          <div className="code3">
            <pre><span className="c"># command line</span>{'\n'}erstwhile analyze statement.pdf --report report.pdf{'\n'}erstwhile revisions statement.pdf --out revisions/{'\n'}erstwhile verify report.pdf --evidence statement.pdf</pre>
            <pre><span className="c"># HTTP</span>{'\n'}curl -F file=@statement.pdf \{'\n'}  https://erstwhile-pdf.vercel.app/api/v1/analyze</pre>
            <pre><span className="c"># MCP (Streamable HTTP)</span>{'\n'}{'{'} &quot;erstwhile&quot;: {'{'} &quot;url&quot;: &quot;https://erstwhile-pdf.vercel.app/api/mcp&quot; {'}'} {'}'}{'\n'}tools: analyze_pdf, recover_revisions,{'\n'}       verify_report</pre>
          </div>
        </div>
      </section>

      <footer className="lfoot">
        <span>Erstwhile · forensic workbench for questioned PDFs · engine {site.engineVersion}</span>
        <span><a href="/app">Workbench</a> · <a href="/verify">Verify a report</a> · <a href="/benchmark">Benchmark</a> · <a href="/docs">API</a> · <a href="https://github.com/RaYYeR220/erstwhile">Source</a></span>
      </footer>
    </>
  );
}
