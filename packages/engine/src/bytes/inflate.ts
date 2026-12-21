import { dictGet, isDict, numberOf, type PdfDict } from './lexer';

/** Hard ceiling for one decoded stream: anything larger is treated as a decompression bomb. */
export const MAX_INFLATED_BYTES = 64 * 1024 * 1024;

export class InflateLimitError extends Error {
  constructor() {
    super(`Decoded stream exceeds ${MAX_INFLATED_BYTES} bytes`);
  }
}

/**
 * zlib inflate using the platform DecompressionStream (browser + Node ≥ 18).
 * Reads chunk by chunk and aborts past MAX_INFLATED_BYTES. Truncated streams
 * (common from some producers) return whatever inflated before the error.
 */
export async function inflate(data: Uint8Array, limit = MAX_INFLATED_BYTES): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let overLimit = false;
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > limit) {
          overLimit = true;
          await reader.cancel().catch(() => undefined);
          break;
        }
        chunks.push(value);
      }
    } catch {
      /* stream ended with an error after yielding partial output */
    }
  })();
  writer.write(data as BufferSource).catch(() => undefined);
  writer.close().catch(() => undefined);
  await pump;
  if (overLimit) throw new InflateLimitError();
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** Undoes PNG (Predictor ≥ 10) and TIFF (2) row predictors. */
export function unpredict(data: Uint8Array, parms: PdfDict | undefined): Uint8Array {
  const predictor = numberOf(dictGet(parms, 'Predictor')) ?? 1;
  if (predictor < 2) return data;
  const colors = numberOf(dictGet(parms, 'Colors')) ?? 1;
  const bpc = numberOf(dictGet(parms, 'BitsPerComponent')) ?? 8;
  const columns = numberOf(dictGet(parms, 'Columns')) ?? 1;
  if (
    !Number.isInteger(colors) || colors < 1 || colors > 32 ||
    ![1, 2, 4, 8, 16].includes(bpc) ||
    !Number.isInteger(columns) || columns < 1
  ) {
    throw new Error('Invalid predictor parameters');
  }
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  if (rowLen > data.length + 1) throw new Error('Predictor row longer than the data');
  if (predictor === 2) {
    const out = data.slice();
    for (let r = 0; r * rowLen < out.length; r++) {
      const rowEnd = Math.min(rowLen, out.length - r * rowLen);
      for (let i = bpp; i < rowEnd; i++) {
        const idx = r * rowLen + i;
        out[idx] = (out[idx]! + out[idx - bpp]!) & 0xff;
      }
    }
    return out;
  }
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  const prev = new Uint8Array(rowLen);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)]!;
    const row = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1));
    const cur = new Uint8Array(rowLen);
    for (let i = 0; i < rowLen; i++) {
      const raw = row[i] ?? 0;
      const left = i >= bpp ? cur[i - bpp]! : 0;
      const up = prev[i]!;
      const upLeft = i >= bpp ? prev[i - bpp]! : 0;
      let v: number;
      switch (type) {
        case 0:
          v = raw;
          break;
        case 1:
          v = raw + left;
          break;
        case 2:
          v = raw + up;
          break;
        case 3:
          v = raw + ((left + up) >> 1);
          break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
          break;
        }
        default:
          v = raw;
      }
      cur[i] = v & 0xff;
    }
    out.set(cur, r * rowLen);
    prev.set(cur);
  }
  return out;
}

export function decodeParms(dict: PdfDict): PdfDict | undefined {
  const p = dictGet(dict, 'DecodeParms') ?? dictGet(dict, 'DP');
  if (isDict(p)) return p;
  if (Array.isArray(p) && isDict(p[0])) return p[0];
  return undefined;
}
