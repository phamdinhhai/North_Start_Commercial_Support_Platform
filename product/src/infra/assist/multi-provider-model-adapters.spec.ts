import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { ModelProviderError, type ModelStructuredOutputContract } from '../../ports/model-provider';
import {
  createMultiProviderModelAdapter,
  validateProviderBaseUrl,
  type HttpModelProviderFamily,
} from './multi-provider-model-adapters';

const ACTOR: AuthContext = { workspaceId: 'ws-lab', userId: 'u-admin', role: 'admin', isDemo: false };

interface DemoOutput { readonly summary: string; }
const DEMO_CONTRACT: ModelStructuredOutputContract<DemoOutput> = Object.freeze({
  schemaId: 'demo_contract',
  schemaVersion: '1',
  parse(raw: unknown): DemoOutput {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof (raw as Record<string, unknown>).summary !== 'string') {
      throw new ModelProviderError('SCHEMA_VALIDATION_FAILED', 502, 'summary string required');
    }
    return Object.freeze({ summary: (raw as Record<string, unknown>).summary as string });
  },
});

interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
  readonly body: Record<string, unknown>;
}

async function startMockServer(
  handler: (req: CapturedRequest, res: ServerResponse) => void,
): Promise<{ readonly baseUrl: string; readonly port: number; readonly server: Server; readonly captured: CapturedRequest[] }> {
  const captured: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      const entry: CapturedRequest = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: parsed };
      captured.push(entry);
      handler(entry, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { baseUrl: `http://127.0.0.1:${port}`, port, server, captured };
}

function makeRequest(correlationId = 'corr-1') {
  return {
    context: {
      auth: ACTOR, workspaceId: ACTOR.workspaceId, correlationId, purpose: 'copilot_analysis' as const,
      timeoutMs: 5_000, maxOutputTokens: 256, requireEvidenceCitations: true as const, draftOnly: true as const,
    },
    systemPrompt: 'Summarize commercial facts.',
    userPrompt: 'Summarize lead status',
    evidence: [{ sourceId: 'ev-1', sourceKind: 'handoff_context' as const, excerpt: 'Lead status is Qualified.' }],
    outputContract: DEMO_CONTRACT,
  };
}

