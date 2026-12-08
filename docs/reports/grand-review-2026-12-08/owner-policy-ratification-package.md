# Owner Policy Ratification & AI Model Enablement Package (`§11` / `§14`)

**Date:** 2026-12-09
**Branch:** `candidate/integrated-ads-j02-j01`
**Status:** Pending Explicit Owner Ratification (`recommendedPilotDefaultsOnly: true` — NOT canonical invariants; NO blanket activation approved)
**Preset Reference:** [pilot-starter-policies.ts](file:///D:/AI-for-Enterprise/ns-integrated-candidate/product/src/domain/distribution/pilot-starter-policies.ts)

---

## 1. Distribution & Attention Policy Ratification Table (`DIST-POL-01..04`, `ATT-POL-01..05`)

> Feature flags `DISTRIBUTION_ENABLED` and `ATTENTION_ENABLED` remain **`false` by default (ADR-007)**. Ratifying these pilot starter defaults authorizes controlled per-workspace opt-in only; every non-frozen parameter stays configurable per workspace policy revision.

| Policy ID | Domain & Parameter | Available Options | Recommended Pilot Starter Default | Governance Boundary | Owner Decision |
|---|---|---|---|---|---|
| **`DIST-POL-01`** | Overlapping distribution policy resolution | `fail_closed_conflict` \| `explicit_priority` | **`fail_closed_conflict`** (refuse ambiguous overlaps) | Configurable per workspace revision | `[ ] Approve` / `[ ] Override` |
| **`DIST-POL-02`** | Capacity bucket scope & daily cap | `per_policy` \| `per_recipient` \| `workspace_global` | **`per_recipient`**, **`dailyCapPerRecipient: 30`** proposals/day | Configurable per workspace revision | `[ ] Approve` / `[ ] Override` |
| **`DIST-POL-03`** | Fairness strategy & proposal TTL | `round_robin` \| `lowest_load` \| `weighted` \| `manager_order` | **`round_robin`** (`user_id_lexicographical` tie-break), **`proposalTtlHours: 24`** (expired proposals release capacity) | Configurable per workspace revision | `[ ] Approve` / `[ ] Override` |
| **`DIST-POL-04`** | Responsibility & acceptance boundary | Proposal-only (`explicitRecipientAcceptance: true`) | **`explicitRecipientAcceptance: true`** — proposals NEVER mutate Lead owner or CE-1 state | **FROZEN (`I-03`, `I-09`, ADR-011)** | **Locked (Info Only)** |
| **`ATT-POL-01`** | SLA clock mode, timezone, working hours & first-response target | `workspace_working_time` \| `assignee_working_time` \| `elapsed` | **`workspace_working_time`**, IANA **`Asia/Ho_Chi_Minh`**, **`08:30–18:00` Mon–Sat (`[1..6]`)**, **`firstResponseSlaMinutes: 15`**, **`warningMinutes: 10`** (`66%` = 594s) | Configurable per workspace; invalid TZ fails closed to `UNKNOWN` (`I-08`) | `[ ] Approve` / `[ ] Override` |
| **`ATT-POL-02`** | Policy revision behavior on open obligations | `freeze_snapshot` \| `recompute_in_place` \| `conflict_manual_review` | **`freeze_snapshot`** (open cycles keep original bound snapshot; new cycles use new revision) | Configurable per workspace revision | `[ ] Approve` / `[ ] Override` |
| **`ATT-POL-03`** | DST ambiguity handling | `reject_unknown` \| `earlier_instant` \| `later_instant` | **`reject_unknown`** (fail-closed to `UNKNOWN`; `Asia/Ho_Chi_Minh` has no DST) | Configurable per workspace revision | `[ ] Approve` / `[ ] Override` |
| **`ATT-POL-04`** | Archive & bot closure semantics | `lifecycle_only` (only verified human reply closes SLA) | **`lifecycle_only`** — archive & bot replies NEVER advance `lastHumanCloseAt` or close SLA | **FROZEN (`I-03`, `I-04`)** | **Locked (Info Only)** |
| **`ATT-POL-05`** | Subsequent/next-response SLA mode | `none` \| `after_each_human_reply` \| `once_per_cycle` | **`none`** (`nextResponseTargetSeconds: null`; pilot focuses on 15m first response) | Configurable per workspace revision | `[ ] Approve` / `[ ] Override` |

### Controlled Pilot Activation Steps (Post-Ratification)
1. Enable `DISTRIBUTION_ENABLED=true` and `ATTENTION_ENABLED=true` ONLY in the approved pilot workspace(s) after verifying PostgreSQL migrations `001..053` and active workspace memberships (`ADR-006`).
2. Record initial workspace policy revisions via authorized Admin/Manager APIs using the ratified values (never hard-coded overrides).
3. Verify audit trail entries (`distribution_audit`, `attention_obligation_event`) and confirm `viewer` accounts remain strictly read-only and ineligible as recipients.

---

## 2. AI Model Provider Enablement Checklist (`§14` / `GR06-F04`)

> Default runtime mode is **`MODEL_PROVIDER_MODE=disabled`** (`DISABLED_MODEL_PROVIDER` — deterministic rules only, zero external API calls, zero token cost). All model outputs remain strictly **`I-03` draft-only** (`review: 'REQUIRES_HUMAN_REVIEW'`, `autoSendForbidden: true`).

### Pre-Activation Checklist (Zero Secrets Stored in Repository)
- [ ] **Owner & Legal Data-Processing Approval (DPA):** Confirm external LLM vendor DPA covers workspace conversation excerpts (post-PII minimization) and explicitly prohibits model training on customer data.
- [ ] **Secret Provisioning (Out-of-Band Only):** Provision `MODEL_PROVIDER_API_KEY` solely through the runtime secret manager / encrypted deployment environment — **NEVER** commit credentials into git, `.env` templates, logs, or reports.
- [ ] **Explicit SSRF HTTPS Allowlist:** Set `MODEL_PROVIDER_MODE=openai_compatible`, `MODEL_PROVIDER_BASE_URL=https://<approved-host>`, `MODEL_PROVIDER_ALLOWED_HOSTS=<approved-host>`, and `MODEL_PROVIDER_MODEL_ID=<approved-model>`. (Loopback `test_double` mode is strictly for local verification and reports `MODEL_ASSISTED_TEST_DOUBLE`, never `MODEL_ASSISTED`.)
- [ ] **PII Minimization & Prompt-Injection Guardrails Verified:** Confirm `HttpModelProvider` strips raw email addresses and phone numbers (`[REDACTED_EMAIL]`, `[REDACTED_PHONE]`), wraps untrusted conversation text in `<<<UNTRUSTED_CONVERSATION_CONTEXT>>>` delimiters, and rejects hallucinated/unauthorized citations with automatic fail-closed fallback to `DETERMINISTIC_RULES`.
- [ ] **Timeout & Cost Budget Caps Configured:**
  - `MODEL_PROVIDER_TIMEOUT_MS=8000` (bounded `[100, 60000]`; timeout falls back to `DETERMINISTIC_RULES`).
  - `MODEL_PROVIDER_MAX_OUTPUT_TOKENS=512` (bounded `[32, 4096]`).
  - `MODEL_PROVIDER_MAX_COST_MICRO_USD=50000` (\$0.05/request hard cap; requests exceeding pre-call or actual budget fail closed with `BUDGET_EXCEEDED` and fall back to `DETERMINISTIC_RULES`).
  - Set vendor-side monthly hard billing cap and usage alerts before enabling in pilot.
- [ ] **Human Review & Correction Workflow Active:** Train pilot Sales reps that AI drafts require manual review before manual sending, and verify human edits are captured via `POST /v1/copilot/corrections` (`copilot_draft_human_corrected` in `audit_record`, Lead-scoped RBAC `I-09`, zero commercial state mutation `I-03`).

---

## 3. Sign-Off Record

| Role | Name | Scope Approved | Date | Signature / Ticket Ref |
|---|---|---|---|---|
| Product / Business Owner | `________________` | `DIST-POL-01..03`, `ATT-POL-01..03/05`, Pilot Activation | `____-__-__` | `________________` |
| Security / Engineering Lead | `________________` | AI Model Provider DPA, Allowlist, Cost Caps, `I-03`/`I-09` Guards | `____-__-__` | `________________` |
