import { validateNarrative, type Evaluation, type Finding, type NarrativeCheck } from '@erstwhile/engine';
import { Masker } from './mask';
import type { CallAudit, ChatMessage, Provider } from './provider';

export const NARRATIVE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['narrative'],
  properties: { narrative: { type: 'string' } },
} as const;

export const NARRATE_SYSTEM = [
  'You draft the findings section of a forensic document examiner’s report.',
  'Write 3 to 6 plain sentences describing what was observed in the file, most important first.',
  'End every sentence with the identifiers of the findings it relies on, in square brackets, e.g. [F2] or [F1, F3].',
  'Use only numbers that appear in the findings you cite.',
  'Describe observations, not conclusions: never write that the document is forged, fake or fraudulent, never say anything is proven or certain, and do not state the overall evaluation or any likelihood ratio — the report states that separately.',
  'Placeholders such as [ACCT_1] replace personal data; keep them unchanged.',
].join(' ');

export interface NarrativeDraft {
  text: string | null;
  ok: boolean;
  attempts: number;
  audits: CallAudit[];
  lastCheck: NarrativeCheck | null;
}

function maskFinding(f: Finding, m: Masker): Finding {
  const evidence: Finding['evidence'] = {};
  for (const [k, v] of Object.entries(f.evidence)) evidence[k] = typeof v === 'string' ? m.text(v) : v;
  const out: Finding = { ...f, title: m.text(f.title), detail: m.text(f.detail), evidence };
  if (f.recovered) out.recovered = { ...f.recovered, before: m.text(f.recovered.before), after: m.text(f.recovered.after) };
  return out;
}

export function unmask(text: string, map: Record<string, string>): string {
  return text.replace(/\[(?:ACCT|IFSC|PAN|AADHAAR|PHONE|EMAIL|UPI|PERSON)_\d+\]/g, (p) => map[p] ?? p);
}

/**
 * Drafts the narrative and accepts it only if the validator passes. One
 * corrective retry is allowed; after that the report ships without a narrative.
 */
export async function draftNarrative(findings: Finding[], evaluation: Evaluation | null, provider: Provider): Promise<NarrativeDraft> {
  if (findings.length === 0) return { text: null, ok: false, attempts: 0, audits: [], lastCheck: null };
  const masker = new Masker();
  const masked = findings.map((f) => maskFinding(f, masker));
  const payload = masked.map((f) => ({ id: f.id, detector: f.detector, title: f.title, detail: f.detail, evidence: f.evidence, page: f.page ?? null }));
  const messages: ChatMessage[] = [
    { role: 'system', content: NARRATE_SYSTEM },
    {
      role: 'user',
      content: `Findings:\n${JSON.stringify(payload, null, 1)}\n\nFor context only (do not restate): the computed evaluation is “${evaluation?.phrase ?? 'not available'}”.`,
    },
  ];
  const audits: CallAudit[] = [];
  let lastCheck: NarrativeCheck | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let text: string;
    try {
      const res = await provider.complete({ messages, schema: { name: 'narrative', schema: NARRATIVE_SCHEMA as unknown as Record<string, unknown> }, maxTokens: 900 });
      audits.push(res.audit);
      text = (JSON.parse(res.content) as { narrative: string }).narrative.trim();
    } catch {
      return { text: null, ok: false, attempts: attempt, audits, lastCheck };
    }
    lastCheck = validateNarrative(text, masked);
    if (lastCheck.ok) return { text: unmask(text, masker.map), ok: true, attempts: attempt, audits, lastCheck };
    messages.push(
      { role: 'assistant', content: JSON.stringify({ narrative: text }) },
      {
        role: 'user',
        content: `That draft was rejected: ${lastCheck.errors.map((e) => `sentence ${e.sentence + 1}: ${e.reason} (${e.detail})`).join('; ')}. Rewrite it so every sentence cites findings, uses only their numbers and states no conclusion.`,
      },
    );
  }
  return { text: null, ok: false, attempts: 2, audits, lastCheck };
}