describe('MultiProviderHttpModelAdapter (all 6 providers over local loopback contract servers)', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  const payloadJson = JSON.stringify({ summary: 'Grounded summary ok', citations: [{ sourceId: 'ev-1', quote: 'Lead status is Qualified.' }] });

  it('executes openai protocol (/v1/chat/completions, Bearer, response_format)', async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'gpt-4.1-mini', choices: [{ message: { content: payloadJson } }], usage: { prompt_tokens: 40, completion_tokens: 15 } }));
    });
    servers.push(mock.server);
    const adapter = createMultiProviderModelAdapter({
      provider: 'openai', modelId: 'gpt-4.1-mini', baseUrl: mock.baseUrl, apiKey: 'sk-test-openai-secret-1234', allowLoopbackForTest: true,
    });
    const out = await adapter.generateStructured(makeRequest());
    expect(mock.captured[0].url).toBe('/v1/chat/completions');
    expect(mock.captured[0].headers.authorization).toBe('Bearer sk-test-openai-secret-1234');
    expect(mock.captured[0].body.response_format).toEqual({ type: 'json_object' });
    expect(out.output.summary).toBe('Grounded summary ok');
    expect(out.telemetry.promptTokens).toBe(40);
    expect(out.telemetry.completionTokens).toBe(15);
    expect(out.autoSendForbidden).toBe(true);
    expect(out.draftOnly).toBe(true);
  });

  it('executes anthropic protocol (/v1/messages, x-api-key, anthropic-version, content blocks)', async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'claude-3-7-sonnet', content: [{ type: 'text', text: payloadJson }], usage: { input_tokens: 55, output_tokens: 22 } }));
    });
    servers.push(mock.server);
    const adapter = createMultiProviderModelAdapter({
      provider: 'anthropic', modelId: 'claude-3-7-sonnet', baseUrl: mock.baseUrl, apiKey: 'sk-ant-test-secret-9999', allowLoopbackForTest: true,
    });
    const out = await adapter.generateStructured(makeRequest());
    expect(mock.captured[0].url).toBe('/v1/messages');
    expect(mock.captured[0].headers['x-api-key']).toBe('sk-ant-test-secret-9999');
    expect(mock.captured[0].headers['anthropic-version']).toBe('2023-06-01');
    expect(out.output.summary).toBe('Grounded summary ok');
    expect(out.telemetry.promptTokens).toBe(55);
    expect(out.telemetry.completionTokens).toBe(22);
  });

  it('executes google gemini protocol (/v1beta/models/{model}:generateContent, x-goog-api-key, parts)', async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        modelVersion: 'gemini-2.5-flash',
        candidates: [{ content: { parts: [{ text: payloadJson }] } }],
        usageMetadata: { promptTokenCount: 33, candidatesTokenCount: 19 },
      }));
    });
    servers.push(mock.server);
    const adapter = createMultiProviderModelAdapter({
      provider: 'google', modelId: 'gemini-2.5-flash', baseUrl: mock.baseUrl, apiKey: 'AIzaSyTestSecretKey1234567890abcdef', allowLoopbackForTest: true,
    });
    const out = await adapter.generateStructured(makeRequest());
    expect(mock.captured[0].url).toBe('/v1beta/models/gemini-2.5-flash:generateContent');
    expect(mock.captured[0].headers['x-goog-api-key']).toBe('AIzaSyTestSecretKey1234567890abcdef');
    expect((mock.captured[0].body.generationConfig as Record<string, unknown>).responseMimeType).toBe('application/json');
    expect(out.output.summary).toBe('Grounded summary ok');
    expect(out.telemetry.totalTokens).toBe(52);
  });

  it('executes openrouter protocol (/api/v1/chat/completions, Bearer, HTTP-Referer, X-Title)', async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'openai/gpt-4.1-mini', choices: [{ message: { content: payloadJson } }], usage: { prompt_tokens: 12, completion_tokens: 8 } }));
    });
    servers.push(mock.server);
    const adapter = createMultiProviderModelAdapter({
      provider: 'openrouter', modelId: 'openai/gpt-4.1-mini', baseUrl: mock.baseUrl,
      apiKey: 'or-test-key-abcdef12345', openRouterReferer: 'https://app.northstart.vn', openRouterTitle: 'North Start AI', allowLoopbackForTest: true,
    });
    const out = await adapter.generateStructured(makeRequest());
    expect(mock.captured[0].url).toBe('/api/v1/chat/completions');
    expect(mock.captured[0].headers.authorization).toBe('Bearer or-test-key-abcdef12345');
    expect(mock.captured[0].headers['http-referer']).toBe('https://app.northstart.vn');
    expect(mock.captured[0].headers['x-title']).toBe('North Start AI');
    expect(out.output.summary).toBe('Grounded summary ok');
  });

  it('executes openai_compatible protocol (/v1/chat/completions)', async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'qwen-2.5-72b', choices: [{ message: { content: payloadJson } }], usage: { prompt_tokens: 20, completion_tokens: 10 } }));
    });
    servers.push(mock.server);
    const adapter = createMultiProviderModelAdapter({
      provider: 'openai_compatible', modelId: 'qwen-2.5-72b', baseUrl: mock.baseUrl, allowLoopbackForTest: true,
    });
    const out = await adapter.generateStructured(makeRequest());
    expect(mock.captured[0].url).toBe('/v1/chat/completions');
    expect(out.output.summary).toBe('Grounded summary ok');
    expect(out.generationMode).toBe('MODEL_ASSISTED_TEST_DOUBLE');
  });

  it('executes local_ollama protocol (/api/chat, stream:false, format:json, port allowlist)', async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'qwen2.5:7b', message: { role: 'assistant', content: payloadJson }, prompt_eval_count: 25, eval_count: 14 }));
    });
    servers.push(mock.server);
    const adapter = createMultiProviderModelAdapter({
      provider: 'local_ollama', modelId: 'qwen2.5:7b', baseUrl: mock.baseUrl, enableLocalOllama: true, allowedOllamaPorts: [mock.port],
    });
    const out = await adapter.generateStructured(makeRequest());
    expect(mock.captured[0].url).toBe('/api/chat');
    expect(mock.captured[0].body.stream).toBe(false);
    expect(mock.captured[0].body.format).toBe('json');
    expect(out.output.summary).toBe('Grounded summary ok');
    expect(out.telemetry.promptTokens).toBe(25);
    expect(out.telemetry.completionTokens).toBe(14);
  });

  it('enforces fail-closed schema validation, citation verification, redirect blocking, and secret redaction', async () => {
    const secret = 'sk-super-secret-value-987654321';
    const mock = await startMockServer((req, res) => {
      if (req.headers['x-correlation-id'] === 'bad-schema') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ wrong: 123, citations: [{ sourceId: 'ev-1', quote: 'ok' }] }) } }] }));
        return;
      }
      if (req.headers['x-correlation-id'] === 'redirect-test') {
        res.writeHead(302, { location: 'http://127.0.0.1:1/evil' });
        res.end();
        return;
      }
      res.writeHead(401, { 'content-type': 'text/plain' });
      res.end(`Invalid key provided: ${secret} Authorization: Bearer ${secret}`);
    });
    servers.push(mock.server);
    const adapter = createMultiProviderModelAdapter({
      provider: 'openai', modelId: 'gpt-4.1-mini', baseUrl: mock.baseUrl, apiKey: secret, allowLoopbackForTest: true,
    });

    await expect(adapter.generateStructured(makeRequest('bad-schema'))).rejects.toMatchObject({ code: 'SCHEMA_VALIDATION_FAILED', status: 502 });
    await expect(adapter.generateStructured(makeRequest('redirect-test'))).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', status: 502 });

    let authErr: unknown;
    try { await adapter.generateStructured(makeRequest('auth-error')); } catch (err) { authErr = err; }
    expect(authErr).toBeInstanceOf(ModelProviderError);
    expect((authErr as ModelProviderError).code).toBe('UNAUTHORIZED');
    expect((authErr as ModelProviderError).message).not.toContain(secret);
    expect((authErr as ModelProviderError).message).toContain('[REDACTED');
  });

  it('blocks arbitrary hosts and loopback URLs in live mode across all provider families', () => {
    const hosted: HttpModelProviderFamily[] = ['openai', 'anthropic', 'google', 'openrouter'];
    for (const provider of hosted) {
      expect(() => validateProviderBaseUrl({ provider, baseUrl: 'http://127.0.0.1:4000' })).toThrow(ModelProviderError);
      expect(() => validateProviderBaseUrl({ provider, baseUrl: 'https://evil.attacker.test' })).toThrow(ModelProviderError);
      expect(() => validateProviderBaseUrl({ provider, baseUrl: 'http://api.openai.com' })).toThrow(ModelProviderError);
    }
    expect(validateProviderBaseUrl({ provider: 'openai', baseUrl: 'https://api.openai.com' }).hostname).toBe('api.openai.com');
    expect(validateProviderBaseUrl({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com' }).hostname).toBe('api.anthropic.com');
    expect(validateProviderBaseUrl({ provider: 'google', baseUrl: 'https://generativelanguage.googleapis.com' }).hostname).toBe('generativelanguage.googleapis.com');
    expect(validateProviderBaseUrl({ provider: 'openrouter', baseUrl: 'https://openrouter.ai' }).hostname).toBe('openrouter.ai');

    // Local Ollama rejects disabled flag, non-loopback host, and unauthorized ports
    expect(() => validateProviderBaseUrl({ provider: 'local_ollama', baseUrl: 'http://127.0.0.1:11434' })).toThrow(ModelProviderError);
    expect(() => validateProviderBaseUrl({ provider: 'local_ollama', baseUrl: 'http://10.0.0.5:11434', enableLocalOllama: true })).toThrow(ModelProviderError);
    expect(() => validateProviderBaseUrl({ provider: 'local_ollama', baseUrl: 'http://127.0.0.1:9999', enableLocalOllama: true })).toThrow(ModelProviderError);
    expect(validateProviderBaseUrl({ provider: 'local_ollama', baseUrl: 'http://127.0.0.1:11434', enableLocalOllama: true }).port).toBe('11434');
  });
});
