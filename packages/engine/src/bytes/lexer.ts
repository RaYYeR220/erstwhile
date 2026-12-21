/**
 * A small, forgiving parser for the PDF object syntax we need at the byte
 * level: dictionaries, arrays, names, numbers, strings and indirect
 * references. It reads from a latin1 view of the file so offsets match bytes.
 */

export interface PdfRef {
  kind: 'ref';
  num: number;
  gen: number;
}

export type PdfValue =
  | number
  | boolean
  | null
  | PdfName
  | PdfString
  | PdfRef
  | PdfValue[]
  | PdfDict;

export interface PdfName {
  kind: 'name';
  name: string;
}

export interface PdfString {
  kind: 'string';
  value: string;
  hex: boolean;
}

export interface PdfDict {
  kind: 'dict';
  entries: Map<string, PdfValue>;
}

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIMITERS = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)));

export function isWhite(code: number): boolean {
  return WHITESPACE.has(code);
}

export class Lexer {
  pos: number;

  constructor(
    readonly src: string,
    start = 0,
    readonly limit = src.length,
  ) {
    this.pos = start;
  }

  skipSpace(): void {
    const s = this.src;
    while (this.pos < this.limit) {
      const c = s.charCodeAt(this.pos);
      if (isWhite(c)) {
        this.pos++;
      } else if (c === 0x25 /* % */) {
        while (this.pos < this.limit) {
          const d = s.charCodeAt(this.pos);
          if (d === 0x0a || d === 0x0d) break;
          this.pos++;
        }
      } else {
        break;
      }
    }
  }

  peekKeyword(word: string): boolean {
    this.skipSpace();
    return this.src.startsWith(word, this.pos);
  }

  readToken(): string {
    this.skipSpace();
    const s = this.src;
    const start = this.pos;
    while (this.pos < this.limit) {
      const c = s.charCodeAt(this.pos);
      if (isWhite(c) || DELIMITERS.has(c)) break;
      this.pos++;
    }
    return s.slice(start, this.pos);
  }

  /** Parses one value. Integers followed by `G R` become references. */
  readValue(depth = 0): PdfValue {
    if (depth > 64) throw new Error('PDF object nested too deeply');
    this.skipSpace();
    const s = this.src;
    if (this.pos >= this.limit) throw new Error('Unexpected end of data');
    const c = s[this.pos];
    if (c === '<' && s[this.pos + 1] === '<') return this.readDict(depth);
    if (c === '<') return this.readHexString();
    if (c === '(') return this.readLiteralString();
    if (c === '[') return this.readArray(depth);
    if (c === '/') return this.readName();
    const token = this.readToken();
    if (token === 'true') return true;
    if (token === 'false') return false;
    if (token === 'null') return null;
    if (token === '') {
      this.pos++;
      throw new Error(`Unexpected delimiter ${JSON.stringify(c)} at ${this.pos - 1}`);
    }
    const n = Number(token);
    if (Number.isNaN(n)) throw new Error(`Unexpected token ${JSON.stringify(token)} at ${this.pos}`);
    if (Number.isInteger(n) && n >= 0) {
      const save = this.pos;
      const gen = this.readToken();
      if (/^\d+$/.test(gen)) {
        const r = this.readToken();
        if (r === 'R') return { kind: 'ref', num: n, gen: Number(gen) };
      }
      this.pos = save;
    }
    return n;
  }

  readDict(depth: number): PdfDict {
    this.pos += 2;
    const entries = new Map<string, PdfValue>();
    for (;;) {
      this.skipSpace();
      if (this.pos >= this.limit) throw new Error('Unterminated dictionary');
      if (this.src.startsWith('>>', this.pos)) {
        this.pos += 2;
        return { kind: 'dict', entries };
      }
      const key = this.readValue(depth + 1);
      if (!isName(key)) throw new Error(`Dictionary key is not a name at ${this.pos}`);
      const value = this.readValue(depth + 1);
      entries.set(key.name, value);
    }
  }

  readArray(depth: number): PdfValue[] {
    this.pos += 1;
    const out: PdfValue[] = [];
    for (;;) {
      this.skipSpace();
      if (this.pos >= this.limit) throw new Error('Unterminated array');
      if (this.src[this.pos] === ']') {
        this.pos += 1;
        return out;
      }
      out.push(this.readValue(depth + 1));
    }
  }

  readName(): PdfName {
    this.pos += 1;
    const raw = this.readToken();
    return { kind: 'name', name: raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))) };
  }

  readHexString(): PdfString {
    const end = this.src.indexOf('>', this.pos);
    if (end < 0 || end > this.limit) throw new Error('Unterminated hex string');
    let hex = this.src.slice(this.pos + 1, end).replace(/\s+/g, '');
    if (hex.length % 2) hex += '0';
    let value = '';
    for (let i = 0; i < hex.length; i += 2) value += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    this.pos = end + 1;
    return { kind: 'string', value, hex: true };
  }

  readLiteralString(): PdfString {
    const s = this.src;
    let i = this.pos + 1;
    let level = 1;
    let out = '';
    while (i < this.limit) {
      const ch = s[i]!;
      if (ch === '\\') {
        const next = s[i + 1] ?? '';
        const map: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
        if (next in map) {
          out += map[next];
          i += 2;
        } else if (/[0-7]/.test(next)) {
          const oct = /^[0-7]{1,3}/.exec(s.slice(i + 1, i + 4))![0];
          out += String.fromCharCode(parseInt(oct, 8) & 0xff);
          i += 1 + oct.length;
        } else if (next === '\r' || next === '\n') {
          i += next === '\r' && s[i + 2] === '\n' ? 3 : 2;
        } else {
          out += next;
          i += 2;
        }
        continue;
      }
      if (ch === '(') level++;
      if (ch === ')') {
        level--;
        if (level === 0) break;
      }
      out += ch;
      i++;
    }
    this.pos = i + 1;
    return { kind: 'string', value: out, hex: false };
  }
}

export function isName(v: PdfValue | undefined, name?: string): v is PdfName {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && v.kind === 'name' && (name === undefined || v.name === name);
}

export function isRef(v: PdfValue | undefined): v is PdfRef {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && v.kind === 'ref';
}

export function isDict(v: PdfValue | undefined): v is PdfDict {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && v.kind === 'dict';
}

export function isString(v: PdfValue | undefined): v is PdfString {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && v.kind === 'string';
}

export function dictGet(d: PdfDict | undefined, key: string): PdfValue | undefined {
  return d?.entries.get(key);
}

export function nameOf(v: PdfValue | undefined): string | undefined {
  return isName(v) ? v.name : undefined;
}

export function numberOf(v: PdfValue | undefined): number | undefined {
  return typeof v === 'number' ? v : undefined;
}

/** Decodes a PDF text string (PDFDocEncoding or UTF-16BE with BOM). */
export function decodeTextString(v: PdfValue | undefined): string | undefined {
  if (!isString(v)) return undefined;
  const raw = v.value;
  if (raw.charCodeAt(0) === 0xfe && raw.charCodeAt(1) === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < raw.length; i += 2) out += String.fromCharCode((raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1));
    return out;
  }
  return raw;
}
