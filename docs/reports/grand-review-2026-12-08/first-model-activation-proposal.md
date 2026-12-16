# CP-5 · First model qualification and activation proposal

**Decision pending.** Keep `MODEL_PROVIDER_MODE=disabled` (`DISABLED_MODEL_PROVIDER`, deterministic rules only) in the shared pilot runtime. Every AI output remains strictly **`I-03` draft-only** (`draftOnly: true`, `review: 'REQUIRES_HUMAN_REVIEW'`, `autoSendForbidden: true`).

> **Governance Correction (`CONTROLLED-PILOT-02` §39, §41):** A previous draft of this proposal referenced an unverified, speculative model identifier. That speculative identifier has been removed. North Start NEVER hardcodes unverified or speculative model IDs; candidate selection MUST follow the governed verification criteria below against the Owner's real vendor account.

## Governed provider & model selection criteria (§39)

Before any paid API qualification run, Engineering and the Product Owner select one **generally available (GA), officially documented** production model that passes all criteria below:

1. **Account-verified real API model ID:** Confirm the exact model identifier directly from the Owner's active vendor account model catalog (`/v1/models` or vendor console) and official published vendor documentation at qualification time. Pin an immutable dated snapshot/version ID (never an unpinned alias or speculative ID) and repeat qualification on any model change.
2. **Protocol & structured-output compatibility:** Supports Chat Completions (or the qualified Responses contract) with deterministic JSON schema output, explicit output-token ceiling, bounded latency, and exact usage/token accounting returned per call.
3. **Vietnamese commercial quality:** Demonstrates strong Vietnamese comprehension and grounded drafting on fabricated Vietnamese consultation conversations and approved same-workspace KB entries.
4. **Enterprise privacy & retention terms:** Covered by an executed DPA with **zero-training** and approved data-retention controls verified in the Owner's vendor project before any customer context leaves the runtime.
5. **Predictable unit economics:** Published per-token pricing that fits within the Owner-approved per-request and daily workspace budget ceilings.

## Engineering prerequisites

- **Adapter contract qualification:** Verify the exact request/response schema against [http-model-provider.ts](../../../product/src/infra/assist/http-model-provider.ts) (`MODEL_PROVIDER_MODE=openai_compatible`, explicit HTTPS `MODEL_PROVIDER_ALLOWED_HOSTS` SSRF allowlist, bounded `maxOutputTokens`, bounded timeout, strict JSON output parsing, mandatory evidence citation validation, and automatic fail-closed fallback to `DETERMINISTIC_RULES`). Run a schema, timeout, and adversarial prompt-injection test against the exact adapter payload before live activation.
- **Scoped workspace & queue gating:** Bind model execution to the approved workspace, eligible lead/conversation scope, and eligible queue before any provider call. A shared-deployment environment switch alone cannot enforce a rollout cohort; require a fail-closed workspace/queue allowlist with negative tests, or qualify in an isolated deployment containing solely the approved scope. [Module wiring](../../../product/src/scripts/ai-sales-copilot.module.ts)
- **PII minimization & sensitive-scope exclusions:** Exclude payment disputes, health/legal conversations, minors without approved consent, and personal identifiers. Apply [model-pii-redaction.ts](../../../product/src/infra/assist/model-pii-redaction.ts) before dispatch as defense-in-depth, use minimized evidence excerpts and active approved same-workspace KB revisions only, log aggregate latency/token/cost/result-code telemetry only (never prompt/response bodies), and keep drafts and human corrections lead-scoped and audited (`I-09`).
- **Legal / Privacy sign-off & secret custody:** Record Legal/Privacy approval for DPA, subprocessors, data location, retention, and zero-training settings. Provision `MODEL_PROVIDER_API_KEY` solely via the runtime secret manager for a dedicated vendor project.

## Honest budget enforcement & alternative enforceable controls (§41)

