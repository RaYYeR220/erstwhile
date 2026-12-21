import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';
import {
  CustodyLog,
  analyze,
  buildReport,
  conclusionSentence,
  parsePdf,
  publicKeyFor,
  renderReportPdf,
  reportDigest,
  revisionPrefix,
  sha256Hex,
  signDigest,
  verifyChain,
  verifySeal,
  openPdf,
  type AnalysisResult,
  type Calibration,
  type ReportDocument,
} from '@erstwhile/engine';
import { nodeRenderBackend } from '@erstwhile/engine/node';
import { adaptionProvider, draftNarrative, extractLedger, labProvider, type Provider } from '@erstwhile/ai';
import { loadCalibration } from './calibration';

const HELP = `erstwhile — examine a PDF for alterations made after it was first produced

Usage:
  erstwhile analyze <file.pdf> [--json] [--report out.pdf] [--ai adaption|lab|off] [--calibration file.json] [--examiner "Name, Org"]
  erstwhile revisions <file.pdf> [--out dir]
  erstwhile verify <report.pdf|report.json> [--evidence file.pdf] [--key <public key hex>]

Environment:
  ADAPTION_API_KEY        enables --ai adaption (ledger extraction + cited narrative)
  ERSTWHILE_LAB_URL       OpenAI-compatible endpoint of the offline lab model (--ai lab)
  ERSTWHILE_SIGNING_KEY   Ed25519 private key (hex) used to seal reports
`;

function providerFor(mode: string): Provider | null {
  if (mode === 'adaption') {
    const key = process.env.ADAPTION_API_KEY;
    if (!key) throw new Error('ADAPTION_API_KEY is not set');
    return adaptionProvider(key);
  }
  if (mode === 'lab') {
    const url = process.env.ERSTWHILE_LAB_URL;
    if (!url) throw new Error('ERSTWHILE_LAB_URL is not set');
    return labProvider(url);
  }
  return null;
}

function summarise(r: AnalysisResult, fileName: string): string {
  const out: string[] = [];
  out.push(`${fileName}  ·  ${r.file.bytes.toLocaleString('en-US')} bytes  ·  ${r.file.pages} page(s)  ·  ${r.revisions.length} revision(s)`);
  out.push(`sha256 ${r.file.sha256}`);
  if (r.unsupported) {
    out.push(`\nNot examined: ${r.unsupported}.`);
    return out.join('\n');
  }
  if (r.evaluation) {
    out.push(`\n${conclusionSentence(r.evaluation.phrase, r.evaluation.favours)}`);
    out.push(`likelihood ratio ${r.evaluation.lr.toPrecision(3)} (${r.evaluation.band})${r.evaluation.incomplete.length ? `  ·  incomplete: ${r.evaluation.incomplete.join(', ')}` : ''}`);
  } else {
    out.push('\nNo calibration loaded: findings only, no evaluation.');
  }
  const recovered = r.findings.filter((f) => f.recovered);
  if (recovered.length) {
    out.push('\nRecovered from the file:');
    for (const f of recovered) out.push(`  page ${f.recovered!.page}: "${f.recovered!.before}"  →  now "${f.recovered!.after}"`);
  }
  out.push(`\nFindings (${r.findings.length}):`);
  for (const f of r.findings) out.push(`  ${f.id.padEnd(4)} ${f.title}`);
  const silent = r.detectors.filter((d) => !d.fired).map((d) => d.detector.slice(0, 3) + (d.skipped ? `(${d.skipped.split(':')[0]})` : ''));
  out.push(`\nSilent: ${silent.join(' ')}`);
  return out.join('\n');
}

async function cmdAnalyze(file: string, opts: { json?: boolean; report?: string; ai?: string; calibration?: string; examiner?: string }) {
  const bytes = new Uint8Array(await readFile(file));
  const fileName = basename(file);
  const calibration: Calibration | undefined = await loadCalibration(opts.calibration);
  const provider = providerFor(opts.ai ?? (process.env.ADAPTION_API_KEY ? 'adaption' : 'off'));
  const log = new CustodyLog(await sha256Hex(bytes));
  await log.append({ actor: 'erstwhile-cli', action: 'intake', detail: { fileName, bytes: String(bytes.length) } });

  const result = await analyze(bytes, {
    ...(calibration ? { calibration } : {}),
    ...(provider
      ? {
          onLayout: async (layout) => {
            const { ledger, audit } = await extractLedger(layout.lines, provider);
            await log.append({ actor: 'erstwhile-cli', action: 'ai-extract', detail: { model: audit.model, promptSha256: audit.promptSha256, responseSha256: audit.responseSha256 } });
            return ledger;
          },
        }
      : {}),
  });
  await log.append({ actor: 'erstwhile-cli', action: 'analysis', detail: { engine: result.engineVersion, findings: String(result.findings.length), calibration: calibration?.version ?? 'none' } });

  if (opts.json && !opts.report) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }
  process.stdout.write(summarise(result, fileName) + '\n');
  if (!opts.report) return;

  const narrative = provider ? await draftNarrative(result.findings, result.evaluation, provider) : null;
  for (const a of narrative?.audits ?? []) {
    await log.append({ actor: 'erstwhile-cli', action: 'ai-narrate', detail: { model: a.model, promptSha256: a.promptSha256, responseSha256: a.responseSha256 } });
  }
  await log.append({ actor: 'erstwhile-cli', action: 'export', detail: { format: 'pdf' } });
  const [name, organisation] = (opts.examiner ?? '').split(',').map((s) => s.trim());
  const report = await buildReport({
    analysis: result,
    fileName,
    ...(calibration ? { calibration } : {}),
    custody: log.entries,
    examiner: { ...(name ? { name } : {}), ...(organisation ? { organisation } : {}) },
    narrative: narrative
      ? { text: narrative.text, model: narrative.audits[0]?.model ?? null, validated: narrative.ok, attempts: narrative.attempts, note: narrative.ok ? null : 'The drafted narrative did not pass validation and was withheld.' }
      : { text: null, model: null, validated: false, attempts: 0, note: 'No language model was used for this report.' },
  });
  const key = process.env.ERSTWHILE_SIGNING_KEY;
  if (key) {
    const digest = await reportDigest(report);
    report.seal = { algorithm: 'Ed25519', digest, ...(await signDigest(digest, key)) };
  }
  await writeFile(opts.report, await renderReportPdf(report));
  if (opts.json) await writeFile(opts.report.replace(/\.pdf$/i, '') + '.json', JSON.stringify(report, null, 2));
  process.stdout.write(`\nReport written to ${resolve(opts.report)}${report.seal ? ' (sealed)' : ' (unsealed: set ERSTWHILE_SIGNING_KEY to seal)'}\n`);
}

