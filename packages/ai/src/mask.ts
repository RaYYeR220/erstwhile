/**
 * Personal data is replaced before any text leaves the examiner's machine.
 * Amounts and dates stay: the model needs them to read a ledger, and they are
 * the very values under examination. Everything that identifies a person or an
 * account is swapped for a stable placeholder.
 */

export interface MaskResult<T> {
  masked: T;
  /** placeholder → original, kept locally so a report can be shown un-masked. */
  map: Record<string, string>;
}

type Kind = 'ACCT' | 'IFSC' | 'PAN' | 'AADHAAR' | 'PHONE' | 'EMAIL' | 'UPI' | 'PERSON';

const PATTERNS: { kind: Kind; re: RegExp }[] = [
  { kind: 'EMAIL', re: /^[\w.+-]+@[\w-]+\.[\w.-]+$/ },
  { kind: 'UPI', re: /^[\w.-]{2,}@[a-z]{2,}$/i },
  { kind: 'IFSC', re: /^[A-Z]{4}0[A-Z0-9]{6}$/ },
  { kind: 'PAN', re: /^[A-Z]{5}\d{4}[A-Z]$/ },
  { kind: 'PHONE', re: /^(?:\+?91[-\s]?)?[6-9]\d{9}$/ },
  { kind: 'ACCT', re: /^[Xx*]*\d{9,18}$/ },
];

/** Labels after which the remaining capitalised words on a line are a person's name. */
const NAME_LABEL = /^(name|mr\.?|mrs\.?|ms\.?|shri|smt\.?|customer|holder|employee|student|candidate|payee|beneficiary|father'?s|mother'?s|guardian)[:]?$/i;
const NAME_STOP = /^(a\/c|account|no\.?|number|ifsc|branch|date|period|id|pan|address|:)$/i;

export class Masker {
  private counters = new Map<Kind, number>();
  private byValue = new Map<string, string>();
  readonly map: Record<string, string> = {};

  placeholder(kind: Kind, value: string): string {
    const known = this.byValue.get(`${kind}:${value}`);
    if (known) return known;
    const n = (this.counters.get(kind) ?? 0) + 1;
    this.counters.set(kind, n);
    const p = `[${kind}_${n}]`;
    this.byValue.set(`${kind}:${value}`, p);
    this.map[p] = value;
    return p;
  }

  token(t: string): string {
    const core = t.replace(/^[(:,]+|[),:;.]+$/g, '');
    for (const { kind, re } of PATTERNS) if (re.test(core)) return t.replace(core, this.placeholder(kind, core));
    return t;
  }

  /** Masks one line of tokens, including Aadhaar groups split across tokens and labelled names. */
  line(tokens: string[]): string[] {
    const out = tokens.map((t) => this.token(t));
    for (let i = 0; i + 2 < out.length; i++) {
      if ([out[i], out[i + 1], out[i + 2]].every((t) => /^\d{4}$/.test(t!))) {
        const value = `${out[i]} ${out[i + 1]} ${out[i + 2]}`;
        const p = this.placeholder('AADHAAR', value);
        out.splice(i, 3, p, '', '');
      }
    }
    for (let i = 0; i < out.length; i++) {
      if (!NAME_LABEL.test(out[i]!)) continue;
      for (let j = i + 1; j < out.length && j <= i + 5; j++) {
        const w = out[j]!;
        if (NAME_STOP.test(w) || /\d/.test(w) || w.startsWith('[')) break;
        if (w === ':' || w === '-') continue;
        if (/^[A-Z][A-Za-z.'-]*$/.test(w)) out[j] = this.placeholder('PERSON', w);
        else break;
      }
    }
    return out;
  }

  /** Masks free text (finding titles and details) by its whitespace-separated words. */
  text(s: string): string {
    return s
      .split(/(\s+)/)
      .map((part) => (/\s/.test(part) ? part : this.token(part)))
      .join('')
      .replace(/\b(\d{4})\s(\d{4})\s(\d{4})\b/g, (m) => this.placeholder('AADHAAR', m));
  }
}

export function maskLines(lines: string[][]): MaskResult<string[][]> {
  const m = new Masker();
  return { masked: lines.map((l) => m.line(l)), map: m.map };
}
