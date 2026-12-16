# Owner Policy Ratification & AI Model Activation Readiness Package (`§11` / `§15`)

**Date:** 2026-12-09
**Branch:** `candidate/controlled-pilot-01`
**Status:** **OWNER RATIFIED FOR CONTROLLED ACCEPTANCE WORKSPACE (`acceptance-general-9d39aa63`)** per `CONTROLLED-PILOT-01` §§3–4 (2026-12-09) — Configurable Starter Policies ONLY (NOT universal immutable invariants; NO blanket activation of unapproved workspaces).
**Preset Reference:** [pilot-starter-policies.ts](file:///D:/AI-for-Enterprise/ns-integrated-candidate/product/src/domain/distribution/pilot-starter-policies.ts)

---

## 1. Distribution & Attention Policy Ratification Table (`DIST-POL-01..04`, `ATT-POL-01..05`)

> Feature flags `DISTRIBUTION_ENABLED` and `ATTENTION_ENABLED` remain **`false` by default (ADR-007)**. Ratifying these pilot starter defaults authorizes controlled per-workspace opt-in only; every non-frozen parameter stays configurable per workspace policy revision.

| Policy ID | Domain & Parameter | Available Options | Recommended Pilot Starter Default | Governance Boundary | Owner Decision |
|---|---|---|---|---|---|
| **`DIST-POL-01`** | Overlapping distribution policy resolution | `fail_closed_conflict` \| `explicit_priority` | **`fail_closed_conflict`** (refuse ambiguous overlaps) | Configurable per workspace revision | `[x] Approved (2026-12-09)` |
| **`DIST-POL-02`** | Capacity bucket scope & daily cap | `per_policy` \| `per_recipient` \| `workspace_global` | **`per_recipient`**, **`dailyCapPerRecipient: 30`** proposals/day (distinct from active workload & pending reservations) | Configurable per workspace revision | `[x] Approved (2026-12-09)` |
| **`DIST-POL-03`** | Fairness strategy & proposal TTL | `round_robin` \| `lowest_load` \| `weighted` \| `manager_order` | **`round_robin`** (`user_id_lexicographical` tie-break), **`proposalTtlHours: 24`** (expired proposals release capacity) | Configurable per workspace revision | `[x] Approved (2026-12-09)` |
| **`DIST-POL-04`** | Responsibility & acceptance boundary | Proposal-only (`explicitRecipientAcceptance: true`) | **`explicitRecipientAcceptance: true`** — proposals NEVER mutate Lead owner or CE-1 state | **FROZEN (`I-03`, `I-09`, ADR-011)** | **Locked (Preserved)** |
| **`ATT-POL-01`** | SLA clock mode, timezone, working hours & first-response target | `workspace_working_time` \| `assignee_working_time` \| `elapsed` | **`workspace_working_time`**, IANA **`Asia/Ho_Chi_Minh`**, **`08:30–18:00` Mon–Sat (`[1..6]`)**, **`firstResponseSlaMinutes: 15`** (`900s`), **`warningMinutes: 10`** (`breachWarningElapsedSeconds: 600`) | Configurable per workspace; invalid TZ fails closed to `UNKNOWN` (`I-08`) | `[x] Approved (2026-12-09)` |
| **`ATT-POL-02`** | Policy revision behavior on open obligations | `freeze_snapshot` \| `recompute_in_place` \| `conflict_manual_review` | **`freeze_snapshot`** (open cycles keep original bound snapshot; new cycles use new revision) | Configurable per workspace revision | `[x] Approved (2026-12-09)` |
| **`ATT-POL-03`** | DST ambiguity handling | `reject_unknown` \| `earlier_instant` \| `later_instant` | **`reject_unknown`** (fail-closed to `UNKNOWN`; `Asia/Ho_Chi_Minh` has no DST) | Configurable per workspace revision | `[x] Approved (2026-12-09)` |
| **`ATT-POL-04`** | Archive & bot closure semantics | `lifecycle_only` (only verified human reply closes SLA) | **`lifecycle_only`** — archive & bot replies NEVER advance `lastHumanCloseAt` or close SLA | **FROZEN (`I-03`, `I-04`)** | **Locked (Preserved)** |
| **`ATT-POL-05`** | Subsequent/next-response SLA mode | `none` \| `after_each_human_reply` \| `once_per_cycle` | **`none`** (`nextResponseTargetSeconds: null`; pilot focuses on 15m first response) | Configurable per workspace revision | `[x] Approved (2026-12-09)` |

### Controlled Pilot Activation Steps (Post-Ratification)
1. Set `DISTRIBUTION_ENABLED=true` and `ATTENTION_ENABLED=true` and list the approved workspace IDs in `DISTRIBUTION_ALLOWED_WORKSPACES` and `ATTENTION_ALLOWED_WORKSPACES` (comma-separated exact IDs) after verifying PostgreSQL migrations and active workspace memberships (`ADR-006`).
2. Record initial workspace policy revisions via authorized Admin/Manager APIs using ratified values (never hard-coded overrides).
3. Verify audit trail entries (`distribution_audit`, `attention_obligation_event`) and confirm `viewer` accounts remain strictly read-only and ineligible as recipients.

---

## 2. AI Model Activation Readiness Checklist (`§15` / `GR06-F04`)

> Default runtime mode is **`MODEL_PROVIDER_MODE=disabled`** (`DISABLED_MODEL_PROVIDER` — deterministic rules only, zero external API calls, zero token cost). Every model output remains strictly **`I-03` draft-only** (`draftOnly: true`, `review: 'REQUIRES_HUMAN_REVIEW'`, `autoSendForbidden: true`). Live activation requires every gate below to be signed off.

### 2.1 Legal, DPA & Provider Retention Controls
- [ ] **DPA & Subprocessor Sign-Off:** Execute external LLM vendor Data Processing Agreement (DPA) covering minimized conversation excerpts, lawful processing basis, cross-border transfer terms, and approved subprocessor list.
- [ ] **Provider Retention & Zero-Training Verification:** Confirm enterprise/API tier has **zero-training** and minimal/zero-data-retention enabled in the vendor console and contract; verify no prompt/response bodies containing customer text are echoed to application logs.
- [ ] **Out-of-Band Secret Provisioning:** Provision `MODEL_PROVIDER_API_KEY` solely through the runtime secret manager / encrypted deployment environment — **NEVER** commit credentials into git, `.env` templates, logs, or reports.

### 2.2 Expanded PII Minimization & Sensitive Conversation Scope
- [ ] **Expanded PII & Secret Minimization Verified:** Confirm [model-pii-redaction.ts](file:///D:/AI-for-Enterprise/ns-integrated-candidate/product/src/infra/assist/model-pii-redaction.ts) (`redactPiiForModel`) strips before any outbound model call:
  - Email addresses (`[REDACTED_EMAIL]`), Vietnam & international phone numbers (`[REDACTED_PHONE]`).
  - Vietnam national ID / CCCD (12 digits) and CMND (9 digits) (`[REDACTED_NATIONAL_ID]`) without corrupting VND pricing.
  - Bank/card numbers (13–19 digits with optional spaces/dashes) (`[REDACTED_CARD_OR_ACCOUNT]`).
  - JWTs (`eyJ...`) and Bearer / vendor API tokens (`Bearer ...`, `sk-...`, `ghp_...`, `EAAG...`) (`[REDACTED_TOKEN]`).
  - Labeled street-address lines (`Địa chỉ: ...` / `Address: ...`) (`[REDACTED_ADDRESS]`).
  - *Honest Boundary:* Regex minimization is defense-in-depth and cannot guarantee removal of arbitrary free-form PII (e.g., personal names or unlabeled addresses); legal DPA and scope controls remain mandatory.
- [ ] **Sensitive Conversation Scope & Exclusions Defined:** Enable external model assistance per-workspace only for approved commercial consultation queues. Exclude regulated/sensitive conversations (medical, legal, payment dispute, minors without consent) and enforce real-only approved KB grounding (`isSynthetic` separation).

### 2.3 SSRF Allowlist, Prompt-Injection & Citation Verification Evaluation
- [ ] **Explicit SSRF HTTPS Allowlist:** Set `MODEL_PROVIDER_MODE=openai_compatible`, `MODEL_PROVIDER_BASE_URL=https://<approved-host>`, `MODEL_PROVIDER_ALLOWED_HOSTS=<approved-host>`, and `MODEL_PROVIDER_MODEL_ID=<approved-model>`. (`test_double` is loopback-only and always reports `MODEL_ASSISTED_TEST_DOUBLE`.)
- [ ] **Prompt-Injection & Citation Evaluation Passed:**
  - *Honest Security Boundary:* Delimiter fencing (`<<<UNTRUSTED_CONVERSATION_CONTEXT>>>`) is **defense-in-depth only**, never a complete security boundary against prompt injection.
  - **Authoritative Enforcement Gate:** Strict JSON schema parsing (`outputContract.parse`), mandatory verification that every cited `sourceId` belongs to the authorized KB/receipt evidence set (`EVIDENCE_CITATION_MISSING`), immutable `draftOnly: true` / `autoSendForbidden: true` output invariants, and automatic fail-closed fallback to `DETERMINISTIC_RULES`.
  - Confirm adversarial prompt-injection + citation-forgery test suite passes in [http-model-provider.spec.ts](file:///D:/AI-for-Enterprise/ns-integrated-candidate/product/src/infra/assist/http-model-provider.spec.ts) before pilot enablement.

### 2.4 Workspace Application Budget vs Vendor Billing Cap & Concurrency Controls
- [ ] **Honest Budget Boundary Acknowledged:**
  - Application code enforces **`applicationEstimatedBudgetMicroUsd`** (worst-case input + `maxOutputTokens` estimate) **BEFORE** calling the provider (`MODEL_PROVIDER_MAX_COST_MICRO_USD=50000`, \$0.05/req) and observes **`postCallObservedCostMicroUsd`** from vendor usage telemetry.
  - Telemetry explicitly reports **`vendorBillingCapEnforced: false`** — post-call overage detection **DOES NOT** prevent already-incurred vendor spend.
  - **Mandatory Pre-Activation Gate:** Configure **hard monthly & daily spend limits and billing alerts directly in the LLM vendor portal** before setting `MODEL_PROVIDER_MODE=openai_compatible`.
- [ ] **Concurrent Request & Retry Cost Controls Configured:**
  - `MODEL_PROVIDER_TIMEOUT_MS=8000` (bounded `[100, 60000]`; timeouts fail closed to `DETERMINISTIC_RULES`).
  - `MODEL_PROVIDER_MAX_OUTPUT_TOKENS=512` (bounded `[32, 4096]`).
  - `MODEL_PROVIDER_MAX_CONCURRENT_REQUESTS=8` (bounded `[1, 64]`; excess concurrent requests fail closed with `BUDGET_EXCEEDED` before hitting the provider).
  - **Zero automatic retries** on paid external LLM calls inside `HttpModelProvider` (prevent retry cost amplification; fallback immediately to `DETERMINISTIC_RULES`).

### 2.5 Human Review & Audited Correction Loop
- [ ] **Human Review Workflow Active:** Train pilot Sales reps that AI drafts require human review before manual sending, and verify human edits persist via `POST /v1/copilot/corrections` (`copilot_draft_human_corrected` in `audit_record`, Lead-scoped RBAC `I-09`, zero commercial state mutation `I-03`).

---

## 3. Sign-Off Record

| Role | Name | Scope Approved | Date | Signature / Ticket Ref |
|---|---|---|---|---|
| Product / Business Owner | `________________` | `DIST-POL-01..03`, `ATT-POL-01..03/05`, Sensitive Scope, Pilot Activation | `____-__-__` | `________________` |
| Legal / Privacy Officer | `________________` | LLM Vendor DPA, Subprocessors, Zero-Training & Retention Settings | `____-__-__` | `________________` |
| Security / Engineering Lead | `________________` | PII Redaction, SSRF Allowlist, Prompt-Injection Eval, Vendor Hard Billing Cap, Concurrency Cap | `____-__-__` | `________________` |
