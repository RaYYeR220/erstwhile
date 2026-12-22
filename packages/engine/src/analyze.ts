import { parsePdf, type ParsedPdf } from './bytes/revisions';
import { closeContext, createContext } from './detectors/context';
import { DETECTORS } from './detectors/index';
import { buildLayout, type Layout } from './detectors/layout';
import { PdfOpenError } from './pdf/view';
import { evaluate } from './score/evaluate';
import type { AnalysisResult, Calibration, DetectorResult, Finding, LedgerExtraction, RenderBackend } from './types';
import { sha256Hex } from './util/hash';
import { ENGINE_VERSION } from './version';

export interface AnalyzeOptions {
  calibration?: Calibration;
  /** Ledger extracted by a language model from `layout`; without it the engine reads ledgers from table headers. */
  ledger?: LedgerExtraction;
  maxPages?: number;
  /** Called before detectors run, so a caller can extract a ledger from the same layout the engine sees. */
  onLayout?: (layout: Layout) => Promise<LedgerExtraction | undefined>;
  /** Enables pixel-level checks (annotation occlusion); without it those checks use geometry only. */
  renderBackend?: RenderBackend;
}

export const DEFAULT_MAX_PAGES = 40;

export async function analyze(bytes: Uint8Array, opts: AnalyzeOptions = {}): Promise<AnalysisResult> {
  const maxPages = opts.maxPages ?? DEFAULT_MAX_PAGES;
  const base: AnalysisResult = {
    engineVersion: ENGINE_VERSION,
    file: { sha256: await sha256Hex(bytes), bytes: bytes.length, pages: 0 },
    truncated: false,
    revisions: [],
    detectors: [],
    findings: [],
    evaluation: null,
  };

  let parsed: ParsedPdf;
  try {
    parsed = await parsePdf(bytes);
  } catch {
    return { ...base, unsupported: 'unparseable' };
  }
  base.revisions = parsed.revisions;
  if (parsed.encrypted) return { ...base, unsupported: 'encrypted' };

  const ctx = createContext(bytes, parsed, maxPages, opts.ledger);
  if (opts.renderBackend) ctx.renderBackend = opts.renderBackend;
  try {
    let pageCount: number;
    try {
      pageCount = (await ctx.open(ctx.last)).pageCount;
    } catch (err) {
      return { ...base, unsupported: err instanceof PdfOpenError ? err.reason : 'unparseable' };
    }
    base.file.pages = pageCount;
    base.truncated = pageCount > maxPages;
    ctx.pages = Array.from({ length: Math.min(pageCount, maxPages) }, (_, i) => i + 1);

    let textRuns = 0;
    for (const n of ctx.pages) textRuns += (await ctx.page(n)).runs.length;
    if (textRuns === 0) return { ...base, unsupported: 'no-text-layer' };

    if (!ctx.ledger && opts.onLayout) {
      const ledger = await opts.onLayout(await buildLayout(ctx)).catch(() => undefined);
      if (ledger) ctx.ledger = ledger;
    }

    const detectors: DetectorResult[] = [];
    for (const d of DETECTORS) {
      try {
        detectors.push(await d.run(ctx));
      } catch (err) {
        detectors.push({ detector: d.id, fired: false, findings: [], skipped: `error: ${(err as Error).message}`.slice(0, 200) });
      }
    }
    let n = 0;
    const findings: Finding[] = [];
    for (const r of detectors) {
      for (const f of r.findings) {
        f.id = `F${++n}`;
        findings.push(f);
      }
    }
    return {
      ...base,
      detectors,
      findings,
      evaluation: opts.calibration ? evaluate(detectors, opts.calibration) : null,
    };
  } finally {
    await closeContext(ctx);
  }
}
