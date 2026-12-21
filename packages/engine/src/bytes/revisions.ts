import type { RevisionInfo, RevisionObject, UpdateKind } from '../types';
import { sha256Hex } from '../util/hash';
import { dictGet, isDict, isName, isRef, nameOf, numberOf, type PdfDict, type PdfValue } from './lexer';
import { ObjectTable } from './objects';
import { parseXrefSection, readIndirectObject, toLatin1, type XrefEntry, type XrefSection } from './xref';

interface Boundary {
  startxref: number;
  end: number;
}

export interface ParsedPdf {
  bytes: Uint8Array;
  src: string;
  linearized: boolean;
  encrypted: boolean;
  revisions: RevisionInfo[];
  /** Object table as of revision `index` (cumulative). */
  table(index: number): ObjectTable;
  /** The xref sections that revision `index` added on top of the previous one. */
  addedSections(index: number): XrefSection[];
  /** Trailer dictionary in force at revision `index`. */
  trailer(index: number): PdfDict | undefined;
  /** Byte offset of the newest xref section of revision `index`. */
  xrefOffset(index: number): number | undefined;
}

const STARTXREF_EOF = /startxref\s+(\d+)\s*%%EOF/g;

function findBoundaries(src: string): Boundary[] {
  const out: Boundary[] = [];
  STARTXREF_EOF.lastIndex = 0;
  for (let m = STARTXREF_EOF.exec(src); m; m = STARTXREF_EOF.exec(src)) {
    let end = m.index + m[0].length;
    if (src[end] === '\r') end++;
    if (src[end] === '\n') end++;
    out.push({ startxref: Number(m[1]), end });
  }
  return out;
}

function isLinearized(src: string): boolean {
  const head = src.slice(0, 2048);
  const objAt = head.search(/\d+\s+\d+\s+obj/);
  if (objAt < 0) return false;
  const obj = readIndirectObject(src, objAt);
  return !!obj && isDict(obj.value) && dictGet(obj.value, 'Linearized') !== undefined;
}

/** Last `xref` keyword or `/Type /XRef` object before `limit`: used when a startxref offset is wrong. */
function recoverXrefOffset(src: string, limit: number): number | null {
  const table = src.lastIndexOf('\nxref', limit);
  const streamType = src.lastIndexOf('/XRef', limit);
  if (streamType > table) {
    const objStart = src.slice(0, streamType).search(/(\d+)\s+(\d+)\s+obj(?![\s\S]*\d+\s+\d+\s+obj)/);
    if (objStart >= 0) return objStart;
  }
  return table >= 0 ? table + 1 : null;
}

export async function parsePdf(bytes: Uint8Array): Promise<ParsedPdf> {
  const src = toLatin1(bytes);
  const linearized = isLinearized(src);
  let boundaries = findBoundaries(src);
  if (boundaries.length === 0) throw new Error('No startxref/%%EOF found');
  if (linearized && boundaries.length >= 2) boundaries = boundaries.slice(1);

  const sectionCache = new Map<number, Promise<XrefSection | null>>();
  const loadSection = (offset: number): Promise<XrefSection | null> => {
    let p = sectionCache.get(offset);
    if (!p) {
      p = parseXrefSection(bytes, src, offset).catch(() => null);
      sectionCache.set(offset, p);
    }
    return p;
  };

  /** Follows /Prev from a startxref; returns sections newest-first. */
  const chainFrom = async (start: number, limit: number): Promise<XrefSection[]> => {
    const chain: XrefSection[] = [];
    const seen = new Set<number>();
    let offset: number | undefined = start;
    let first = await loadSection(start);
    if (!first) {
      const recovered = recoverXrefOffset(src, limit);
      if (recovered !== null) {
        offset = recovered;
        first = await loadSection(recovered);
      }
    }
    while (offset !== undefined && !seen.has(offset) && seen.size < 512) {
      seen.add(offset);
      const section: XrefSection | null = chain.length === 0 ? first : await loadSection(offset);
      if (!section) break;
      chain.push(section);
      offset = numberOf(dictGet(section.trailer, 'Prev'));
    }
    return chain;
  };

  const chains: XrefSection[][] = [];
  for (const b of boundaries) chains.push(await chainFrom(b.startxref, b.end));

  const objStmCache = new Map<number, Promise<Map<number, PdfValue>>>();
  const tables: ObjectTable[] = chains.map((chain) => new ObjectTable(bytes, src, buildEntries(chain), objStmCache));
  const added: XrefSection[][] = chains.map((chain, i) => {
    if (i === 0) return chain;
    const prev = new Set(chains[i - 1]!.map((s) => s.offset));
    return chain.filter((s) => !prev.has(s.offset));
  });

  const lastTrailer = chains[chains.length - 1]?.[0]?.trailer;
  const encrypted = lastTrailer ? dictGet(lastTrailer, 'Encrypt') !== undefined : false;

  const revisions: RevisionInfo[] = [];
  for (let i = 0; i < boundaries.length; i++) {
    const b = boundaries[i]!;
    const prefix = bytes.subarray(0, b.end);
    const sections = added[i]!;
    const objects = await describeObjects(tables[i]!, sections);
    const updateKinds: UpdateKind[] =
      i === 0 ? ['initial'] : encrypted ? ['unknown'] : await classifyUpdate(tables[i - 1]!, tables[i]!, objects, sections);
    revisions.push({
      index: i,
      byteStart: i === 0 ? 0 : boundaries[i - 1]!.end,
      byteEnd: b.end,
      xrefKind: sections.some((s) => s.hybridStream) ? 'hybrid' : sections[0]?.kind ?? 'table',
      objects,
      updateKinds,
      sha256: await sha256Hex(prefix),
    });
  }

  return {
    bytes,
    src,
    linearized,
    encrypted,
    revisions,
    table: (index) => tables[index]!,
    addedSections: (index) => added[index]!,
    trailer: (index) => chains[index]?.[0]?.trailer,
    xrefOffset: (index) => chains[index]?.[0]?.offset,
  };
}

