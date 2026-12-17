# ADR — AI gateway v2 provider identity and capability routing

Status: Proposed for offline qualification

The existing `HttpModelProvider` remains the governed execution adapter. This slice adds a registry that keeps provider, endpoint, requested model, revision, protocol, capability set, data boundary and qualification status explicit. Routing fails closed when a capability or data boundary is not satisfied. No endpoint is activated by registration, and no credential is stored by the registry.

| Option | Evidence | Decision |
|---|---|---|
| Existing adapter plus typed registry | Existing TypeScript/NestJS path, offline tests, SSRF and budget guards already present | Select for M1 slice |
| Vercel AI SDK direct provider packages | `ai` 7.1.10 is Apache-2.0 and Node >=22. It could normalize streaming and tool calls, but would add a dependency and needs a separate contract spike | Evaluate before adoption |
| LangGraph.js | Useful durable graph primitives, but the existing Durable Agent Runtime is canonical | Do not introduce yet |
| LiteLLM | Provider normalization and budgets require an extra process and data boundary | Do not deploy yet |

This decision does not qualify hosted providers, OpenRouter downstream routing, native tool calling, streaming, credentials or live data processing. Those require provider-specific offline contract tests and the applicable authorization.
