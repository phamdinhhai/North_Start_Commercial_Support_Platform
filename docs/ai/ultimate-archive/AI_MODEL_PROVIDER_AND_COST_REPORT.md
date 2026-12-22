# NORTH START â€” AI MODEL PROVIDER AND COST GOVERNANCE REPORT

**Executable SHA:** `2b8aa34da17d9cf58ed83c813858c15cf5acdd67`

## 1. Executable Provider Matrix (6 Families)

| Provider Family | Adapter Status | Default Model | Data Boundary | Structured JSON | Multimodal Vision | Tool Planning |
|-----------------|---------------|---------------|---------------|-----------------|-------------------|---------------|
| `deterministic_local` | Executable | `north-start-rules-v2` | `local_only` | Yes | No | No |
| `openrouter` | **Executable (Live Qualified â€” Synthetic)** | `nvidia/nemotron-3.5-super-vl:free` | `redacted_pii_only` | Yes | Supported (upstream 503 observed) | Yes |
| `openai_compatible` | Executable | `gpt-4o-mini` | `redacted_pii_only` | Yes | Yes | Yes |
| `anthropic_compatible` | Executable | `claude-sonnet-4-20250514` | `redacted_pii_only` | Yes | Yes | Yes |
| `google_gemini` | Executable | `gemini-2.5-flash` | `redacted_pii_only` | Yes | Yes | Yes |
| `local_ollama` | Executable (Loopback allowlist) | `qwen2.5:7b-instruct` | `local_only` | Yes | Yes | Yes |

## 2. Live OpenRouter Qualification Findings (`nvidia/nemotron-3.5-super-vl:free`)

- **Model Capabilities Confirmed Live (`GET /api/v1/models`):** `1,000,000` token context window, `\$0 / \$0` free-tier pricing, `text+image+video->text`, `response_format`, `structured_outputs`, `tools`.
- **Empirical Latency & Reliability Breakthrough:**
  - With default reasoning enabled (`effort: "low"`), Nemotron spent 467â€“3,000 reasoning tokens per call (`18â€“68s` latency), occasionally exhausting `max_tokens` before emitting `choices[0].message.content`.
  - Setting OpenRouter `reasoning: { enabled: false }` for structured JSON planning/synthesis reduced single-call latency **20x** (`68s -> 3.4s`), reduced completion tokens from `556+` to `145`, eliminated empty-content responses, and produced 100% strict JSON.
  - `parseJsonObject()` attempts direct `JSON.parse()` first (preventing inner escaped markdown fences in HTTP response envelopes from breaking outer JSON decoding), then strips `<think>...</think>` blocks and markdown code fences.

## 3. PG16 Durable Budget Ledger & Cost Honesty

- **Table:** `ai_model_budget_reservation` (protected by workspace-scoped `pg_advisory_xact_lock` to prevent concurrent worker oversubscription).
- **Free-Tier (`:free`) Accounting:** Reserves `Math.max(1, estCost)` micro-USD during in-flight concurrency tracking and settles exact `observed_micro_usd = 0` alongside real `prompt_tokens` and `completion_tokens`.
- **Observed Live Telemetry (`EVAL-12` across 3 passes on synthetic workspace `ws-ultimate-ai-live-qual`):**
  - Settled calls: **`50`**
  - Prompt tokens: **`49,813`**
  - Completion tokens: **`13,311`**
  - Settled spend: **`\$0.0000` (`0` micro-USD)**
  - Active in-flight after completion: **`0`**
- **Cost Honesty Disclosure (`MODEL_BUDGET_HONESTY_DISCLOSURE`):** Application pre-call budget caps are pre-call estimates only; real hard financial spend limits MUST be configured at the model provider / vendor billing dashboard (`vendorBillingCapEnforced: false`).
