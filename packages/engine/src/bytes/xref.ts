import { decodeParms, inflate, unpredict } from './inflate';
import { Lexer, dictGet, isDict, isName, isRef, numberOf, type PdfDict, type PdfValue } from './lexer';

export type XrefEntry =
  | { type: 'free'; num: number; gen: number }
  | { type: 'offset'; num: number; gen: number; offset: number }
  | { type: 'compressed'; num: number; stream: number; index: number };

export interface XrefSection {
  kind: 'table' | 'stream';
  offset: number;
  entries: XrefEntry[];
  trailer: PdfDict;
  /** Hybrid-reference files carry an extra xref stream pointed to by /XRefStm. */
  hybridStream?: XrefSection;
}

export function toLatin1(bytes: Uint8Array): string {
  let out = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return out;
}

/** Reads `N G obj` header at `offset`; returns the dictionary and stream bounds if present. */
export function readIndirectObject(
  src: string,
  offset: number,
): { num: number; gen: number; value: PdfValue; streamStart?: number; streamEnd?: number; end: number } | null {
  const lx = new Lexer(src, offset);
  const num = lx.readToken();
  const gen = lx.readToken();
  const kw = lx.readToken();
  if (!/^\d+$/.test(num) || !/^\d+$/.test(gen) || kw !== 'obj') return null;
  let value: PdfValue;
  try {
    value = lx.readValue();
  } catch {
    return null;
  }
  lx.skipSpace();
  if (src.startsWith('stream', lx.pos)) {
    let start = lx.pos + 6;
    if (src[start] === '\r') start++;
    if (src[start] === '\n') start++;
    let length = isDict(value) ? numberOf(dictGet(value, 'Length')) : undefined;
    let end: number;
    if (length !== undefined && src.startsWith('endstream', skipWhite(src, start + length))) {
      end = start + length;
    } else {
      const idx = src.indexOf('endstream', start);
      end = idx < 0 ? src.length : idx;
      while (end > start && (src[end - 1] === '\n' || src[end - 1] === '\r')) end--;
      length = end - start;
    }
    const endobj = src.indexOf('endobj', end);
    return { num: Number(num), gen: Number(gen), value, streamStart: start, streamEnd: end, end: endobj < 0 ? end : endobj + 6 };
  }
  const endobj = src.indexOf('endobj', lx.pos);
  return { num: Number(num), gen: Number(gen), value, end: endobj < 0 ? lx.pos : endobj + 6 };
}

function skipWhite(src: string, pos: number): number {
  while (pos < src.length && /[\s]/.test(src[pos]!)) pos++;
  return pos;
}

export async function decodeStream(bytes: Uint8Array, dict: PdfDict, start: number, end: number): Promise<Uint8Array> {
  let data = bytes.subarray(start, end);
  const filter = dictGet(dict, 'Filter');
  const filters = Array.isArray(filter) ? filter : filter === undefined ? [] : [filter];
  for (const f of filters) {
    if (isName(f, 'FlateDecode') || isName(f, 'Fl')) {
      data = await inflate(data);
      data = unpredict(data, decodeParms(dict));
    } else {
      throw new Error(`Unsupported stream filter ${isName(f) ? f.name : '?'}`);
    }
  }
  return data;
}

export async function parseXrefSection(bytes: Uint8Array, src: string, offset: number): Promise<XrefSection> {
  const lx = new Lexer(src, offset);
  lx.skipSpace();
  if (src.startsWith('xref', lx.pos)) return parseXrefTable(bytes, src, lx.pos);
  return parseXrefStream(bytes, src, offset);
}

async function parseXrefTable(bytes: Uint8Array, src: string, offset: number): Promise<XrefSection> {
  const lx = new Lexer(src, offset + 4);
  const entries: XrefEntry[] = [];
  for (;;) {
    lx.skipSpace();
    if (src.startsWith('trailer', lx.pos)) break;
    const startTok = lx.readToken();
    const countTok = lx.readToken();
    if (!/^\d+$/.test(startTok) || !/^\d+$/.test(countTok)) throw new Error(`Malformed xref subsection at ${lx.pos}`);
    const first = Number(startTok);
    // Every entry occupies 20 bytes, so the remaining data bounds the count.
    const count = Math.min(Number(countTok), Math.floor((src.length - lx.pos) / 18));
    for (let i = 0; i < count; i++) {
      const off = lx.readToken();
      const gen = lx.readToken();
      const flag = lx.readToken();
      if (!/^\d+$/.test(off) || !/^\d+$/.test(gen) || (flag !== 'n' && flag !== 'f')) {
        throw new Error(`Malformed xref entry at ${lx.pos}`);
      }
      const num = first + i;
      if (flag === 'n') entries.push({ type: 'offset', num, gen: Number(gen), offset: Number(off) });
      else entries.push({ type: 'free', num, gen: Number(gen) });
    }
  }
  lx.pos += 'trailer'.length;
  const trailer = lx.readValue();
  if (!isDict(trailer)) throw new Error('Trailer is not a dictionary');
  const section: XrefSection = { kind: 'table', offset, entries, trailer };
  const xrefStm = numberOf(dictGet(trailer, 'XRefStm'));
  if (xrefStm !== undefined && xrefStm < bytes.length) {
    try {
      section.hybridStream = await parseXrefStream(bytes, src, xrefStm);
    } catch {
      /* a broken hybrid stream leaves the classic table authoritative */
    }
  }
  return section;
}

async function parseXrefStream(bytes: Uint8Array, src: string, offset: number): Promise<XrefSection> {
  const obj = readIndirectObject(src, offset);
  if (!obj || !isDict(obj.value) || !isName(dictGet(obj.value, 'Type'), 'XRef') || obj.streamStart === undefined) {
    throw new Error(`No xref at offset ${offset}`);
  }
  const dict = obj.value;
  const data = await decodeStream(bytes, dict, obj.streamStart, obj.streamEnd!);
  const w = (dictGet(dict, 'W') as PdfValue[] | undefined)?.map((v) => numberOf(v) ?? 0) ?? [1, 2, 1];
  const size = numberOf(dictGet(dict, 'Size')) ?? 0;
  const indexArr = (dictGet(dict, 'Index') as PdfValue[] | undefined)?.map((v) => numberOf(v) ?? 0) ?? [0, size];
  const rowLen = w.reduce((a, b) => a + b, 0);
  const field = (row: number, col: number): number => {
    let start = row * rowLen;
    for (let c = 0; c < col; c++) start += w[c]!;
    let v = 0;
    for (let i = 0; i < w[col]!; i++) v = v * 256 + (data[start + i] ?? 0);
    return v;
  };
  const entries: XrefEntry[] = [];
  let row = 0;
  for (let k = 0; k + 1 < indexArr.length; k += 2) {
    const first = indexArr[k]!;
    const count = indexArr[k + 1]!;
    for (let i = 0; i < count; i++, row++) {
      if ((row + 1) * rowLen > data.length) break;
      const type = w[0] === 0 ? 1 : field(row, 0);
      const a = field(row, 1);
      const b = w[2] === 0 ? 0 : field(row, 2);
      const num = first + i;
      if (type === 0) entries.push({ type: 'free', num, gen: b });
      else if (type === 1) entries.push({ type: 'offset', num, gen: b, offset: a });
      else if (type === 2) entries.push({ type: 'compressed', num, stream: a, index: b });
    }
  }
  return { kind: 'stream', offset, entries, trailer: dict };
}

export function trailerRef(trailer: PdfDict, key: string): number | undefined {
  const v = dictGet(trailer, key);
  return isRef(v) ? v.num : undefined;
}
