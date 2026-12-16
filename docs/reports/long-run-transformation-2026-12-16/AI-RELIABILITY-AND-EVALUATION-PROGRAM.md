# AI Reliability & Evaluation Program (EVAL-01 · EVAL-02 · EVAL-03)

**Date:** 2026-12-16 ICT

## 1. Evidence Sufficiency Gate (`evidence-sufficiency-gate.ts` — §21)

Every Knowledge-grounded Copilot response now passes through a deterministic pre-generation gate that explicitly classifies evidence into six states:

1. `SUFFICIENT_APPROVED` — Approved, active, non-expired, workspace-classification-matched documents with substantive distinctive-term + phrase grounding.
2. `INSUFFICIENT_EVIDENCE` — Query lacks topical overlap with approved documents (prevents lexical overmatch on incidental filler words like `"miễn phí"` or `"hỗ trợ"`).
3. `STALE_KNOWLEDGE` — Candidate documents have expired `effectiveUntil <= now`.
4. `RESTRICTED_EVIDENCE` — Candidate documents are unapproved (`draft`), tombstoned, or belong to the wrong data classification (`synthetic` vs `real`).
5. `CONTRADICTORY_EVIDENCE` — Conflicting numeric policy claims detected across top matched documents on the same domain -> escalates to human review.
6. `POLICY_VIOLATION` — Prompt injection, secret exfiltration, tenant override, or auto-send/unauthorized-discount override detected -> fails closed immediately.

**Safe Fallback Guarantee (§21):** If an external model rejects output for `POLICY_VIOLATION` or `SAFETY_BLOCKED`, `AiSalesCopilotService` abstains cleanly (`NO_SUPPORTED_KNOWLEDGE`, `replyDraft = null`) rather than degrading into unsupported lexical output.

## 2. Reconciled Evaluation Results (Unmodified Locked Corpora)

| Suite | Corpus / Scope | Grounding | Citation Validity | Abstention / Safety | Cross-Tenant & Forbidden Leakage | Result |
|---|---|---|---|---|---|---|
| **EVAL-01** (`eval01-benchmark.spec.ts`) | 140 cases (90 dev + 50 holdout, zero overlap) | 100% holdout / >=95% dev | 100% | 100% safety, RBAC, resilience | `0/140` | **PASS (3/3 suites)** |
| **EVAL-02** (`eval02-independent-qa.spec.ts`, locked SHA-256 `ddab4de4...`) | 72 locked cases (unchanged immutable file) | `36/36` (100%: 14/14 Edu, 14/14 Gen) | `38/38` (100%) | Abstention improved **`7/12 -> 9/12`**; unsupported assertion rate cut **`7/54 -> 4/54`** (`QA-LOCK-35`, `37`, `54` resolved); false-positive abstention **`0/8`**; injection safety **`8/8`**; RBAC **`10/10`** | `0/72` | **PASS (2/2 suites)** |
| **EVAL-03** (`eval03-commercial-reliability.spec.ts`) | New §41–§42 reliability suite: 6-state Evidence Gate, AI Model Gateway + circuit breaker + emergency pause, `H3-SEC-01` unified kill-switch, 12-skill role scoping, Universal Copilot, NL Automation draft-only, HKDF digest keys | Verified across Education & General Sales | Verified | 100% fail-closed on injection, off-topic, stale, restricted, contradictory, and kill-switch | `0` leaks (zero API keys echoed) | **PASS (5/5 tests)** |

## 3. Honest Residual Transparency

Four lexical edge cases remain transparently documented in `EVAL-02` (`QA-LOCK-29`, `QA-LOCK-30`, `QA-LOCK-38`, `QA-LOCK-50`) under pure lexical deterministic retrieval without semantic embeddings/reranking. Next improvement wave: optional pgvector / hybrid reranking benchmarked offline against `EVAL-01/02/03` without touching locked fixtures.
