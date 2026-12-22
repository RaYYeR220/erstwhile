import type { RenderBackend, TextRun } from '../types';
import type { Box } from './matrix';
import { walkOperatorList, type FontInfo, type PaintEvent } from './paint';
import { documentParams, getPdfjs } from './pdfjs';

export interface AnnotationInfo {
  subtype: string;
  rect: Box;
  contents: string;
  fieldType: string | null;
  hasAppearance: boolean;
  backgroundColor: [number, number, number] | null;
  fieldValue: string | null;
}

export interface PageView {
  number: number;
  /** MediaBox/CropBox view in user space [x0, y0, x1, y1]. */
  view: Box;
  runs: TextRun[];
  events: PaintEvent[];
  annotations: AnnotationInfo[];
}

export interface RenderedPage {
  width: number;
  height: number;
  scale: number;
  view: Box;
  /** pdf.js viewport transform: user space → pixels (accounts for /Rotate and the MediaBox origin). */
  transform: [number, number, number, number, number, number];
  data: Uint8ClampedArray;
}

export interface PdfView {
  pageCount: number;
  info: Record<string, string>;
  xmp: string | null;
  page(n: number): Promise<PageView>;
  render(n: number, scale: number, backend: RenderBackend, opts?: { annotations?: boolean }): Promise<RenderedPage>;
  destroy(): Promise<void>;
}

interface PdfjsPage {
  view: number[];
  getOperatorList(opts?: object): Promise<{ fnArray: number[]; argsArray: unknown[] }>;
  getAnnotations(opts?: object): Promise<Record<string, unknown>[]>;
  getViewport(opts: { scale: number }): { width: number; height: number; transform: number[] };
  render(opts: object): { promise: Promise<void> };
  commonObjs: { get(key: string): unknown; has?(key: string): boolean };
  cleanup?(): void;
}

let opNamesCache: Record<number, string> | null = null;

/** Upper bound on pixels per rendered page (24 Mpx ≈ A4 at 600 dpi). */
export const MAX_RENDER_PIXELS = 24_000_000;
/** Upper bound on either side of a rendered page, in pixels. */
export const MAX_RENDER_SIDE = 16_384;

export class PdfOpenError extends Error {
  constructor(
    readonly reason: 'encrypted' | 'unparseable',
    message: string,
  ) {
    super(message);
  }
}

export async function openPdf(bytes: Uint8Array): Promise<PdfView> {
  const pdfjs = await getPdfjs();
  if (!opNamesCache) {
    opNamesCache = Object.fromEntries(Object.entries(pdfjs.OPS).map(([k, v]) => [v as number, k]));
  }
  const opNames = opNamesCache;
  // pdf.js 6 no longer compiles font glyphs with eval (the isEvalSupported switch was removed with
  // that code path), so untrusted fonts never reach Function(). The version is pinned exactly.
  const task = pdfjs.getDocument({
      data: bytes.slice(),
      verbosity: 0,
      fontExtraProperties: true,
      useSystemFonts: false,
      stopAtErrors: false,
      ...documentParams(),
  });
  let doc: Awaited<(typeof task)['promise']>;
  try {
    doc = await task.promise;
  } catch (err) {
    const name = (err as { name?: string }).name ?? '';
    if (name === 'PasswordException') throw new PdfOpenError('encrypted', 'Document is password-protected');
    throw new PdfOpenError('unparseable', (err as Error).message);
  }

  const meta = await doc.getMetadata().catch(() => null);
  const info: Record<string, string> = {};
  for (const [k, v] of Object.entries((meta?.info ?? {}) as Record<string, unknown>)) {
    if (typeof v === 'string') info[k] = v;
  }
  const rawXmp = (meta?.metadata as { getRaw?: () => string } | null | undefined)?.getRaw?.() ?? null;

  const pages = new Map<number, Promise<PageView>>();

  const loadPage = async (n: number): Promise<PageView> => {
    const page = (await doc.getPage(n)) as unknown as PdfjsPage;
    const ops = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
    const fontInfo = (key: string): FontInfo => {
      try {
        const f = page.commonObjs.get(key) as { name?: string; missingFile?: boolean; fontMatrix?: number[] } | undefined;
        return { name: f?.name ?? key, embedded: f ? !f.missingFile : false, fontMatrix: f?.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0] };
      } catch {
        return { name: key, embedded: false, fontMatrix: [0.001, 0, 0, 0.001, 0, 0] };
      }
    };
    const { runs, events } = walkOperatorList(n, ops, opNames, fontInfo);
    const rawAnnots = await page.getAnnotations({ intent: 'display' }).catch(() => []);
    const annotations: AnnotationInfo[] = rawAnnots.map((a) => {
      const contentsObj = a.contentsObj as { str?: string } | undefined;
      const bg = a.backgroundColor as ArrayLike<number> | null | undefined;
      return {
        subtype: String(a.subtype ?? ''),
        rect: (Array.from((a.rect as ArrayLike<number>) ?? [0, 0, 0, 0]) as Box),
        contents: contentsObj?.str ?? (typeof a.contents === 'string' ? a.contents : ''),
        fieldType: typeof a.fieldType === 'string' ? a.fieldType : null,
        hasAppearance: a.hasAppearance === true,
        backgroundColor: bg && bg.length >= 3 ? [bg[0]!, bg[1]!, bg[2]!] : null,
        fieldValue: typeof a.fieldValue === 'string' ? a.fieldValue : Array.isArray(a.fieldValue) ? a.fieldValue.join(', ') : null,
      };
    });
    return { number: n, view: page.view.slice(0, 4) as Box, runs, events, annotations };
  };

  return {
    pageCount: doc.numPages,
    info,
    xmp: rawXmp,
    page(n) {
      let p = pages.get(n);
      if (!p) {
        p = loadPage(n);
        pages.set(n, p);
      }
      return p;
    },
    async render(n, requestedScale, backend, opts = {}) {
      const page = (await doc.getPage(n)) as unknown as PdfjsPage;
      const unit = page.getViewport({ scale: 1 });
      if (!Number.isFinite(unit.width) || !Number.isFinite(unit.height) || unit.width <= 0 || unit.height <= 0) {
        throw new Error(`Page ${n} has no drawable area`);
      }
      if (!Number.isFinite(requestedScale) || requestedScale <= 0) throw new Error('Render scale must be positive');
      // Hostile MediaBoxes can ask for gigapixel or extremely elongated canvases; cap both.
      const scale = Math.min(
        requestedScale,
        Math.sqrt(MAX_RENDER_PIXELS / (unit.width * unit.height)),
        MAX_RENDER_SIDE / unit.width,
        MAX_RENDER_SIDE / unit.height,
      );
      const viewport = page.getViewport({ scale });
      const width = Math.max(1, Math.ceil(viewport.width));
      const height = Math.max(1, Math.ceil(viewport.height));
      if (width > MAX_RENDER_SIDE || height > MAX_RENDER_SIDE || width * height > MAX_RENDER_PIXELS) {
        throw new Error(`Page ${n} exceeds the render budget`);
      }
      const canvas = backend.createCanvas(width, height);
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      const annotationMode = opts.annotations === false ? pdfjs.AnnotationMode.DISABLE : pdfjs.AnnotationMode.ENABLE;
      await page.render({ canvas, canvasContext: ctx, viewport, annotationMode }).promise;
      const img = ctx.getImageData(0, 0, width, height);
      return { width, height, scale, view: page.view.slice(0, 4) as Box, transform: viewport.transform.slice(0, 6) as RenderedPage['transform'], data: img.data };
    },
    async destroy() {
      await task.destroy();
    },
  };
}
