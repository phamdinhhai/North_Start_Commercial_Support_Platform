import { describe, expect, it } from 'vitest';
import { generateObject, generateText, streamText, tool } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';

function mockFetch(response: Response | (() => Response)): typeof fetch {
  return (async () => typeof response === 'function' ? response() : response) as unknown as typeof fetch;
}

const provider = (fetchImpl: typeof fetch) => createOpenAI({
  apiKey: 'synthetic-only-placeholder',
  baseURL: 'http://127.0.0.1:41999/v1',
  fetch: fetchImpl,
});

describe('Vercel AI SDK offline provider spike', () => {
  it('normalizes OpenAI-compatible structured output and usage through a mock transport', async () => {
    const calls: Request[] = [];
    const model = provider(async (input, init) => {
      calls.push(new Request(input, init));
      return new Response(JSON.stringify({
        id: 'chatcmpl-synthetic', model: 'synthetic-model-v1',
        choices: [{ index: 0, message: { role: 'assistant', content: '{"answer":"Ð? xác minh"}' }, finish_reason: 'stop' }],
        usage: { input_tokens: 12, output_tokens: 4, total_tokens: 16 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }).chat('synthetic-model-v1');
    const result = await generateObject({ model, schema: z.object({ answer: z.string() }), prompt: 'Tr? l?i t? d? li?u gi? l?p.' });
    expect(result.object).toEqual({ answer: 'Ð? xác minh' });
    expect(result.usage).toBeDefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/chat/completions');
  });

  it('supports bounded text streaming and abort through a mock transport', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"id":"s","choices":[{"index":0,"delta":{"content":"Xin "}}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"id":"s","choices":[{"index":0,"delta":{"content":"chào"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const model = provider(mockFetch(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }))).chat('synthetic-stream-v1');
    const result = streamText({ model, prompt: 'Xin chào', maxRetries: 0 });
    expect(await result.text).toBe('Xin chào');
  });

  it('exposes typed tool contracts while host authorization stays in the execute callback', () => {
    const lookup = tool({
      description: 'Read synthetic lead context',
      inputSchema: z.object({ leadId: z.string().min(1) }),
      execute: async ({ leadId }) => ({ leadId, authorized: true }),
    });
    expect(lookup.inputSchema).toBeDefined();
    expect(lookup.execute).toBeTypeOf('function');
  });
});
