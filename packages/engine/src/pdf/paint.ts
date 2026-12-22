import type { TextRun } from '../types';
import { IDENTITY, apply, bboxOf, multiply, transformBox, type Box, type Matrix } from './matrix';

export type Rgb = [number, number, number];

export type PaintEvent =
  | { kind: 'text'; runIndex: number; bbox: Box; paintIndex: number }
  | { kind: 'fill'; bbox: Box; fill: Rgb | null; paintIndex: number }
  | { kind: 'image'; bbox: Box; paintIndex: number };

export interface FontInfo {
  name: string;
  embedded: boolean;
  fontMatrix: number[];
}

export interface OperatorList {
  fnArray: number[];
  argsArray: unknown[];
}

interface Glyph {
  unicode?: string;
  width?: number;
  isSpace?: boolean;
}

interface GState {
  ctm: Matrix;
  fill: Rgb | null;
  font: string;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  renderMode: number;
}

interface PendingToken {
  chars: string;
  points: [number, number][];
  start: [number, number];
  end: [number, number];
  baseline: number;
  size: number;
  font: string;
  fill: Rgb;
  renderMode: number;
  paintIndex: number;
  /** True when the token was closed by a space or a wide kerning gap. */
  closedByBreak: boolean;
  /** Advance the font's own metrics predict, and the advance actually applied (text space). */
  natural: number;
  actual: number;
  /** Which BT…ET text object drew it; words are only joined within one. */
  textObject: number;
}

export interface PaintResult {
  runs: TextRun[];
  events: PaintEvent[];
}

const FILL_OPS = new Set(['fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke']);

export function parseColor(arg: unknown): Rgb | null {
  if (typeof arg === 'string' && /^#[0-9a-f]{6}$/i.test(arg)) {
    return [parseInt(arg.slice(1, 3), 16), parseInt(arg.slice(3, 5), 16), parseInt(arg.slice(5, 7), 16)];
  }
  if (Array.isArray(arg) && arg.length >= 3 && arg.every((v) => typeof v === 'number')) {
    const [r, g, b] = arg as number[];
    const scale = r! <= 1 && g! <= 1 && b! <= 1 ? 255 : 1;
    return [Math.round(r! * scale), Math.round(g! * scale), Math.round(b! * scale)];
  }
  return null;
}

const isNumberList = (v: unknown): v is ArrayLike<number> =>
  (Array.isArray(v) || ArrayBuffer.isView(v)) && (v as ArrayLike<unknown>).length >= 6 && typeof (v as ArrayLike<unknown>)[0] === 'number';

/** pdf.js passes matrices either inline or wrapped once, as plain arrays or Float32Arrays. */
function asMatrix(arg: unknown): Matrix | null {
  const inner = Array.isArray(arg) && arg.length === 1 ? arg[0] : arg;
  if (isNumberList(inner)) return Array.from(inner).slice(0, 6) as Matrix;
  return null;
}

/**
 * Replays a pdf.js operator list and recovers word-level text tokens with
 * their geometry, colour and paint order, plus the fills and images painted
 * around them. Coordinates are PDF user space.
 */
