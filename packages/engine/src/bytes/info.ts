import { decodeTextString, dictGet, isRef } from './lexer';
import type { ParsedPdf } from './revisions';

export interface InfoDict {
  Producer?: string;
  Creator?: string;
  CreationDate?: string;
  ModDate?: string;
  Title?: string;
  Author?: string;
}

const KEYS = ['Producer', 'Creator', 'CreationDate', 'ModDate', 'Title', 'Author'] as const;

/** The document information dictionary as it stood at revision `index`, read from the bytes. */
export async function infoAt(parsed: ParsedPdf, index: number): Promise<InfoDict> {
  const trailer = parsed.trailer(index);
  const ref = dictGet(trailer, 'Info');
  const table = parsed.table(index);
  const dict = isRef(ref) ? await table.resolveDict(ref) : undefined;
  const out: InfoDict = {};
  for (const k of KEYS) {
    const v = decodeTextString(await table.resolve(dictGet(dict, k)));
    if (v !== undefined) out[k] = v.replace(/\u0000/g, '').trim();
  }
  return out;
}

/** Parses `D:YYYYMMDDHHmmSSOHH'mm'` (all parts after the year optional). */
export function parsePdfDate(s: string | undefined): Date | null {
  if (!s) return null;
  const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+\-])?(\d{2})?'?(\d{2})?'?/.exec(s.trim());
  if (!m) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00', tz, th = '00', tm = '00'] = m;
  const base = Date.UTC(+y!, +mo - 1, +d, +h, +mi, +se);
  if (!Number.isFinite(base)) return null;
  const offset = tz === '+' || tz === '-' ? (tz === '+' ? 1 : -1) * ((+th * 60 + +tm) * 60_000) : 0;
  return new Date(base - offset);
}

export interface XmpFacts {
  producer?: string;
  creatorTool?: string;
  createDate?: string;
  modifyDate?: string;
  metadataDate?: string;
  documentId?: string;
  instanceId?: string;
  history: { action: string; when?: string; softwareAgent?: string }[];
}

const tag = (xml: string, name: string): string | undefined => {
  const el = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  if (el) return el[1]!.trim();
  const attr = new RegExp(`${name}="([^"]*)"`).exec(xml);
  return attr ? attr[1]!.trim() : undefined;
};

/** Pulls the handful of XMP properties that matter for provenance; tolerant of either serialisation style. */
export function parseXmp(xml: string | null): XmpFacts | null {
  if (!xml) return null;
  const facts: XmpFacts = { history: [] };
  const set = <K extends keyof XmpFacts>(k: K, v: XmpFacts[K] | undefined) => {
    if (v !== undefined) facts[k] = v;
  };
  set('producer', tag(xml, 'pdf:Producer'));
  set('creatorTool', tag(xml, 'xmp:CreatorTool'));
  set('createDate', tag(xml, 'xmp:CreateDate'));
  set('modifyDate', tag(xml, 'xmp:ModifyDate'));
  set('metadataDate', tag(xml, 'xmp:MetadataDate'));
  set('documentId', tag(xml, 'xmpMM:DocumentID'));
  set('instanceId', tag(xml, 'xmpMM:InstanceID'));
  const historyBlock = /<xmpMM:History>([\s\S]*?)<\/xmpMM:History>/.exec(xml)?.[1] ?? '';
  for (const li of historyBlock.match(/<rdf:li[\s\S]*?(?:\/>|<\/rdf:li>)/g) ?? []) {
    const action = tag(li, 'stEvt:action');
    if (!action) continue;
    const entry: XmpFacts['history'][number] = { action };
    const when = tag(li, 'stEvt:when');
    const agent = tag(li, 'stEvt:softwareAgent');
    if (when) entry.when = when;
    if (agent) entry.softwareAgent = agent;
    facts.history.push(entry);
  }
  return facts;
}
