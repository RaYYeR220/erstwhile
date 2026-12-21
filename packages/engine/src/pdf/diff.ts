import type { Box } from './matrix';
import type { RenderedPage } from './view';

export interface PixelDiff {
  count: number;
  /** Changed regions in PDF user space. */
  boxes: Box[];
}

/**
 * Compares two renders of the same page and clusters changed pixels into
 * regions. Pixels are bucketed into cells so anti-aliasing noise around a
 * glyph merges into one box per edit.
 */
export function pixelDiff(a: RenderedPage, b: RenderedPage, threshold = 32, cell = 6): PixelDiff {
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const hot = new Uint8Array(cols * rows);
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      const d = Math.max(
        Math.abs(a.data[ia]! - b.data[ib]!),
        Math.abs(a.data[ia + 1]! - b.data[ib + 1]!),
        Math.abs(a.data[ia + 2]! - b.data[ib + 2]!),
      );
      if (d > threshold) {
        count++;
        hot[Math.floor(y / cell) * cols + Math.floor(x / cell)] = 1;
      }
    }
  }
  const seen = new Uint8Array(cols * rows);
  const boxes: Box[] = [];
  for (let i = 0; i < hot.length; i++) {
    if (!hot[i] || seen[i]) continue;
    let c0 = cols;
    let r0 = rows;
    let c1 = -1;
    let r1 = -1;
    const queue = [i];
    seen[i] = 1;
    while (queue.length) {
      const k = queue.pop()!;
      const r = Math.floor(k / cols);
      const c = k % cols;
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
          const kk = rr * cols + cc;
          if (hot[kk] && !seen[kk]) {
            seen[kk] = 1;
            queue.push(kk);
          }
        }
      }
    }
    const px0 = c0 * cell;
    const py0 = r0 * cell;
    const px1 = Math.min(width, (c1 + 1) * cell);
    const py1 = Math.min(height, (r1 + 1) * cell);
    const s = a.scale;
    const [vx0, , , vy1] = a.view;
    boxes.push([vx0 + px0 / s, vy1 - py1 / s, vx0 + px1 / s, vy1 - py0 / s]);
  }
  return { count, boxes };
}