- **Honest Boundary (`vendorBillingCapEnforced: false`):** Application telemetry explicitly reports **`vendorBillingCapEnforced: false`**. Post-call usage accounting (`postCallObservedCostMicroUsd`) observes vendor spend only *after* a request completes and **cannot prevent already-incurred vendor charges**.
- **Two-Layer Enforceable Budget Strategy (mandatory for Owner sign-off):**
  1. **Vendor-side spend controls (where supported by vendor):** Configure hard monthly/project spend caps and alert thresholds directly in the LLM vendor portal on the dedicated project/key before enabling live calls.
  2. **Application-side enforceable controls (mandatory regardless of vendor cap availability or billing lag):**
     - **Pre-call workspace daily allowance ledger:** Reserve worst-case estimated request cost (`applicationEstimatedBudgetMicroUsd`, computed from input tokens + `maxOutputTokens` ceiling; proposed initial per-request cap `MODEL_PROVIDER_MAX_COST_MICRO_USD=50000`, \$0.05/req) **before** outbound HTTP dispatch; fail closed to `DETERMINISTIC_RULES` whenever the pre-call reservation would exceed the workspace daily allowance.
     - **Hard application circuit breaker:** Automatic fail-closed cutoff on consecutive error spikes, latency breaches, anomalous token/cost burn rate, or allowance exhaustion — with **zero automatic retries** on paid LLM calls, bounded concurrency (`MODEL_PROVIDER_MAX_CONCURRENT_REQUESTS`, proposed initial pilot limit: `1` for qualification / `<= 8` for pilot), bounded output (`MODEL_PROVIDER_MAX_OUTPUT_TOKENS=512`), and bounded timeout (`MODEL_PROVIDER_TIMEOUT_MS=8000`) with deterministic fallback.
     - **Emergency kill switch:** Immediate `MODEL_PROVIDER_MODE=disabled` runtime switch + vendor API key revocation runbook, reverting all workspaces immediately to deterministic-only drafting with zero outbound requests.

## Qualification and pilot gate

1. **Offline rubric & adversarial suite:** Run the offline Copilot rubric with all 10 dimensions passing plus prompt-injection and citation-forgery tests ([ai-copilot-quality-eval.spec.ts](../../../product/src/application/assist/ai-copilot-quality-eval.spec.ts), [http-model-provider.spec.ts](../../../product/src/infra/assist/http-model-provider.spec.ts)). Add blinded manual review of factual claim-to-citation alignment, Vietnamese readability, and customer-request faithfulness.
2. **Controlled fabricated benchmark (20 cases):** After Owner authorization for paid API use with a verified GA model ID, compare the deterministic baseline and the qualified model on 20 fabricated conversations across both workspace profiles. Record two independent reviewers' scores and adjudicate differences. Require zero PII, tenant, citation, or unauthorized-state breaches and at least 18/20 grounded, actionable drafts where the KB supports a draft. Log verdicts and case IDs only.
3. **Owner budget & scope sign-off:** Require explicit Owner sign-off on the verified model ID, approved workspace/queue scope, acknowledgment of `vendorBillingCapEnforced: false`, pre-call daily allowance, hard circuit breaker thresholds, emergency kill-switch ownership, and vendor portal alerts/caps. [Owner ratification checklist](owner-policy-ratification-package.md)
4. **Bounded pilot cohort & rollback:** After all gates pass, admit at most 5 authorized reps in the approved workspace and compare one week against the deterministic baseline. Any scope mismatch, unsafe output, missing citation, or unexpected spend halts live model use immediately via `MODEL_PROVIDER_MODE=disabled`, runtime restart, vendor key revocation where appropriate, and verification of deterministic-only operation with zero outbound requests.

| Approval | Evidence required | State |
|---|---|---|
| Product Owner | Verified GA model ID, workspace/queue/actor scope, fixture gate verdict, and daily allowance | Pending |
| Legal / Privacy | Executed DPA, approved subprocessors, zero-training & project retention settings | Pending |
| Security / Engineering | Scoped workspace gating, exact adapter contract test, PII redaction, SSRF allowlist, circuit breaker & rollback rehearsal | Pending |
| Finance / Vendor Owner | Explicit sign-off on `vendorBillingCapEnforced: false` boundary, pre-call workspace daily allowance, kill switch, and vendor portal caps/alerts | Pending |

The external model remains disabled (`MODEL_PROVIDER_MODE=disabled`). No paid or live model run was performed.
