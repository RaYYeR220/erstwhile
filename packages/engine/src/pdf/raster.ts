import { apply, bboxOf, type Box, type Matrix } from './matrix';
import type { RenderedPage } from './view';

/** A user-space box in a rendering's pixel coordinates (clamped to the image). */
export function boxToPixels(r: RenderedPage, box: Box): Box {
  const m = r.transform as Matrix;
  const [x0, y0, x1, y1] = bboxOf([apply(m, box[0], box[1]), apply(m, box[2], box[1]), apply(m, box[0], box[3]), apply(m, box[2], box[3])]);
  return [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(r.width, Math.ceil(x1)), Math.min(r.height, Math.ceil(y1))];
}

/** A pixel rectangle mapped back to user space. */
export function pixelsToBox(r: RenderedPage, px: Box): Box {
  const [a, b, c, d, e, f] = r.transform;
  const det = a * d - b * c;
  const inv: Matrix = [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
  return bboxOf([apply(inv, px[0], px[1]), apply(inv, px[2], px[1]), apply(inv, px[0], px[3]), apply(inv, px[2], px[3])]);
}
