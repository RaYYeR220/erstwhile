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

/**
 * Searched anywhere inside a token or a sentence (not anchored), so an identifier glued to a
 * label ("A/C:30214567891", "UPI/ramesh@okicici/…") is still found. Order matters: the most
 * specific shapes go first so a phone number is not swallowed as an account number.
 */
const PATTERNS: { kind: Kind; re: RegExp }[] = [
  { kind: 'EMAIL', re: /[\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]{1,63}/g },
  { kind: 'UPI', re: /[\w.-]{2,64}@[a-z]{2,32}\b/gi },
  { kind: 'IFSC', re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/g },
  { kind: 'PAN', re: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
  { kind: 'AADHAAR', re: /(?<!\d)\d{4}[ -]\d{4}[ -]\d{4}(?!\d)/g },
  { kind: 'AADHAAR', re: /(?<!\d|\d[.,])\d{12}(?!\d|[.,]\d)/g },
  { kind: 'PHONE', re: /(?<!\d|\d[.,])(?:\+?91[-\s]?)?[6-9]\d{9}(?!\d|[.,]\d)/g },
  { kind: 'ACCT', re: /(?<!\d|\d[.,])[Xx*]{0,12}\d{9,18}(?!\d|[.,]\d)/g },
  { kind: 'ACCT', re: /\b[Xx*]{4,}\d{3,6}\b/g },
];

/** Any long digit run that survives the patterns is treated as an identifier: fail closed. */
const RESIDUAL_ID = /(?<!\d|\d[.,])\d{9,}(?!\d|[.,]\d)/g;
/** Any 4-4-4 digit grouping left over, whatever surrounds it. */
const RESIDUAL_GROUPS = /\d{4}[ -]?\d{4}[ -]?\d{4}/g;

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

  private learnedNames = new Set<string>();
  private literals = new Map<string, Kind>();

  /**
   * Carries what an earlier masking pass replaced (its placeholder map) into this one, so a value
   * masked when the ledger was read stays masked in anything derived from it later.
   */
  remember(map: Record<string, string>): void {
    for (const [p, value] of Object.entries(map)) {
      const kind = /^\[([A-Z]+)_\d+\]$/.exec(p)?.[1] as Kind | undefined;
      if (!kind || !value.trim()) continue;
      if (kind === 'PERSON') this.learnedNames.add(value);
      else this.literals.set(value, kind);
    }
  }

  /** Replaces every identifier found inside `s`, leaving the rest of the string as it was. */
  scrub(s: string): string {
    // Every Unicode space (NBSP, thin, figure, zero-width…) becomes a plain space first,
    // so separators cannot be used to slip an identifier past the patterns.
    let out = s.replace(/[\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+/g, ' ');
    for (const { kind, re } of PATTERNS) {
      out = out.replace(re, (m) => (m.startsWith('[') ? m : this.placeholder(kind, m)));
    }
    out = out.replace(RESIDUAL_ID, (m) => this.placeholder('ACCT', m));
    out = out.replace(RESIDUAL_GROUPS, (m) => this.placeholder('AADHAAR', m));
    for (const [value, kind] of this.literals) {
      out = out.split(value).join(this.placeholder(kind, value));
    }
    for (const name of this.learnedNames) {
      out = out.replace(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), () => this.placeholder('PERSON', name));
    }
    return out;
  }

  token(t: string): string {
    return this.scrub(t);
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
        if (/^[A-Z][A-Za-z.'-]*$/.test(w)) {
          this.learnedNames.add(w.replace(/[.,:;]+$/, ''));
          out[j] = this.placeholder('PERSON', w.replace(/[.,:;]+$/, ''));
        }
        else break;
      }
    }
    return out;
  }

  /** Masks free text (finding titles and details) by its whitespace-separated words. */
  text(s: string): string {
    return this.scrub(s);
  }
}

export function maskLines(lines: string[][]): MaskResult<string[][]> {
  const m = new Masker();
  return { masked: lines.map((l) => m.line(l)), map: m.map };
}
