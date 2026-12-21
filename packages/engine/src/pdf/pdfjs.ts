type PdfjsModule = typeof import('pdfjs-dist');

let modulePromise: Promise<PdfjsModule> | null = null;

/** The browser build injects its own pdf.js (with a worker port); Node falls back to the legacy build. */
export function setPdfjs(mod: PdfjsModule): void {
  modulePromise = Promise.resolve(mod);
}

export function getPdfjs(): Promise<PdfjsModule> {
  if (!modulePromise) {
    modulePromise = import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfjsModule>;
  }
  return modulePromise;
}
