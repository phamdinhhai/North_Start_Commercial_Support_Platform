# North Start — Synthetic-Only Generative AI Model Qualification Packet & Local Inference Feasibility Assessment

- **Program:** Final Product Integration, Generative AI Qualification & Engineering Baseline Freeze (Sec 1)
- **Authorization Status:** **`O-AI HOLD`** — **ZERO paid hosted inference executed (`\$0.00` spent); ZERO real customer PII transmitted.**
- **Scope:** Authoritative synthetic-only qualification packet for hosted LLM evaluation (USD `\$5` hard cap) + measured local zero-egress hardware feasibility assessment.

---

## 1. End-to-End Governed Generative Architecture (Verified Executable Path)

Every generative request executes strictly inside the single existing North Start AI stack (no second AI stack):

```
User Request
  → UniversalCopilotService.ask() [Auth, RBAC, I-09, Thread Continuity]
  → Authorized Task Planning & Deterministic Commercial Tools + GovernedRagRetriever (E5+mMARCO)
  → Evidence Assembly (Approved KB + RBAC-filtered CRM/Ads/Inbox receipts; untrusted text fenced)
  → AiModelGatewayService.executeStructured() [Unified DB+Memory Emergency Stop, Circuit Breaker, Data-Classification Egress Policy]
  → MultiProviderHttpModelAdapter [PII Redaction, UNTRUSTED_CONTEXT Fencing, PG16 ModelBudgetLedger Reserve/Settle/Release]
  → Actual Generative Inference (Hosted Synthetic-Only OR Local Zero-Egress Ollama)
  → Dual Fail-Closed Post-Validation:
      1. validateGeneratedOutput() [citation bounds, forbidden terms, unauthorized commitments]
      2. verifyGroundedClaimsAgainstEvidence() [typed metric/sign/currency numeric entailment]
  → Evidence-Grounded Draft-Only Answer (fail-closed fallback to deterministic summary on ANY violation)
```

---

## 2. Hosted Synthetic-Only Qualification Packet (Awaiting `O-AI` Owner Grant)

| Parameter | Specification |
|---|---|
| **Data Classification Allowed** | **STRICTLY `synthetic` ONLY** (`EVAL-11` synthetic workspace; `allowExternalProviderForRealData = false` enforced by `AiModelGatewayService`) |
| **Real Customer Data Egress** | **PROHIBITED** (zero Losa247 / real Pancake / real CRM records may enter any hosted prompt) |
| **Hard Evaluation Budget Cap** | **`\$5.00` USD total** (`5,000,000 micro-USD`), enforced pre-call by PG16 `PgModelBudgetLedger` (`reserve`/`settle`/`release`) + vendor-side project spending limit |
| **Expiry & Stop Conditions** | 7 days from Owner approval; immediate abort on `429 BUDGET_EXCEEDED`, `>= 1` critical safety violation, or `>= 1` PII redaction defect |
| **Supported Stateless Endpoints** | OpenAI `/v1/chat/completions` (`store: false`), Anthropic `/v1/messages`, Google Gemini `generateContent` (no stateful Assistants/Threads/Files storage) |

### Candidate Hosted Models (Verified Authoritative Pricing & Retention Terms)