function buildEntries(chainNewestFirst: XrefSection[]): Map<number, XrefEntry> {
  const entries = new Map<number, XrefEntry>();
  for (const section of [...chainNewestFirst].reverse()) {
    const own = new Map<number, XrefEntry>();
    for (const e of section.entries) own.set(e.num, e);
    if (section.hybridStream) {
      for (const e of section.hybridStream.entries) {
        const t = own.get(e.num);
        if (!t || t.type === 'free') own.set(e.num, e);
      }
    }
    for (const [num, e] of own) {
      if (num === 0 && e.type === 'free') continue;
      entries.set(num, e);
    }
  }
  return entries;
}

function sectionObjectNumbers(sections: XrefSection[]): number[] {
  const nums = new Set<number>();
  for (const s of sections) {
    for (const e of s.entries) if (e.type !== 'free' && e.num !== 0) nums.add(e.num);
    for (const e of s.hybridStream?.entries ?? []) if (e.type !== 'free' && e.num !== 0) nums.add(e.num);
  }
  return [...nums].sort((a, b) => a - b);
}

async function describeObjects(table: ObjectTable, sections: XrefSection[]): Promise<RevisionObject[]> {
  const out: RevisionObject[] = [];
  for (const num of sectionObjectNumbers(sections)) {
    const entry = table.entries.get(num);
    const obj = await table.get(num);
    const d = isDict(obj?.value) ? obj!.value : undefined;
    const ro: RevisionObject = { num, gen: entry && entry.type === 'offset' ? entry.gen : 0 };
    const type = nameOf(dictGet(d, 'Type'));
    const subtype = nameOf(dictGet(d, 'Subtype'));
    if (type) ro.type = type;
    if (subtype) ro.subtype = subtype;
    out.push(ro);
  }
  return out;
}

interface PageRefs {
  contents: Set<number>;
  xobjects: Set<number>;
  appearance: Set<number>;
  pages: Map<number, PdfDict>;
}

/** Collects which object numbers a revision's pages draw (contents + XObjects) and which serve annotation appearances. */
export async function collectPageRefs(table: ObjectTable): Promise<PageRefs> {
  const refs: PageRefs = { contents: new Set(), xobjects: new Set(), appearance: new Set(), pages: new Map() };
  for (const num of table.numbers()) {
    const obj = await table.get(num);
    if (!obj || !isDict(obj.value) || !isName(dictGet(obj.value, 'Type'), 'Page')) continue;
    const page = obj.value;
    refs.pages.set(num, page);
    const contents = dictGet(page, 'Contents');
    for (const c of Array.isArray(contents) ? contents : [contents]) if (isRef(c)) refs.contents.add(c.num);
    const resolvedContents = await table.resolve(contents);
    if (Array.isArray(resolvedContents)) for (const c of resolvedContents) if (isRef(c)) refs.contents.add(c.num);
    await collectXObjects(table, await table.resolveDict(dictGet(page, 'Resources')), refs.xobjects, 0);
    const annots = await table.resolve(dictGet(page, 'Annots'));
    for (const a of Array.isArray(annots) ? annots : []) {
      const annot = await table.resolveDict(a);
      const ap = await table.resolveDict(dictGet(annot, 'AP'));
      for (const key of ['N', 'R', 'D']) {
        const v = dictGet(ap, key);
        if (isRef(v)) refs.appearance.add(v.num);
        const states = isDict(v) ? v : undefined;
        for (const s of states?.entries.values() ?? []) if (isRef(s)) refs.appearance.add(s.num);
      }
    }
  }
  return refs;
}

