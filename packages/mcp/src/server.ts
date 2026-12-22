import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ENGINE_VERSION,
  analyze,
  diffRevisionText,
  parsePdf,
  sha256Hex,
  verifyChain,
  verifySeal,
  type AnalysisResult,
  type Calibration,
  type ReportDocument,
} from '@erstwhile/engine';

export const MAX_PDF_BYTES = 25 * 1024 * 1024;

export interface ServerOptions {
  calibration?: Calibration;
  /** Public key that seals this deployment's reports, used by verify_report when none is given. */
  publicKey?: string;
  /**
   * Lets the stdio server read local files; the HTTP endpoint never does. The
   * implementation must refuse anything that is not a regular .pdf file within
   * the size cap (see `readLocalPdf`).
   */
  readFile?: (path: string) => Promise<Uint8Array>;
}

const pdfInput = {
  pdf_base64: z.string().optional().describe('The PDF as base64.'),
  path: z.string().optional().describe('Local file path (only when running on the examiner’s machine).'),
};

async function loadPdf(args: { pdf_base64?: string | undefined; path?: string | undefined }, opts: ServerOptions): Promise<Uint8Array> {
  if (args.pdf_base64) {
    if (args.pdf_base64.length > Math.ceil(MAX_PDF_BYTES / 3) * 4 + 4) throw new Error('PDF exceeds 25 MB');
    return new Uint8Array(Buffer.from(args.pdf_base64, 'base64'));
  }
  if (args.path) {
    if (!opts.readFile) throw new Error('This server does not read local files; send pdf_base64');
    return opts.readFile(args.path);
  }
  throw new Error('Provide pdf_base64 or path');
}

function brief(r: AnalysisResult) {
  return {
    file: r.file,
    unsupported: r.unsupported ?? null,
    evaluation: r.evaluation
      ? { conclusion: r.evaluation.phrase, likelihoodRatio: r.evaluation.lr, band: r.evaluation.band, incomplete: r.evaluation.incomplete }
      : null,
    recovered: r.findings.flatMap((f) => (f.recovered ? [f.recovered] : [])),
    findings: r.findings.map((f) => ({ id: f.id, detector: f.detector, title: f.title, detail: f.detail, page: f.page ?? null })),
    revisions: r.revisions.map((v) => ({ index: v.index, byteEnd: v.byteEnd, updateKinds: v.updateKinds, sha256: v.sha256 })),
  };
}

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

export function createErstwhileServer(opts: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: 'erstwhile', version: ENGINE_VERSION });

  server.registerTool(
    'analyze_pdf',
    {
      title: 'Examine a PDF for later alteration',
      description:
        'Runs Erstwhile’s twelve detectors on a born-digital PDF and weighs them as a likelihood ratio on the ENFSI verbal scale. Returns the conclusion sentence, findings, recovered original values and revisions. Never states that a document is forged; it reports support for the proposition that it was altered after it was first produced.',
      inputSchema: pdfInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      const bytes = await loadPdf(args, opts);
      const result = await analyze(bytes, opts.calibration ? { calibration: opts.calibration } : {});
      return text(brief(result));
    },
  );

  server.registerTool(
    'recover_revisions',
    {
      title: 'Recover earlier revisions of a PDF',
      description:
        'Cuts the file at every %%EOF boundary and reports each revision (byte range, SHA-256, kind of update) and, for content updates, the text that differs from the previous revision.',
      inputSchema: pdfInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      const bytes = await loadPdf(args, opts);
      const parsed = await parsePdf(bytes);
      const changes = await diffRevisionText(bytes, parsed);
      return text({
        revisions: parsed.revisions.map((r) => ({ index: r.index, byteStart: r.byteStart, byteEnd: r.byteEnd, updateKinds: r.updateKinds, sha256: r.sha256, objects: r.objects.length })),
        changes,
      });
    },
  );

  server.registerTool(
    'verify_report',
    {
      title: 'Verify an Erstwhile report',
      description: 'Checks a report’s chain of custody, its Ed25519 seal and, if the evidence file is supplied, that the report describes exactly that file.',
      inputSchema: {
        report_json: z.string().describe('The machine-readable report (JSON).'),
        public_key: z.string().regex(/^[0-9a-f]{64}$/i).optional().describe('Ed25519 public key (hex) to check the seal against.'),
        evidence_base64: z.string().optional().describe('The examined PDF as base64.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      if (args.report_json.length > 4 * 1024 * 1024) throw new Error('Report exceeds 4 MB');
      const report = JSON.parse(args.report_json) as ReportDocument;
      const chain = await verifyChain(report.custody ?? []);
      const key = args.public_key ?? opts.publicKey;
      const seal = report.seal && key ? await verifySeal(report, key) : { ok: false, reason: report.seal ? 'no-public-key' : 'unsealed' };
      let evidence: 'match' | 'different' | 'not-checked' = 'not-checked';
      if (args.evidence_base64) {
        const h = await sha256Hex(new Uint8Array(Buffer.from(args.evidence_base64, 'base64')));
        evidence = h === report.evidence?.sha256 ? 'match' : 'different';
      }
      return text({ reportId: report.reportId, custody: chain, seal, evidence });
    },
  );

  return server;
}
