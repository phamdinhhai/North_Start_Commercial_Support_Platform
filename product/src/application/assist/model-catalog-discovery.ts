import type { ManagedProviderFamily } from './model-management.service';

export interface DiscoveredProviderModel {
  readonly modelId: string;
  readonly displayName: string;
  readonly contextLength?: number | null;
  readonly supportsVision?: boolean;
  readonly pricingHint?: string | null;
}

export interface DiscoverProviderModelsResult {
  readonly provider: ManagedProviderFamily;
  readonly source: 'live' | 'preset';
  readonly models: readonly DiscoveredProviderModel[];
}

const PRESET_MODELS: Readonly<Record<ManagedProviderFamily, readonly DiscoveredProviderModel[]>> = Object.freeze({
  openrouter: Object.freeze([
    { modelId: 'nvidia/nemotron-3.5-super-vl:free', displayName: 'NVIDIA Nemotron 3.5 Super VL (Free)', supportsVision: true, pricingHint: 'Miễn phí' },
    { modelId: 'tencent/hy4-flash', displayName: 'Tencent Hy4 Flash (Vision)', supportsVision: true, pricingHint: 'Nhanh · Vision' },
    { modelId: 'google/gemini-2.5-flash', displayName: 'Google Gemini 2.5 Flash', supportsVision: true, pricingHint: 'Cân bằng' },
    { modelId: 'google/gemini-2.5-pro', displayName: 'Google Gemini 2.5 Pro', supportsVision: true, pricingHint: 'Suy luận sâu' },
    { modelId: 'openai/gpt-4.1-mini', displayName: 'OpenAI GPT-4.1 Mini', supportsVision: true, pricingHint: 'Tiết kiệm' },
    { modelId: 'openai/gpt-4.1', displayName: 'OpenAI GPT-4.1', supportsVision: true, pricingHint: 'Cao cấp' },
    { modelId: 'anthropic/claude-sonnet-4', displayName: 'Anthropic Claude Sonnet 4', supportsVision: true, pricingHint: 'Cao cấp' },
    { modelId: 'deepseek/deepseek-chat-v3-0324', displayName: 'DeepSeek V3', supportsVision: false, pricingHint: 'Tiết kiệm' },
  ]),
  openai: Object.freeze([
    { modelId: 'gpt-4.1-mini', displayName: 'GPT-4.1 Mini', supportsVision: true },
    { modelId: 'gpt-4.1', displayName: 'GPT-4.1', supportsVision: true },
    { modelId: 'gpt-4o-mini', displayName: 'GPT-4o Mini', supportsVision: true },
    { modelId: 'gpt-4o', displayName: 'GPT-4o', supportsVision: true },
    { modelId: 'o4-mini', displayName: 'o4-mini (Reasoning)', supportsVision: true },
  ]),
  anthropic: Object.freeze([
    { modelId: 'claude-sonnet-4-20250514', displayName: 'Claude Sonnet 4', supportsVision: true },
    { modelId: 'claude-3-7-sonnet-20250219', displayName: 'Claude 3.7 Sonnet', supportsVision: true },
    { modelId: 'claude-3-5-haiku-20241022', displayName: 'Claude 3.5 Haiku', supportsVision: false },
  ]),
  google: Object.freeze([
    { modelId: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportsVision: true },
    { modelId: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportsVision: true },
    { modelId: 'gemini-2.0-flash', displayName: 'Gemini 2.0 Flash', supportsVision: true },
  ]),
  local_ollama: Object.freeze([
    { modelId: 'qwen2.5:7b-instruct', displayName: 'Qwen 2.5 7B Instruct', supportsVision: false },
    { modelId: 'qwen2.5vl:7b', displayName: 'Qwen 2.5 VL 7B (Vision)', supportsVision: true },
    { modelId: 'llama3.1:8b', displayName: 'Llama 3.1 8B', supportsVision: false },
  ]),
  openai_compatible: Object.freeze([
    { modelId: 'gpt-4o-mini', displayName: 'OpenAI-Compatible Default', supportsVision: false },
  ]),
  deterministic: Object.freeze([
    { modelId: 'north-start-rules-v2', displayName: 'North Start Deterministic Rules v2', supportsVision: false },
  ]),
});