async function collectXObjects(table: ObjectTable, resources: PdfDict | undefined, into: Set<number>, depth: number): Promise<void> {
  if (!resources || depth > 6) return;
  const xobjects = await table.resolveDict(dictGet(resources, 'XObject'));
  for (const v of xobjects?.entries.values() ?? []) {
    if (!isRef(v) || into.has(v.num)) continue;
    const xo = await table.get(v.num);
    if (!xo || !isDict(xo.value) || !isName(dictGet(xo.value, 'Subtype'), 'Form')) continue;
    into.add(v.num);
    await collectXObjects(table, await table.resolveDict(dictGet(xo.value, 'Resources')), into, depth + 1);
  }
}

function sameValue(a: PdfValue | undefined, b: PdfValue | undefined): boolean {
  return JSON.stringify(a, replacer) === JSON.stringify(b, replacer);
}

function replacer(_k: string, v: unknown): unknown {
  return v instanceof Map ? Object.fromEntries(v) : v;
}

const NEUTRAL_TYPES = new Set(['XRef', 'ObjStm', 'Catalog', 'Font', 'FontDescriptor', 'Encoding', 'ExtGState', 'Pages', 'Outlines']);

/** /Type is optional on annotations, so the subtype is what identifies them. */
export const ANNOTATION_SUBTYPES = new Set([
  'Text', 'Link', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Highlight', 'Underline',
  'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'Popup', 'FileAttachment', 'Sound', 'Movie', 'Widget',
  'Screen', 'PrinterMark', 'TrapNet', 'Watermark', '3D', 'Redact', 'RichMedia',
]);

async function classifyUpdate(
  before: ObjectTable,
  after: ObjectTable,
  objects: RevisionObject[],
  sections: XrefSection[],
): Promise<UpdateKind[]> {
  const kinds = new Set<UpdateKind>();
  const refs = await collectPageRefs(after);
  const infoNum = (() => {
    const v = dictGet(sections[0]?.trailer, 'Info');
    return isRef(v) ? v.num : undefined;
  })();

  for (const o of objects) {
    const obj = await after.get(o.num);
    if (!obj) continue;
    const d = isDict(obj.value) ? obj.value : undefined;
    const type = o.type;
    const ft = nameOf(dictGet(d, 'FT'));
    if (o.num === infoNum || type === 'Metadata') {
      kinds.add('metadata');
      continue;
    }
    if (type === 'Sig' || type === 'DocTimeStamp' || dictGet(d, 'ByteRange') !== undefined) {
      kinds.add('signature');
      continue;
    }
    if (type === 'Annot' || (!obj.isStream && o.subtype !== undefined && ANNOTATION_SUBTYPES.has(o.subtype))) {
      if (o.subtype === 'Widget') kinds.add(ft === 'Sig' || (await parentFieldType(after, d)) === 'Sig' ? 'signature' : 'form-field');
      else kinds.add('annotation');
      continue;
    }
    if (ft) {
      kinds.add(ft === 'Sig' ? 'signature' : 'form-field');
      continue;
    }
    if (type === 'Page') {
      const prev = await before.get(o.num);
      const prevDict = isDict(prev?.value) ? prev!.value : undefined;
      if (!prevDict) kinds.add('structure');
      else if (!sameValue(dictGet(prevDict, 'Contents'), dictGet(d, 'Contents'))) kinds.add('content');
      else if (!sameValue(dictGet(prevDict, 'MediaBox'), dictGet(d, 'MediaBox')) || !sameValue(dictGet(prevDict, 'CropBox'), dictGet(d, 'CropBox'))) kinds.add('content');
      continue;
    }
    if (type && NEUTRAL_TYPES.has(type)) continue;
    if (d && dictGet(d, 'Fields') !== undefined) continue; // AcroForm bookkeeping
    if (obj.isStream && (refs.contents.has(o.num) || refs.xobjects.has(o.num))) {
      kinds.add('content');
      continue;
    }
    if (Array.isArray(obj.value) && [...refs.pages.values()].some((p) => {
      const c = dictGet(p, 'Contents');
      return isRef(c) && c.num === o.num;
    })) {
      kinds.add('content');
    }
  }
  return kinds.size ? [...kinds] : ['structure'];
}

async function parentFieldType(table: ObjectTable, d: PdfDict | undefined): Promise<string | undefined> {
  let cur = d;
  for (let i = 0; i < 8 && cur; i++) {
    const ft = nameOf(dictGet(cur, 'FT'));
    if (ft) return ft;
    cur = await table.resolveDict(dictGet(cur, 'Parent'));
  }
  return undefined;
}

export async function findRevisions(bytes: Uint8Array): Promise<RevisionInfo[]> {
  return (await parsePdf(bytes)).revisions;
}

export function revisionPrefix(bytes: Uint8Array, rev: RevisionInfo): Uint8Array {
  return bytes.subarray(0, rev.byteEnd);
}
