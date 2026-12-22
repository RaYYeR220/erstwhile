'use client';

import { setPdfjs, type RenderBackend } from '@erstwhile/engine';

let ready: Promise<void> | null = null;

/** Loads pdf.js once and points it at its own worker; the engine itself runs on the page. */
export function ensureEngine(): Promise<void> {
  ready ??= (async () => {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    setPdfjs(pdfjs as never);
  })();
  return ready;
}

export const domBackend: RenderBackend = {
  createCanvas(width, height) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c as unknown as ReturnType<RenderBackend['createCanvas']>;
  },
};