const MODEL_ID_RE = /^[A-Za-z0-9._:/-]{2,100}$/;
const LOOPBACK_HTTP_RE = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}(?:\/|$)/i;

export interface TransportProbeRequest {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body?: Record<string, unknown>;
}

/**
 * Builds an endpoint reachability probe: uses lightweight read-only `/models` GET
 * on official HTTPS hosted providers (avoiding bogus `model: "connection-test"` HTTP 400s),
 * while preserving `POST` loopback probes for local Ollama and offline test doubles.
 */
export function buildTransportProbe(
  provider: ManagedProviderFamily,
  rawBaseUrl: string,
  apiKey?: string,
): TransportProbeRequest {
  const base = rawBaseUrl.replace(/\/+$/, '');
  const key = apiKey?.trim();
  const isLoopback = LOOPBACK_HTTP_RE.test(base);

  if (!isLoopback && (provider === 'openrouter' || provider === 'openai' || provider === 'google' || provider === 'anthropic')) {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (provider === 'openrouter') {
      if (key) headers.authorization = `Bearer ${key}`;
      return { method: 'GET', url: base.endsWith('/api/v1') ? `${base}/models` : `${base}/api/v1/models`, headers };
    }
    if (provider === 'openai') {
      if (key) headers.authorization = `Bearer ${key}`;
      return { method: 'GET', url: base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`, headers };
    }
    if (provider === 'google') {
      if (key) headers['x-goog-api-key'] = key;
      return { method: 'GET', url: `${base}/v1beta/models`, headers };
    }
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    return { method: 'GET', url: base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`, headers };
  }

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (provider === 'anthropic') {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    return { method: 'POST', url: base.endsWith('/v1/messages') ? base : `${base}/v1/messages`, headers, body: { model: 'connection-test', max_tokens: 1, messages: [{ role: 'user', content: 'connection test' }] } };
  }
  if (provider === 'google') {
    if (key) headers['x-goog-api-key'] = key;
    return { method: 'POST', url: `${base}/v1beta/models/connection-test:generateContent`, headers, body: { contents: [{ role: 'user', parts: [{ text: 'connection test' }] }], generationConfig: { maxOutputTokens: 1 } } };
  }
  if (provider === 'openrouter') {
    if (key) headers.authorization = `Bearer ${key}`;
    return { method: 'POST', url: base.endsWith('/api/v1/chat/completions') ? base : `${base}/api/v1/chat/completions`, headers, body: { model: 'connection-test', messages: [{ role: 'user', content: 'connection test' }], max_tokens: 1 } };
  }
  if (provider === 'local_ollama') {
    return { method: 'POST', url: base.endsWith('/api/chat') ? base : `${base}/api/chat`, headers, body: { model: 'connection-test', stream: false, format: 'json', messages: [{ role: 'user', content: 'connection test' }] } };
  }
  if (key) headers.authorization = `Bearer ${key}`;
  const url = base.endsWith('/chat/completions') ? base : `${base}${base.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
  return { method: 'POST', url, headers, body: { model: 'connection-test', messages: [{ role: 'user', content: 'connection test' }], max_tokens: 1 } };
}

function formatOpenRouterPricing(pricing: unknown): string | null {
  if (!pricing || typeof pricing !== 'object') return null;
  const p = pricing as Record<string, unknown>;
  const prompt = Number(p.prompt);
  const completion = Number(p.completion);
  if (Number.isFinite(prompt) && Number.isFinite(completion) && prompt === 0 && completion === 0) return 'Miễn phí';
  if (Number.isFinite(prompt) && prompt > 0) {
    const perM = (prompt * 1_000_000).toFixed(2);
    return `$${perM}/1M in`;
  }
  return null;
}

/**
 * Fetches live available models from the configured provider's official `/models` (or Ollama `/api/tags`)
 * endpoint and falls back to curated provider presets when offline or unavailable.
 */
export async function discoverModelsForProvider(params: {
  readonly provider: ManagedProviderFamily;
  readonly baseUrl: string | null;
  readonly apiKey?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<DiscoverProviderModelsResult> {
  const { provider, baseUrl, apiKey } = params;
  const fetchFn = params.fetchImpl ?? fetch;
  const presets = PRESET_MODELS[provider] ?? [];
  if (!baseUrl || provider === 'deterministic' || provider === 'anthropic') {
    return Object.freeze({ provider, source: 'preset' as const, models: presets });
  }

  const base = baseUrl.replace(/\/+$/, '');
  if (provider !== 'local_ollama' && process.env.NODE_ENV === 'production' && LOOPBACK_HTTP_RE.test(base)) {
    return Object.freeze({ provider, source: 'preset' as const, models: presets });
  }
  const headers: Record<string, string> = { accept: 'application/json' };
  let url = '';
  if (provider === 'openrouter') {
    url = base.endsWith('/api/v1') ? `${base}/models` : `${base}/api/v1/models`;
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  } else if (provider === 'openai' || provider === 'openai_compatible') {
    url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  } else if (provider === 'google') {
    url = `${base}/v1beta/models`;
    if (apiKey) headers['x-goog-api-key'] = apiKey;
  } else if (provider === 'local_ollama') {
    url = `${base}/api/tags`;
  }

  if (!url) return Object.freeze({ provider, source: 'preset' as const, models: presets });

  try {
    const res = await fetchFn(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(6_000) });
    if (!res.ok) return Object.freeze({ provider, source: 'preset' as const, models: presets });
    const json = (await res.json()) as Record<string, unknown>;
    const discovered: DiscoveredProviderModel[] = [];
    const seen = new Set<string>();

    const rawList =
      provider === 'local_ollama'
        ? (Array.isArray(json.models) ? json.models : [])
        : provider === 'google'
          ? (Array.isArray(json.models) ? json.models : [])
          : (Array.isArray(json.data) ? json.data : []);

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawId =
        provider === 'local_ollama'
          ? String(obj.name ?? obj.model ?? '').trim()
          : provider === 'google'
            ? String(obj.name ?? '').replace(/^models\//, '').trim()
            : String(obj.id ?? '').trim();
      if (!rawId || !MODEL_ID_RE.test(rawId) || seen.has(rawId)) continue;
      seen.add(rawId);

      const displayName =
        typeof obj.name === 'string' && obj.name.trim() && provider !== 'google' && provider !== 'local_ollama'
          ? obj.name.trim().slice(0, 120)
          : typeof obj.displayName === 'string' && obj.displayName.trim()
            ? obj.displayName.trim().slice(0, 120)
            : rawId;
      const arch = obj.architecture && typeof obj.architecture === 'object' ? (obj.architecture as Record<string, unknown>) : null;
      const inputMods = Array.isArray(arch?.input_modalities) ? arch.input_modalities : [];
      const supportsVision = inputMods.includes('image') || /vl|vision|flash|4o|4\.1|sonnet|gemini/i.test(rawId);
      const contextLength = typeof obj.context_length === 'number' ? obj.context_length : typeof obj.inputTokenLimit === 'number' ? obj.inputTokenLimit : null;
      const pricingHint = provider === 'openrouter' ? formatOpenRouterPricing(obj.pricing) : null;

      discovered.push(Object.freeze({ modelId: rawId, displayName, contextLength, supportsVision, pricingHint }));
      if (discovered.length >= 250) break;
    }

    if (discovered.length === 0) {
      return Object.freeze({ provider, source: 'preset' as const, models: presets });
    }
    return Object.freeze({ provider, source: 'live' as const, models: Object.freeze(discovered) });
  } catch {
    return Object.freeze({ provider, source: 'preset' as const, models: presets });
  }
}
