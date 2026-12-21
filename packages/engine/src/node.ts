import { createCanvas } from '@napi-rs/canvas';
import type { RenderBackend } from './types';

/** Node rendering backend; browsers use OffscreenCanvas instead. */
export const nodeRenderBackend: RenderBackend = {
  createCanvas(width, height) {
    return createCanvas(width, height) as unknown as ReturnType<RenderBackend['createCanvas']>;
  },
};

export * from './index';
