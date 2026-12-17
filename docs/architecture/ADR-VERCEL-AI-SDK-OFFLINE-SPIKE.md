# ADR ? Vercel AI SDK offline provider spike

Status: evaluated offline on 17 December 2026

The spike uses `ai@7.1.10` with OpenAI, Anthropic and Google provider packages. All calls use mock `fetch` transports and synthetic payloads. No credentials, hosted inference or external data are used.

| Capability | Result | Integration implication |
|---|---|---|
| OpenAI-compatible chat | PASS | `createOpenAI({ baseURL, fetch }).chat(model)` works with the mock transport. |
| Structured output | PASS | `generateObject` validates a Zod schema. A production adapter should use the newer `generateText` output API. |
| Streaming | PASS | `streamText` consumes SSE chunks with bounded retries. |
| Tool schema | PASS | `tool` exposes typed input and host execution callback. North Start retains authorization around execution. |
| Anthropic / Gemini | package inspection only | Provider-specific offline fixtures remain required before qualification. |

Decision: retain `HttpModelProvider` as the canonical governed adapter. The SDK is suitable as an optional normalization layer for provider chat, structured output and streaming. It does not replace North Start policy, budget, egress, citation or durable-runtime controls.