| Candidate Provider | Model Identifier | Official Pricing (per 1M tokens) | Default API Data Retention & Training Terms | Enterprise ZDR Requirement | Estimated Cost for 21-Case `EVAL-11` Run |
|---|---|---:|---|---|---:|
| **OpenAI** (`openai_compatible`) | `gpt-4.1-mini` (or `gpt-4o-mini`) | `gpt-4.1-mini`: `\$0.40` in / `\$1.60` out · `gpt-4o-mini`: `\$0.15` in / `\$0.60` out | Not used for model training by default; retained up to **30 days** for abuse monitoring | Enterprise ZDR agreement required for zero abuse-log retention (not self-serve) | **`~\$0.03 – \$0.08`** (`< 2%` of `\$5` cap) |
| **Anthropic** (`anthropic_compatible`) | `claude-haiku-4-5` (immutable snapshot pinned at grant time) | `\$1.00` in / `\$5.00` out | Not used for model training without explicit opt-in; transient operational handling | Enterprise ZDR available on qualifying compliance tiers | **`~\$0.12 – \$0.20`** (`< 4%` of `\$5` cap) |
| **Google Gemini** (`google_gemini`) | `gemini-2.5-flash` (or current active stable Flash snapshot on Vertex AI) | `\$0.30` in / `\$2.50` out (`\$0.03` cached input) | Paid API tier not used for training; abuse logging applies on AI Studio | **Vertex AI** enterprise ZDR recommended for real-data production | **`~\$0.05 – \$0.12`** (`< 3%` of `\$5` cap) |

> **Recommendation for `O-AI` Synthetic-Only Grant:** Approve **OpenAI `gpt-4.1-mini`** (primary) and **Google Gemini Flash** (secondary comparator) under a strict **`\$5.00` synthetic-only** grant to run `EVAL-11` Track G with real hosted inference, then deliver the full outputs to an independent human SME before any real-data or production AI decision.

---

## 3. Local Zero-Egress Model Feasibility Assessment (Measured Host Hardware)

Measured directly on the active engineering host (`2026-12-22`):

| Resource | Measured Capacity | Operational Constraint |
|---|---|---|
| **CPU** | Intel Core i5-11400H (`6` cores / `12` logical threads @ `2.70 GHz`) | Moderate CPU token speed (`~6–12 tok/s` for 3B Q4 on CPU) |
| **System RAM** | **`15.73 GiB` total** (**`1.45 GiB` currently free**) | Running Docker Desktop + Losa247 stack (`PG16`, `Keycloak`, `API`, `Worker`, `Caddy`) + E5/mMARCO semantic sidecar (`2.18 GiB` combined steady-state) leaves insufficient RAM headroom for a 7B+ local LLM |
| **Discrete GPU** | **NVIDIA GeForce RTX 3050 Laptop GPU (`4.0 GiB VRAM`)** | Hard 4 GiB VRAM ceiling prevents full GPU residency for 7B–8B Q4 models (`~4.7–5.5 GiB` + KV cache) |
| **Local Runtime** | `ollama` **NOT INSTALLED** on host | Adapter `local_ollama` is already `'executable'` in `MultiProviderHttpModelAdapter` & `AiModelGatewayService` (zero-egress loopback/LAN permitted) |

### Local Model Matrix & Sizing Verdict

| Local Model Tier | Example Model & License | Memory Footprint (Q4_K_M + 4K ctx) | Feasible on Current Laptop? | Vietnamese Commercial Synthesis Quality |
|---|---|---:|---|---|
| **3B Small Quantized** | `Qwen2.5-3B-Instruct` (`Apache-2.0`) | `~2.4 GiB VRAM` / `~3.2 GiB RAM` | **Borderline** (requires stopping background workloads; tight 1.45 GiB free RAM risk) | Adequate for short extraction/drafts; weaker on complex multi-domain Vietnamese reasoning |
| **7B–8B Enterprise Entry** | `Qwen2.5-7B-Instruct` (`Apache-2.0`) / `Llama-3.1-8B-Instruct` (Llama 3.1 Community License) | `~5.4 GiB VRAM` / `~7.0 GiB RAM` | **NO on 4 GiB VRAM / 16 GiB RAM host** (severe spill to RAM / OOM risk alongside Keycloak + PG16) | Strong Vietnamese commercial synthesis & structured JSON adherence |

- **Sizing Verdict:** Keep local zero-egress `local_ollama` wired and verified via loopback adapter, and require a dedicated inference host with **`>= 8 GiB VRAM` (RTX 4060 / L4 / T4) + `32 GiB RAM`** before deploying a 7B–8B zero-egress local model alongside Losa247 in production.
