# NORTH START â€” AI ARCHITECTURE AND RUNTIME SPECIFICATION

**Executable SHA:** `2b8aa34da17d9cf58ed83c813858c15cf5acdd67`  
**Architecture Verification:** `npm run architecture:check:strict` = **PASS (0 findings)**

## 1. Unified Cognitive Execution Loop

Every generative request flows through a single governed runtime pipeline (zero shadow AI stacks):

```mermaid
flowchart LR
  U["Operator / Copilot / SSE Stream"] --> G["Auth + Prompt-Injection Pre-Gate + Gateway Policy (O-AI / Kill-Switch / CB)"]
  G --> C["Context Assembly (Data Quality + I-09 Memory + Dynamic Top-3 Skills + Authorized Tool Catalog)"]
  C --> P["LLM Planner (Structured JSON + Citations)"]
  P --> T["Authorized Tool Execution (10 R0_READ Tools, Per-Step Actor Revalidation)"]
  T --> R{"Bounded Iterative Replan (<= 1)?"}
  R -- Yes --> T
  R -- No --> S["LLM Grounded Synthesis (Vietnamese Draft-Only)"]
  S --> V["Dual Verification (Typed Claim Grounding + Output Claim Validator)"]
  V --> D["Durable PG16 Persistence (agent_run + agent_step + ai_model_budget_reservation)"]
  D --> U
```

## 2. Core Runtime Modules & Ports

| Layer | Module / File | Responsibility | Line Budget |
|-------|---------------|----------------|-------------|
| Port | `product/src/ports/model-provider.ts` | `ModelProvider`, `ModelImagePart`, `ModelBudgetLedger`, `assertModelRequestContext` (`timeoutMs` 100..90,000ms) | 293 |
| Port | `product/src/ports/commercial-tool-registry.ts` | 13 `CommercialToolId`s, `inputSchema`, `listAuthorizedToolsAsync` | 72 |
| Application | `product/src/application/assist/core-brain.service.ts` | Master LLM cognitive loop, SSE `onProgress` stages, pre-step PG16 persistence, interrupted-run recovery | 495 |
| Application | `product/src/application/assist/core-brain-context.helper.ts` | Data-quality, I-09 memory, dynamic top-3 skill selection, KB citation extraction, dual answer verification | 299 |
| Application | `product/src/application/assist/core-brain-claim-grounding.ts` | Typed numeric/metric/sign/currency entailment with Vietnamese unit & list-ordinal hygiene | 299 |
| Application | `product/src/application/assist/ai-model-gateway.service.ts` | 6-provider routing, DB + memory emergency kill-switch, circuit breaker, O-AI real-data egress gate | 499 |
| Application | `product/src/application/assist/multimodal-vision.service.ts` | Governed multimodal image analysis over `PgMediaAssetStore` + `AiModelGatewayService` (I-03 draft-only) | 186 |
| Application | `product/src/application/assist/durable-agent-runtime.service.ts` | Durable agent execution, proposal approval lifecycle & LLMOps budget ledger metrics | 494 |
| Infra | `product/src/infra/assist/multi-provider-model-adapters.ts` | Unified OpenAI, OpenRouter, Anthropic, Google Gemini & Ollama HTTP adapter with DNS-rebinding SSRF guard & multimodal `imageParts` | 409 |
| Infra | `product/src/infra/assist/pg-durable-agent-runtime.store.ts` | PG16 `agent_run` (with Migration 093 `idempotency_key`, `lease_owner`, `lease_expires_at`), `agent_step`, `agent_action_proposal` | 491 |
| Infra | `product/src/infra/assist/pg-durable-memory.store.ts` | PG16 4-tier memory (`working`, `episodic`, `semantic`, `procedural`) with I-09 SQL ACL & conflict preservation | 137 |
| Infra | `product/src/infra/assist/pg-model-budget-ledger.ts` | PG16 transactional advisory-locked budget reservation, settlement, release, ambiguous marking & token telemetry | 385 |
| API | `product/src/api/ai-memory-and-stream.controller.ts` | `/v1/ai-center/memory`, `/v1/ai-center/copilot/stream` (live SSE stages), `/v1/ai-center/vision/analyze-asset` | 165 |
| Worker | `product/src/scripts/sync-worker.ts` | Recurring sync, workflow automation, workforce schedules (incl. `AG-05_MARKETING_INTELLIGENCE`) & bounded DLQ replay | 341 |

## 3. Real-Time Streaming & Cancellation Semantics

- `POST /v1/ai-center/copilot/stream` opens a `text/event-stream; charset=utf-8` stream with `Cache-Control: no-store`.
- Emits live events: `stage` (`planning`, `context_assembled`, `plan_ready`, `tool_start`, `tool_done`, `replanning`, `synthesizing`, `verified`), `result`, `done`, or `error`.
- Registers `req.raw.once('close', () => abortController.abort())` to cooperatively cancel in-flight LLM/tool steps and record `status = 'cancelled'` in `agent_run`.
