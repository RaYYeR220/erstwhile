import { sha256Hex } from '@erstwhile/engine';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  schema?: { name: string; schema: Record<string, unknown> };
  maxTokens?: number;
  temperature?: number;
}

export interface CallAudit {
  provider: string;
  model: string;
  promptSha256: string;
  responseSha256: string;
  latencyMs: number;
}

export interface ChatResult {
  content: string;
  audit: CallAudit;
}

export interface Provider {
  id: 'adaption' | 'lab';
  model: string;
  complete(req: ChatRequest): Promise<ChatResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export const DEFAULT_TIMEOUT_MS = 25_000;

/** OpenAI-compatible chat completions (Adaption's hosted models, or a llama.cpp server for lab mode). */
export function openAiCompatible(opts: {
  id: Provider['id'];
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Provider {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    id: opts.id,
    model: opts.model,
    async complete(req) {
      const body = {
        model: opts.model,
        messages: req.messages,
        max_tokens: req.maxTokens ?? 2048,
        temperature: req.temperature ?? 0,
        ...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } } } : {}),
      };
      const payload = JSON.stringify(body);
      let lastErr: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        const started = Date.now();
        try {
          const res = await doFetch(`${opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(opts.apiKey ? { Authorization: `Bearer ${opts.apiKey}` } : {}) },
            body: payload,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) {
            const retryable = res.status === 429 || res.status >= 500;
            lastErr = new ProviderError(`Model endpoint returned ${res.status}`, res.status);
            if (retryable) continue;
            throw lastErr;
          }
          const json = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
          const content = json.choices?.[0]?.message?.content;
          if (typeof content !== 'string' || content.length === 0) throw new ProviderError('Model returned no content');
          return {
            content,
            audit: {
              provider: opts.id,
              model: opts.model,
              promptSha256: await sha256Hex(payload),
              responseSha256: await sha256Hex(content),
              latencyMs: Date.now() - started,
            },
          };
        } catch (err) {
          lastErr = err;
          if (err instanceof ProviderError && err.status !== undefined && err.status < 500 && err.status !== 429) break;
        }
      }
      throw lastErr instanceof Error ? lastErr : new ProviderError(String(lastErr));
    },
  };
}

export const ADAPTION_BASE_URL = 'https://api.prod.adaptionlabs.ai/api/v1';
/** Narrative drafting: the larger model writes better-grounded prose. */
export const ADAPTION_MODEL = 'gemma-4-31b-it';
/** Ledger transcription: the mixture-of-experts model is about three times faster at equal accuracy. */
export const ADAPTION_EXTRACT_MODEL = 'gemma-4-26b-a4b-it';

export function adaptionProvider(apiKey: string, model = ADAPTION_MODEL, fetchImpl?: typeof fetch, timeoutMs?: number): Provider {
  return openAiCompatible({ id: 'adaption', baseUrl: ADAPTION_BASE_URL, model, apiKey, ...(fetchImpl ? { fetchImpl } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
}

export function labProvider(baseUrl: string, model = 'erstwhile-lab', apiKey?: string, fetchImpl?: typeof fetch): Provider {
  return openAiCompatible({ id: 'lab', baseUrl, model, timeoutMs: 60_000, ...(apiKey ? { apiKey } : {}), ...(fetchImpl ? { fetchImpl } : {}) });
}