export function walkOperatorList(
  page: number,
  ops: OperatorList,
  opNames: Record<number, string>,
  fontInfo: (key: string) => FontInfo,
): PaintResult {
  const runs: TextRun[] = [];
  const events: PaintEvent[] = [];
  const stack: GState[] = [];
  let gs: GState = {
    ctm: IDENTITY,
    fill: [0, 0, 0],
    font: '',
    fontSize: 0,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
    renderMode: 0,
  };
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  let paintIndex = 0;
  let textObject = 0;
  let pending: PendingToken | null = null;
  const tokens: PendingToken[] = [];

  const flush = (closedByBreak: boolean) => {
    if (pending && pending.chars.trim().length > 0) {
      pending.closedByBreak = closedByBreak;
      tokens.push(pending);
    }
    pending = null;
  };

  const moveText = (tx: number, ty: number) => {
    tlm = multiply([1, 0, 0, 1, tx, ty], tlm);
    tm = tlm;
  };

  const show = (glyphs: unknown[]) => {
    const info = fontInfo(gs.font);
    const fm0 = info.fontMatrix[0] ?? 0.001;
    const fill = gs.fill ?? [0, 0, 0];
    for (const g of glyphs) {
      if (typeof g === 'number') {
        const tx = (-g / 1000) * gs.fontSize * gs.hScale;
        if (-g / 1000 > 0.25) flush(true);
        else if (pending) (pending as PendingToken).actual += tx;
        tm = multiply([1, 0, 0, 1, tx, 0], tm);
        continue;
      }
      const glyph = (g ?? {}) as Glyph;
      const w = (glyph.width ?? 0) * fm0;
      const isSpace = glyph.isSpace === true || glyph.unicode === ' ';
      const tx = (w * gs.fontSize + gs.charSpacing + (isSpace ? gs.wordSpacing : 0)) * gs.hScale;
      const trm = multiply(tm, gs.ctm);
      const sizeUser = gs.fontSize * Math.hypot(trm[2], trm[3]);
      const origin = apply(trm, 0, gs.rise);
      const endPt = apply(trm, tx / (gs.hScale || 1), gs.rise);
      if (isSpace) {
        flush(true);
      } else {
        const ch = glyph.unicode && glyph.unicode.length > 0 ? glyph.unicode : '\uFFFD';
        const up = (k: number): [number, number] => apply(trm, 0, gs.rise + k * gs.fontSize);
        const down = (k: number): [number, number] => apply(trm, tx / (gs.hScale || 1), gs.rise - k * gs.fontSize);
        if (!pending) {
          pending = {
            chars: '',
            points: [],
            start: origin,
            end: origin,
            baseline: origin[1],
            size: sizeUser,
            font: gs.font,
            fill,
            renderMode: gs.renderMode,
            paintIndex: paintIndex++,
            closedByBreak: false,
            natural: 0,
            actual: 0,
            textObject,
          };
        }
        pending.chars += ch;
        pending.natural += w * gs.fontSize;
        pending.actual += tx;
        pending.points.push(up(0.8), down(0.2), origin, endPt);
        pending.end = endPt;
      }
      tm = multiply([1, 0, 0, 1, tx, 0], tm);
    }
    flush(false);
  };

  for (let i = 0; i < ops.fnArray.length; i++) {
    const name = opNames[ops.fnArray[i]!] ?? '';
    const args = (ops.argsArray[i] ?? []) as unknown[];
    switch (name) {
      case 'save':
        stack.push({ ...gs });
        break;
      case 'restore':
        gs = stack.pop() ?? gs;
        break;
      case 'transform': {
        const m = asMatrix(args);
        if (m) gs.ctm = multiply(m, gs.ctm);
        break;
      }
      case 'paintFormXObjectBegin': {
        stack.push({ ...gs });
        const m = asMatrix(args[0]);
        if (m) gs.ctm = multiply(m, gs.ctm);
        break;
      }
      case 'paintFormXObjectEnd':
        gs = stack.pop() ?? gs;
        break;
      case 'setFillRGBColor':
      case 'setFillColor':
        gs.fill = parseColor(args[0] ?? args) ?? parseColor(args);
        break;
      case 'setFillColorN':
        gs.fill = parseColor(args);
        break;
      case 'setFillGray': {
        const v = typeof args[0] === 'number' ? Math.round(args[0] * 255) : 0;
        gs.fill = [v, v, v];
        break;
      }
      case 'beginText':
        tm = IDENTITY;
        tlm = IDENTITY;
        textObject++;
        break;
      case 'setFont':
        gs.font = String(args[0] ?? '');
        gs.fontSize = Number(args[1] ?? 0);
        break;
      case 'setTextMatrix': {
        const m = asMatrix(args);
        if (m) {
          tm = m;
          tlm = m;
        }
        break;
      }
      case 'moveText':
        moveText(Number(args[0] ?? 0), Number(args[1] ?? 0));
        break;
      case 'setLeadingMoveText':
        gs.leading = -Number(args[1] ?? 0);
        moveText(Number(args[0] ?? 0), Number(args[1] ?? 0));
        break;
      case 'nextLine':
        moveText(0, -gs.leading);
        break;
      case 'setLeading':
        gs.leading = Number(args[0] ?? 0);
        break;
      case 'setCharSpacing':
        gs.charSpacing = Number(args[0] ?? 0);
        break;
      case 'setWordSpacing':
        gs.wordSpacing = Number(args[0] ?? 0);
        break;
      case 'setHScale':
        gs.hScale = Number(args[0] ?? 100) / 100;
        break;
      case 'setTextRise':
        gs.rise = Number(args[0] ?? 0);
        break;
      case 'setTextRenderingMode':
        gs.renderMode = Number(args[0] ?? 0);
        break;
      case 'showText':
      case 'showSpacedText':
        show((args[0] as unknown[]) ?? []);
        break;
      case 'nextLineShowText':
        moveText(0, -gs.leading);
        show((args[0] as unknown[]) ?? []);
        break;
      case 'nextLineSetSpacingShowText':
        gs.wordSpacing = Number(args[0] ?? 0);
        gs.charSpacing = Number(args[1] ?? 0);
        moveText(0, -gs.leading);
        show((args[2] as unknown[]) ?? []);
        break;
      case 'constructPath': {
        // pdf.js ≥ 5: [paintOp, [pathData], minMax]; older: [ops, coords, minMax] + a separate paint op.
        const paintOp = typeof args[0] === 'number' ? opNames[args[0]] : undefined;
        const minMax = args[2] as ArrayLike<number> | undefined;
        if (paintOp && FILL_OPS.has(paintOp) && minMax && minMax.length >= 4) {
          const box = transformBox(gs.ctm, [minMax[0]!, minMax[1]!, minMax[2]!, minMax[3]!]);
          events.push({ kind: 'fill', bbox: box, fill: gs.fill, paintIndex: paintIndex++ });
        }
        break;
      }
      case 'paintImageXObject':
      case 'paintInlineImageXObject':
      case 'paintImageMaskXObject':
      case 'paintJpegXObject':
        events.push({ kind: 'image', bbox: transformBox(gs.ctm, [0, 0, 1, 1]), paintIndex: paintIndex++ });
        break;
      default:
        break;
    }
  }

  const merged = mergeTokens(tokens);
  for (const t of merged) {
    const box = bboxOf(t.points);
    const info = fontInfo(t.font);
    const run: TextRun = {
      page,
      str: t.chars,
      x: box[0],
      y: box[1],
      w: box[2] - box[0],
      h: box[3] - box[1],
      baseline: t.baseline,
      size: t.size,
      fontKey: t.font,
      fontName: stripSubset(info.name),
      subsetTag: subsetTagOf(info.name),
      embedded: info.embedded,
      renderMode: t.renderMode,
      fill: t.fill,
      paintIndex: t.paintIndex,
      spacing: t.natural > 0 ? t.actual / t.natural : 1,
    };
    events.push({ kind: 'text', runIndex: runs.length, bbox: box, paintIndex: t.paintIndex });
    runs.push(run);
  }
  events.sort((a, b) => a.paintIndex - b.paintIndex);
  return { runs, events };
}

/** Joins tokens a producer split across show operators (Chromium splits "01-1" + "1-2026"). */
function mergeTokens(tokens: PendingToken[]): PendingToken[] {
  const out: PendingToken[] = [];
  for (const t of tokens) {
    const prev = out[out.length - 1];
    if (
      prev &&
      !prev.closedByBreak &&
      prev.font === t.font &&
      Math.abs(prev.size - t.size) < 0.01 &&
      prev.renderMode === t.renderMode &&
      prev.fill.join() === t.fill.join() &&
      Math.abs(prev.baseline - t.baseline) < 0.05 * t.size &&
      prev.textObject === t.textObject &&
      Math.abs(t.start[0] - prev.end[0]) < 0.15 * t.size
    ) {
      prev.chars += t.chars;
      prev.natural += t.natural;
      prev.actual += t.actual;
      prev.points.push(...t.points);
      prev.end = t.end;
      prev.closedByBreak = t.closedByBreak;
    } else {
      out.push(t);
    }
  }
  return out;
}

export function subsetTagOf(name: string): string | null {
  const m = /^([A-Z]{6})\+/.exec(name);
  return m ? m[1]! : null;
}

export function stripSubset(name: string): string {
  return name.replace(/^[A-Z]{6}\+/, '');
}
