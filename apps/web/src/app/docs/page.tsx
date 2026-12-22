import '@/components/landing/landing.css';
import '../benchmark/benchmark.css';
import './docs.css';

export const metadata = { title: 'API · Erstwhile' };

const ORIGIN = 'https://erstwhile-pdf.vercel.app';

type Endpoint = { method: string; path: string; limit: string; body: string; returns: string };
const ENDPOINTS: Endpoint[] = [
  { method: 'POST', path: '/api/v1/analyze', limit: '20 / min', body: 'multipart: file (PDF, ≤ 25 MB); optional ledger (JSON from /extract)', returns: 'The full examination: revisions, every detector outcome, findings with evidence, and the evaluation (likelihood ratio, ENFSI band and phrase, per-group weighing). Nothing is stored.' },
  { method: 'POST', path: '/api/v1/extract', limit: '12 / min', body: 'JSON { text }: the masked, indexed text layer', returns: '{ ledger, audit }: rows and totals with the token indexes they were read from. Run analyze with this ledger; figures not printed at those indexes are dropped.' },
  { method: 'POST', path: '/api/v1/narrate', limit: '12 / min', body: 'JSON { findings, evaluation }', returns: '{ text, ok, attempts, errors }: a draft is ok only if every sentence cites a finding, every number appears in what it cites, and no sentence states a conclusion.' },
  { method: 'POST', path: '/api/v1/seal', limit: '10 / min', body: 'multipart: evidence (PDF), report (draft JSON), optional ledger (JSON)', returns: '{ report }: the draft signed with Ed25519 after the server re-examines the evidence; 422 with the differences if the findings do not reproduce. The file is discarded.' },
  { method: 'POST', path: '/api/v1/verify', limit: '30 / min', body: 'multipart: report (report PDF or JSON); optional evidence (PDF)', returns: 'Seal, custody chain, revision count, byte-identical rendering of the PDF, and whether the evidence is the file the report describes.' },
  { method: 'GET', path: '/api/v1/keys', limit: '–', body: '–', returns: '{ algorithm, publicKey, keyId }: the key that verifies this deployment’s seals.' },
  { method: 'POST', path: '/api/mcp', limit: '30 / min', body: 'MCP, Streamable HTTP (JSON-RPC)', returns: 'Tools analyze_pdf, recover_revisions and verify_report over the same engine.' },
];

export default function Docs() {
  return (
    <div className="lp bench-page">
      <header className="bp-nav"><a href="/" className="bp-brand">Erstwhile</a><nav><a href="/app">Workbench</a><a href="/verify">Verify a report</a><a href="/benchmark">Benchmark</a><a href="https://github.com/RaYYeR220/erstwhile">Source</a></nav></header>
      <main className="bp">
        <h1>API</h1>
        <p className="bp-lede">The engine behind the workbench, for intake pipelines, case-management systems and agents. No key is needed on this deployment; requests are rate-limited per address. The same engine runs as a command line and as an MCP server from the repository.</p>

        <h2>Examine a document</h2>
        <pre className="dc-code">{`curl -F file=@statement.pdf ${ORIGIN}/api/v1/analyze`}</pre>
        <pre className="dc-code">{`{
  "revisions": [ … ],
  "findings": [
    { "id": "F2", "detector": "D02_revision_text_diff",
      "title": "Revision 1 changed “32,000.00” to “82,000.00”",
      "evidence": [ … ] }, …
  ],
  "evaluation": {
    "lr": 4502, "band": "strong", "favours": "altered",
    "phrase": "strong support for the proposition that the document was altered …",
    "groups": [ … ], "incomplete": false
  }
}`}</pre>

        <h2>Endpoints</h2>
        <table className="bp-t dc-t">
          <thead><tr><th>Endpoint</th><th>Limit</th><th>Send</th><th>Returns</th></tr></thead>
          <tbody>
            {ENDPOINTS.map((e) => (
              <tr key={e.path}><td><span className="dc-m">{e.method}</span> <code>{e.path}</code></td><td>{e.limit}</td><td>{e.body}</td><td>{e.returns}</td></tr>
            ))}
          </tbody>
        </table>

        <h2>Seal and verify</h2>
        <p className="bp-p">A sealed report is signed only after the server has examined the evidence itself and reproduced the findings, so a client cannot get a signature on findings it made up. Verification needs no account: it checks the seal against the public key, re-renders the report PDF from the machine-readable report attached to it and requires the result to be byte-identical, and, given the evidence, compares its SHA-256 with the one the report records.</p>
        <pre className="dc-code">{`curl ${ORIGIN}/api/v1/keys
curl -F report=@report.pdf -F evidence=@statement.pdf ${ORIGIN}/api/v1/verify`}</pre>

        <h2>Agents (MCP)</h2>
        <p className="bp-p">An agent that is about to act on a document, approving a loan or accepting a certificate, can ask Erstwhile first.</p>
        <pre className="dc-code">{`{ "mcpServers": { "erstwhile": { "url": "${ORIGIN}/api/mcp" } } }`}</pre>
        <p className="bp-p">Tools: <code>analyze_pdf</code> (examination and evaluation), <code>recover_revisions</code> (each earlier revision as its own PDF), <code>verify_report</code> (seal, rendering and evidence checks). Over stdio, the local server reads files from a directory you allow with <code>ERSTWHILE_EVIDENCE_DIR</code>.</p>

        <h2>Command line</h2>
        <pre className="dc-code">{`erstwhile analyze statement.pdf --report report.pdf
erstwhile revisions statement.pdf --out revisions/
erstwhile verify report.pdf --evidence statement.pdf --key <public key>`}</pre>
      </main>
    </div>
  );
}
