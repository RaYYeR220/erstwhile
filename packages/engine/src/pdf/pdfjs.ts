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
    modulePromise = import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfjsModule>;
  }
  return modulePromise;
}

export function documentParams(): Record<string, unknown> {
  return extraParams;
}
