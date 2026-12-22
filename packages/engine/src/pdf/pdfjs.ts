/// <reference path="./pdfjs-worker.d.ts" />
type PdfjsModule = typeof import('pdfjs-dist');

let modulePromise: Promise<PdfjsModule> | null = null;
let extraParams: Record<string, unknown> = {};

/**
 * The browser build injects its own pdf.js (with a worker port) and any
 * document options its environment needs, such as `disableFontFace` inside a
 * Web Worker. Node falls back to the legacy build.
 */
export function setPdfjs(mod: PdfjsModule, documentParams: Record<string, unknown> = {}): void {
  modulePromise = Promise.resolve(mod);
  extraParams = documentParams;
}

export function getPdfjs(): Promise<PdfjsModule> {
  if (!modulePromise) {
    // In Node the worker runs on the main thread. Importing it by name (rather than letting pdf.js
    // load it from a relative path at run time) keeps it visible to bundlers and file tracing.
    modulePromise = (async () => {
      const [mod, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.mjs')]);
      const g = globalThis as { pdfjsWorker?: unknown };
      g.pdfjsWorker ??= worker;
      return mod as unknown as PdfjsModule;
    })();
  }
  return modulePromise;
}

export function documentParams(): Record<string, unknown> {
  return extraParams;
}
