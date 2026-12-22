import { CALIBRATIONS, groupLikelihoodRatio } from '@erstwhile/engine';
import site from '@/data/site.json';
import '@/components/landing/landing.css';
import './benchmark.css';

export const metadata = { title: 'Benchmark · Erstwhile' };

type Rate = { hit: number; n: number };
type Headline = { test: { altered: number; original: number }; ours: { tpr: Rate; fpr: Rate }; metadataBaseline: { tpr: Rate; fpr: Rate }; vlmBaseline: { tpr: Rate; fpr: Rate }; originalsRecovered: Rate; arithmetic?: { reprinted: Rate; genuine: Rate }; byVariant: Record<string, { n: number; ours: Rate; recovered: Rate; medianLog10Lr: number | null }> };
const f = (r?: Rate) => (r && r.n ? `${r.hit} / ${r.n}` : '–');
const p = (r?: Rate) => (r && r.n ? `${((100 * r.hit) / r.n).toFixed(1)}%` : '');

const VARIANTS: [string, string][] = [
  ['T1', 'Content edited and saved over the original (incremental update)'],
  ['T2', 'White box painted over a figure, new figure typed on top, saved over'],
  ['T3', 'White box and retype, then re-saved in full by an online editor'],
  ['T4', 'Typewriter comment annotation placed over a figure'],
  ['T5', 'Figure retyped in a different or unembedded font'],
  ['T6', 'Content edited after a digital signature'],
  ['T7', 'Edited at the source and printed again to a fresh PDF'],
  ['B1', 'Genuine · a form field filled in afterwards'],
  ['B2', 'Genuine · reviewer highlight and note'],
  ['B3', 'Genuine · countersigned'],
  ['B4', 'Genuine · re-saved by an optimiser (linearised)'],
  ['B5', 'Genuine · metadata title changed'],
  ['B6', 'Genuine · re-saved by an online tool, content unchanged'],
  ['none', 'Genuine · untouched'],
];