async function cmdRevisions(file: string, opts: { out?: string }) {
  const bytes = new Uint8Array(await readFile(file));
  const parsed = await parsePdf(bytes);
  const out = opts.out ?? `${basename(file, '.pdf')}-revisions`;
  await mkdir(out, { recursive: true });
  for (const r of parsed.revisions) {
    const prefix = revisionPrefix(bytes, r);
    const pdfPath = join(out, `revision-${r.index}.pdf`);
    await writeFile(pdfPath, prefix);
    const view = await openPdf(prefix);
    const img = await view.render(1, 2, nodeRenderBackend);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(img.width, img.height);
    data.data.set(img.data);
    ctx.putImageData(data, 0, 0);
    await writeFile(join(out, `revision-${r.index}-page-1.png`), canvas.toBuffer('image/png'));
    await view.destroy();
    process.stdout.write(`revision ${r.index}: bytes 0–${r.byteEnd}  ${r.updateKinds.join('/')}  sha256 ${r.sha256.slice(0, 16)}…  → ${pdfPath}\n`);
  }
}

async function readReport(file: string): Promise<ReportDocument> {
  const raw = await readFile(file);
  if (file.toLowerCase().endsWith('.json')) return JSON.parse(raw.toString('utf8')) as ReportDocument;
  const { PDFDocument, PDFName, PDFDict, PDFArray, decodePDFRawStream } = await import('pdf-lib');
  const doc = await PDFDocument.load(raw, { updateMetadata: false });
  const names = doc.catalog.lookup(PDFName.of('Names'), PDFDict);
  const files = names.lookup(PDFName.of('EmbeddedFiles'), PDFDict).lookup(PDFName.of('Names'), PDFArray);
  for (let i = 1; i < files.size(); i += 2) {
    const spec = files.lookup(i, PDFDict);
    const ef = spec.lookup(PDFName.of('EF'), PDFDict);
    const stream = ef.lookup(PDFName.of('F')) as Parameters<typeof decodePDFRawStream>[0];
    return JSON.parse(new TextDecoder().decode(decodePDFRawStream(stream).decode())) as ReportDocument;
  }
  throw new Error('No machine-readable report is attached to this PDF');
}

async function cmdVerify(file: string, opts: { evidence?: string; key?: string }) {
  const report = await readReport(file);
  const lines: string[] = [`Report ${report.reportId} · issued ${report.issuedAt}`];
  let ok = true;
  const chain = await verifyChain(report.custody);
  lines.push(`custody chain: ${chain.ok ? `intact (${report.custody.length} entries)` : `BROKEN at entry ${chain.brokenAt}`}`);
  ok &&= chain.ok;
  const key = opts.key ?? (process.env.ERSTWHILE_SIGNING_KEY ? await publicKeyFor(process.env.ERSTWHILE_SIGNING_KEY) : undefined);
  if (report.seal && key) {
    const seal = await verifySeal(report, key);
    lines.push(`seal: ${seal.ok ? 'valid' : `INVALID (${seal.reason})`}`);
    ok &&= seal.ok;
  } else {
    lines.push(`seal: ${report.seal ? 'present, no public key given (--key)' : 'unsealed'}`);
  }
  if (opts.evidence) {
    const h = await sha256Hex(new Uint8Array(await readFile(opts.evidence)));
    const match = h === report.evidence.sha256;
    lines.push(`evidence: ${match ? 'matches the examined file' : `DIFFERENT file (sha256 ${h.slice(0, 16)}…)`}`);
    ok &&= match;
  }
  process.stdout.write(lines.join('\n') + '\n');
  process.exitCode = ok ? 0 : 1;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      report: { type: 'string' },
      ai: { type: 'string' },
      calibration: { type: 'string' },
      examiner: { type: 'string' },
      out: { type: 'string' },
      evidence: { type: 'string' },
      key: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd, file] = positionals;
  if (values.help || !cmd || !file) {
    process.stdout.write(HELP);
    return;
  }
  if (cmd === 'analyze') return cmdAnalyze(file, values);
  if (cmd === 'revisions') return cmdRevisions(file, values);
  if (cmd === 'verify') return cmdVerify(file, values);
  process.stdout.write(HELP);
  process.exitCode = 2;
}

main().catch((err: Error) => {
  process.stderr.write(`erstwhile: ${err.message}\n`);
  process.exitCode = 1;
});
