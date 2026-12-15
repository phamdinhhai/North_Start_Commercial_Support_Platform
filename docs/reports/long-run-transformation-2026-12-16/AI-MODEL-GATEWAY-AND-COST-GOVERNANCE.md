# AI Model Gateway & Cost Governance Specification (§17–§18)

**Date:** 2026-12-16 ICT
**Backend Service:** `product/src/application/assist/ai-model-gateway.service.ts`
**HTTP Endpoints:** `GET /v1/ai-center/gateway`, `POST /v1/ai-center/gateway/policy` (Admin-only)
**Frontend Surface:** `frontend/src/modules/assist/AiGatewayAndOpsPanel.tsx` (mounted in `/ai-center` -> *Quản trị Model & Đánh giá*)

## 1. Capability-Aware Multi-Provider Registry

| Provider Family | Default Model | Capabilities | Data Boundary | Circuit Breaker | Est. Cost / 1k Tokens |
|---|---|---|---|---|---|
| `deterministic_local` | `north-start-rules-v2` | chat, structuredOutput, toolCalling, reranking | `local_only` (zero external egress) | Always closed | `$0` |
| `openai_compatible` | `MODEL_PROVIDER_MODEL` (default `gpt-4o-mini`) | chat, structuredOutput, toolCalling, streaming, embedding | `redacted_pii_only` | Opens after 3 consecutive failures (60s half-open) | `~$0.0004` |
| `anthropic_compatible` | `claude-3-5-haiku-latest` | chat, structuredOutput, toolCalling, streaming | `redacted_pii_only` | Opens after 3 failures | `~$0.0008` |
| `google_gemini` | `gemini-2.5-flash` | chat, structuredOutput, toolCalling, streaming, embedding | `redacted_pii_only` | Opens after 3 failures | `~$0.0003` |
| `local_ollama` | `qwen2.5:7b-instruct` | chat, structuredOutput, toolCalling, streaming, embedding | `local_only` (zero external egress) | Opens after 3 failures | `$0` |

## 2. Task-to-Model Routing & Data-Processing Boundaries

- `classification_extraction`: Prefers `deterministic_local` (`$0`, `<500ms`) for high-reliability extraction.
- `copilot_drafting`, `complex_reasoning`, `executive_summary`: Routes to active configured external provider ONLY when enabled, within workspace budget (`$0.05/req`, `$5.00/day` default), circuit closed, PII redacted (`model-pii-redaction.ts`), and not paused by Emergency AI Disable.
- **No Silent Cross-Provider Egress:** If a workspace restricts real data or activates Emergency AI Pause, routing fails closed to `deterministic_local` — never silently sending data to a different external vendor.
- **Zero Secret Leakage:** API keys never leave server memory and are never returned in `/v1/ai-center/gateway`, logs, or browser storage (verified by `eval03-commercial-reliability.spec.ts`).
