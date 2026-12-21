import type { Finding } from '../types';

export type NarrativeErrorReason = 'uncited' | 'unknown-finding' | 'categorical-term' | 'unsupported-number' | 'states-conclusion';

export interface NarrativeCheck {
  ok: boolean;
  sentences: string[];
  errors: { sentence: number; reason: NarrativeErrorReason; detail: string }[];
}

const CITATION = /\[(F\d+(?:\s*,\s*F\d+)*)\]/g;
/** Categorical words an evaluative report must not use; the strength of evidence is stated by the computed conclusion. */
const CATEGORICAL = /\b(forged|forgery|forger|fake|faked|fraud|fraudulent|counterfeit|falsified|proves?|proven|definitely|certainly|undoubtedly|conclusively|beyond (?:any|reasonable) doubt|100\s?%)\b/i;
const CONCLUSION = /support for the proposition|likelihood ratio|in my opinion/i;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z“"(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const norm = (s: string) => s.replace(/,/g, '').replace(/\.0+$/, '');

function findingText(f: Finding): string {
  const evidence = Object.values(f.evidence).map((v) => String(v)).join(' ');
  const recovered = f.recovered ? `${f.recovered.before} ${f.recovered.after} ${f.recovered.fromRevision} ${f.recovered.toRevision} ${f.recovered.page}` : '';
  return `${f.title} ${f.detail} ${evidence} ${recovered} ${f.page ?? ''}`;
}

/**
 * Checks a drafted narrative against the findings it may rely on. Every
 * sentence must cite at least one finding; every number must come from the
 * findings it cites; categorical language and the conclusion itself are
 * reserved for the computed evaluation.
 */
export function validateNarrative(text: string, findings: Finding[]): NarrativeCheck {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const sentences = splitSentences(text);
  const errors: NarrativeCheck['errors'] = [];
  sentences.forEach((sentence, i) => {
    const cited = [...sentence.matchAll(CITATION)].flatMap((m) => m[1]!.split(/\s*,\s*/));
    if (cited.length === 0) {
      errors.push({ sentence: i, reason: 'uncited', detail: sentence });
      return;
    }
    const unknown = cited.filter((id) => !byId.has(id));
    if (unknown.length) {
      errors.push({ sentence: i, reason: 'unknown-finding', detail: unknown.join(', ') });
      return;
    }
    const categorical = CATEGORICAL.exec(sentence);
    if (categorical) errors.push({ sentence: i, reason: 'categorical-term', detail: categorical[0] });
    if (CONCLUSION.test(sentence)) errors.push({ sentence: i, reason: 'states-conclusion', detail: sentence });
    const source = cited.map((id) => findingText(byId.get(id)!)).join(' ');
    const sourceNumbers = new Set((source.match(NUMBER) ?? []).map(norm));
    const bare = sentence.replace(CITATION, ' ');
    for (const n of bare.match(NUMBER) ?? []) {
      if (!sourceNumbers.has(norm(n))) errors.push({ sentence: i, reason: 'unsupported-number', detail: n });
    }
  });
  return { ok: errors.length === 0 && sentences.length > 0, sentences, errors };
}