export default function Benchmark() {
  const L = site.layout as Headline | null;
  const M = site.model as Headline | null;
  return (
    <div className="lp bench-page">
      <header className="bp-nav"><a href="/" className="bp-brand">Erstwhile</a><nav><a href="/app">Workbench</a><a href="/verify">Verify a report</a><a href="/docs">API</a><a href="https://github.com/RaYYeR220/erstwhile">Source</a></nav></header>
      <main className="bp">
        <h1>Benchmark</h1>
        <p className="bp-lede">{site.corpus.documents} documents of five kinds, generated so that every label is known: {site.corpus.altered} altered with {site.corpus.techniques} techniques, {site.corpus.original} genuine, of which most carry a benign later update. Detector groups were calibrated on one half; every figure below is from the other half, which the calibration never saw. Every number on this page is read from the evaluation output.</p>

        {L && (
          <>
            <h2>Against simple alternatives</h2>
            <table className="bp-t">
              <thead><tr><th></th><th>Altered flagged</th><th></th><th>Genuine flagged</th><th></th><th>Original recovered</th></tr></thead>
              <tbody>
                <tr className="us"><td>Erstwhile, fully offline</td><td>{f(L.ours.tpr)}</td><td>{p(L.ours.tpr)}</td><td>{f(L.ours.fpr)}</td><td>{p(L.ours.fpr)}</td><td>{f(L.originalsRecovered)}</td></tr>
                {M && <tr className="us"><td>Erstwhile, model transcribes the ledger</td><td>{f(M.ours.tpr)}</td><td>{p(M.ours.tpr)}</td><td>{f(M.ours.fpr)}</td><td>{p(M.ours.fpr)}</td><td>{f(M.originalsRecovered)}</td></tr>}
                {L.vlmBaseline.tpr.n > 0 && <tr><td>Frontier vision model shown page 1 and asked</td><td>{f(L.vlmBaseline.tpr)}</td><td>{p(L.vlmBaseline.tpr)}</td><td>{f(L.vlmBaseline.fpr)}</td><td>{p(L.vlmBaseline.fpr)}</td><td>–</td></tr>}
                <tr><td>“Modified date or producer differs”</td><td>{f(L.metadataBaseline.tpr)}</td><td>{p(L.metadataBaseline.tpr)}</td><td>{f(L.metadataBaseline.fpr)}</td><td>{p(L.metadataBaseline.fpr)}</td><td>–</td></tr>
              </tbody>
            </table>
            <p className="bp-note">Flagged means the likelihood ratio favours alteration and exceeds 10 (ENFSI “moderate support” or stronger). Recovered means the exact original string of the altered field was read back out of the file.</p>

            {M?.arithmetic && L.arithmetic && (
              <>
                <h2>What model assistance adds, and what it costs</h2>
                <table className="bp-t">
                  <thead><tr><th></th><th>Offline</th><th>Model reads the ledger</th></tr></thead>
                  <tbody>
                    <tr><td>Arithmetic break found in a re-printed document (no edit history at all)</td><td>{f(L.arithmetic.reprinted)}</td><td>{f(M.arithmetic.reprinted)}</td></tr>
                    <tr><td>Arithmetic finding raised on a genuine document</td><td>{f(L.arithmetic.genuine)}</td><td>{f(M.arithmetic.genuine)}</td></tr>
                    <tr><td>Comment laid over a figure, flagged</td><td>{f(L.byVariant.T4?.ours)}</td><td>{f(M.byVariant.T4?.ours)}</td></tr>
                  </tbody>
                </table>
                <p className="bp-note">The model finds the broken sum in more re-printed documents without raising a single false one, and the examiner sees each break as a finding. Weighed with everything else it is not enough to flag a re-print: every structural group is silent on such a file, and that silence counts against alteration. The model&rsquo;s reading also costs detections of comment overlays, because the text under the comment still adds up and a consistent ledger counts as evidence for the original. Both effects are shown here rather than tuned away; the offline figures are the ones to hold Erstwhile to.</p>
              </>
            )}

            <h2>By technique</h2>
            <table className="bp-t">
              <thead><tr><th>Document</th><th>n</th><th>Flagged, offline</th>{M && <th>Flagged, with model ledger</th>}<th>Recovered</th><th>Median log₁₀ LR</th></tr></thead>
              <tbody>
                {VARIANTS.map(([k, label]) => {
                  const v = L.byVariant[k];
                  if (!v) return null;
                  return (
                    <tr key={k} className={k.startsWith('T') ? '' : 'gen'}>
                      <td>{label}</td><td>{v.n}</td><td>{f(v.ours)}</td>{M && <td>{f(M.byVariant[k]?.ours)}</td>}<td>{k.startsWith('T') ? f(v.recovered) : '–'}</td><td>{v.medianLog10Lr ?? '–'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}

        {site.lab && (() => {
          type LabRow = { model: string; documents: number; jsonValid: number; rowCountAccuracy: number; fieldF1: number; groundedFieldF1: number; arithmeticVerdictAgreement: number; meanLatencyMs: number } | null;
          const lab = site.lab as { heldOut: number; base: LabRow; tuned: LabRow; hosted: LabRow };
          const pc = (x: number) => `${(100 * x).toFixed(1)}%`;
          const rows: [string, LabRow][] = [['Qwen3.5-2B, base', lab.base], ['erstwhile-ledger-2b: Qwen3.5-2B fine-tuned with Adaption AutoScientist, runs locally (1.3 GB)', lab.tuned], ['gemma-4-26b-a4b-it, hosted by Adaption', lab.hosted]];
          return (
            <>
              <h2>Lab mode: a model on the examiner&rsquo;s own machine</h2>
              <p className="bp-p">For a laboratory that cannot send even masked text out, the ledger can be read by a 2-billion-parameter model fine-tuned on the same task and served locally. Held-out: {lab.heldOut} documents generated separately from the benchmark corpus. <a href="https://huggingface.co/Rayyer220/erstwhile-ledger-2b">Weights</a> · <a href="https://github.com/RaYYeR220/erstwhile/tree/main/model">training and evaluation</a></p>
              <table className="bp-t">
                <thead><tr><th>Model</th><th>Documents</th><th>Valid JSON</th><th>Exact row count</th><th>Field F1</th><th>F1 after grounding</th><th>Arithmetic as gold</th><th>Mean time</th></tr></thead>
                <tbody>
                  {rows.filter(([, r]) => r).map(([name, r]) => (
                    <tr key={name} className={r === lab.tuned ? 'us' : ''}><td>{name}</td><td>{r!.documents}</td><td>{pc(r!.jsonValid)}</td><td>{pc(r!.rowCountAccuracy)}</td><td>{r!.fieldF1.toFixed(3)}</td><td>{r!.groundedFieldF1.toFixed(3)}</td><td>{pc(r!.arithmeticVerdictAgreement)}</td><td>{(r!.meanLatencyMs / 1000).toFixed(1)} s</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="bp-note">The untuned base model was run on {lab.base?.documents} of the held-out documents only: it often writes until the token limit. All documents here are generated; nothing in this table was measured on real files.</p>
            </>
          );
        })()}

        <h2>How the evidence is weighed</h2>
        <p className="bp-p">Each group of detectors reports one outcome, fired or silent. Its likelihood ratio is the probability of that outcome among altered documents divided by its probability among genuine ones, measured on the calibration half with +½ smoothing. Groups are multiplied as independent lines of evidence, with one exception: a document produced afresh (edited at its source and printed again) silences every structural group at once, so when all four are silent their silence is weighed once, at the rate measured for that pattern. The product is capped at 10⁶ in either direction and stated on the ENFSI verbal scale: 2–10 weak, 10–100 moderate, 100–1,000 moderately strong, 1,000–10,000 strong, 10,000–1,000,000 very strong; between ½ and 2 the findings support neither proposition.</p>
        {(['layout', 'model'] as const).map((mode) => (
          <div key={mode}>
            <h3 className="bp-h3">{mode === 'layout' ? 'Calibration, offline' : 'Calibration, with a model-read ledger'} <code>{CALIBRATIONS[mode].version}</code></h3>
            <table className="bp-t">
              <thead><tr><th>Group</th><th>Fired on altered</th><th>Fired on genuine</th><th>LR when fired</th><th>LR when silent</th></tr></thead>
              <tbody>
                {CALIBRATIONS[mode].groups.map((g) => (
                  <tr key={g.id}><td>{g.id.replace('-', ' ')}</td><td>{g.tp} / {g.tp + g.fn}</td><td>{g.fp} / {g.fp + g.tn}</td><td>{groupLikelihoodRatio(g, true).toPrecision(3)}</td><td>{groupLikelihoodRatio(g, false).toPrecision(3)}</td></tr>
                ))}
                {(() => {
                  const j = CALIBRATIONS[mode].jointSilence;
                  return j ? <tr key="joint"><td>all four structural groups silent</td><td>{j.tp} / {j.tp + j.fn}</td><td>{j.fp} / {j.fp + j.tn}</td><td>{groupLikelihoodRatio(j, true).toPrecision(3)}</td><td>– (groups weighed one by one)</td></tr> : null;
                })()}
              </tbody>
            </table>
          </div>
        ))}

        <h2>Limits of this benchmark</h2>
        <ul className="bp-ul">
          <li>The documents are generated. Real issuers, real editors and real forgers vary more; real-world rates of each trace will differ from these.</li>
          <li>Apart from the joint silence of the structural groups, detector groups are treated as independent, which they are not entirely; the cap at 10⁶ bounds how far that can push a conclusion.</li>
          <li>A document edited at its source and printed again carries no edit history. Only the arithmetic and date checks can catch it, and only when the edit breaks a sum.</li>
          <li>The corpus generator, the labels and the scripts that produced every figure are in the repository (<code>corpus/</code>, <code>eval/</code>).</li>
        </ul>
      </main>
    </div>
  );
}
