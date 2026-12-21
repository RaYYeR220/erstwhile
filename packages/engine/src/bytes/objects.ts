import { Lexer, dictGet, isDict, isRef, numberOf, type PdfDict, type PdfValue } from './lexer';
import { decodeStream, readIndirectObject, toLatin1, type XrefEntry } from './xref';

export interface ResolvedObject {
  num: number;
  value: PdfValue;
  isStream: boolean;
  /** Byte range of the raw (still encoded) stream data, when the object is a stream. */
  stream?: { start: number; end: number };
  /** Object number of the containing object stream, for compressed objects. */
  inObjectStream?: number;
}

/**
 * The object table as of one revision: every live object number mapped to
 * where its current definition lives. Resolution is lazy and cached.
 */
export class ObjectTable {
  private cache = new Map<number, ResolvedObject | null>();
  /** Object streams currently being decoded: guards against self-referential streams. */
  private decoding = new Set<number>();

  constructor(
    readonly bytes: Uint8Array,
    readonly src: string,
    readonly entries: Map<number, XrefEntry>,
    private readonly objStmCache: Map<number, Promise<Map<number, PdfValue>>>,
  ) {}

  has(num: number): boolean {
    const e = this.entries.get(num);
    return e !== undefined && e.type !== 'free';
  }

  numbers(): number[] {
    return [...this.entries.values()].filter((e) => e.type !== 'free').map((e) => e.num);
  }

  async get(num: number): Promise<ResolvedObject | null> {
    if (this.cache.has(num)) return this.cache.get(num)!;
    const resolved = await this.load(num);
    this.cache.set(num, resolved);
    return resolved;
  }

  async resolve(v: PdfValue | undefined): Promise<PdfValue | undefined> {
    let cur = v;
    for (let hops = 0; hops < 8 && isRef(cur); hops++) cur = (await this.get(cur.num))?.value;
    return cur;
  }

  async resolveDict(v: PdfValue | undefined): Promise<PdfDict | undefined> {
    const r = await this.resolve(v);
    return isDict(r) ? r : undefined;
  }

  async streamBytes(num: number): Promise<Uint8Array | null> {
    const obj = await this.get(num);
    if (!obj?.stream || !isDict(obj.value)) return null;
    try {
      return await decodeStream(this.bytes, obj.value, obj.stream.start, obj.stream.end);
    } catch {
      return null;
    }
  }

  private async load(num: number): Promise<ResolvedObject | null> {
    const entry = this.entries.get(num);
    if (!entry || entry.type === 'free') return null;
    if (entry.type === 'offset') {
      if (entry.offset <= 0 || entry.offset >= this.bytes.length) return null;
      const obj = readIndirectObject(this.src, entry.offset);
      if (!obj || obj.num !== num) return null;
      const resolved: ResolvedObject = { num, value: obj.value, isStream: obj.streamStart !== undefined };
      if (obj.streamStart !== undefined) resolved.stream = { start: obj.streamStart, end: obj.streamEnd! };
      return resolved;
    }
    if (entry.stream === num || this.decoding.has(entry.stream)) return null;
    this.decoding.add(entry.stream);
    let members: Map<number, PdfValue>;
    try {
      members = await this.objectStream(entry.stream);
    } finally {
      this.decoding.delete(entry.stream);
    }
    const value = members.get(num);
    if (value === undefined) return null;
    return { num, value, isStream: false, inObjectStream: entry.stream };
  }

  private objectStream(streamNum: number): Promise<Map<number, PdfValue>> {
    const entry = this.entries.get(streamNum);
    // An object stream must itself live at a byte offset; anything else (including a
    // stream claimed to sit inside another object stream) is malformed or hostile.
    if (!entry || entry.type !== 'offset') return Promise.resolve(new Map());
    const key = entry.offset;
    let p = this.objStmCache.get(key);
    if (!p) {
      p = this.decodeObjectStream(streamNum);
      this.objStmCache.set(key, p);
    }
    return p;
  }

  private async decodeObjectStream(streamNum: number): Promise<Map<number, PdfValue>> {
    const out = new Map<number, PdfValue>();
    const holder = await this.get(streamNum);
    if (!holder?.stream || !isDict(holder.value)) return out;
    const data = await decodeStream(this.bytes, holder.value, holder.stream.start, holder.stream.end).catch(() => null);
    if (!data) return out;
    const text = toLatin1(data);
    const first = Math.min(Math.max(0, numberOf(dictGet(holder.value, 'First')) ?? 0), text.length);
    // Each header pair needs at least 4 characters ("1 0 "), which bounds N by the header length.
    const n = Math.min(Math.max(0, numberOf(dictGet(holder.value, 'N')) ?? 0), Math.floor(first / 4));
    const lx = new Lexer(text, 0, first);
    const pairs: [number, number][] = [];
    for (let i = 0; i < n && lx.pos < first; i++) {
      const objTok = lx.readToken();
      const offTok = lx.readToken();
      if (!/^\d+$/.test(objTok) || !/^\d+$/.test(offTok)) break;
      pairs.push([Number(objTok), Number(offTok)]);
    }
    for (const [objNum, off] of pairs) {
      try {
        out.set(objNum, new Lexer(text, first + off).readValue());
      } catch {
        /* skip a malformed member; the rest of the stream stays usable */
      }
    }
    return out;
  }
}
