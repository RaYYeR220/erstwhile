import type { PdfValue } from './lexer';

const NAME_SAFE = /^[!-~]$/;

function name(n: string): string {
  let out = '/';
  for (const ch of n) {
    if (NAME_SAFE.test(ch) && !'()<>[]{}/%#'.includes(ch)) out += ch;
    else out += '#' + ch.charCodeAt(0).toString(16).padStart(2, '0');
  }
  return out;
}

function num(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return Number(n.toFixed(6)).toString();
}

/** Serialises a parsed value back to PDF syntax (latin1). */
export function serialize(v: PdfValue): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return num(v);
  if (Array.isArray(v)) return '[' + v.map(serialize).join(' ') + ']';
  switch (v.kind) {
    case 'name':
      return name(v.name);
    case 'ref':
      return `${v.num} ${v.gen} R`;
    case 'string':
      return '<' + [...v.value].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('') + '>';
    case 'dict':
      return '<<' + [...v.entries].map(([k, val]) => `${name(k)} ${serialize(val)}`).join(' ') + '>>';
  }
}
