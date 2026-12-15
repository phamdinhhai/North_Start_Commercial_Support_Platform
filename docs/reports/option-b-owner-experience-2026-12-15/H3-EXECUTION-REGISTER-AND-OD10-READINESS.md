# H3 Execution Register & `OD-10` Real Cohort Readiness Package

**Date:** 2026-12-16 ICT
**Baseline Anchored:** Option B Promoted Runtime `c19f4bdd95d0daf13db84374a3425e15808587c7` (`67` migrations, head `068`) · Verified External V2 Anchor `1d83cfddef389e88dc73e1575a1fd8157f1576b6` (`68` migrations, head `069`, CI `49595592575` / `49595613014` 4/4 PASS) · Long-Run Waves 1–4 (`docs/reports/long-run-transformation-2026-12-16/`)
**Governance Posture:** Protected `main` (`be8000cb`) **HOLD** · Draft PR #9 **OPEN/DRAFT/HOLD** · Public Production **NO-GO** · `OD-10` Real Cohort **PREPARATION ONLY (NO REAL INVITATIONS SENT)**

---

## 1. H3 Prioritized Engineering Execution Register (Authorized Independent & Conditional Lanes)

| H3 Item | Priority | Origin | Scope & Acceptance Criteria | Current Gate / Authority |
|---|---|---|---|---|
| **`H3-LIVE-01`** | **P0** | Live Connect (`P0-A..E`) + **External Platform V2** | Execute first real read-only provider connection after promoting External Platform V2 (`1d83cfd`, `069_external_v2_account_first_connections`: Waves A–E Account-First multi-resource, MCP 2 MiB + Flat primary + Layered governance, durable auth before discovery, 422 error isolation, unified token refresh, Pancake multi-page derivation, Meta/TikTok data completeness). Deliverables: `docs/reports/external-v2-2026-12-15/`. | **`ENGINEERING_VERIFIED_IN_CANDIDATE` (CI 4/4 PASS `49595592575` / `49595613014`); awaits Owner promotion cutover + morning live auth/sync to move above `0/14` live-verified** |
| **`H3-OPS-01`** | **P1** | `UX-OBS-01` (Live Option B finding) | Automatic ADR-009 workspace digest key provisioning via optional `CONTENT_DIGEST_MASTER_KEY_BASE64` deterministic HKDF per-workspace fallback (`hkdf-v1`) while preserving explicit `CONTENT_DIGEST_KEYS_JSON` and fail-closed posture when neither is configured. | **`ENGINEERING_VERIFIED_IN_CANDIDATE` (Long-Run Wave 4; awaits promotion cutover)** |
| **`H3-SEC-01`** | **P1** | `UX-OBS-03` (§4.3 audit) | Enforce unified workspace `kill_switch_active` check AND AI Gateway Emergency Pause inside `DurableAgentRuntimeService` (`runSalesDailyBrief`, `runAgent`, `executeProposalAsWorkItem` returning `409 KILL_SWITCH_ACTIVE`) + AgentOps metrics endpoint. | **`ENGINEERING_VERIFIED_IN_CANDIDATE` (Long-Run Wave 1; awaits promotion cutover)** |
| **`H3-EPX-01`** | **P2** | `UX-OBS-04` (Owner Wireframe) | Final SaaS Integration Center visual polish: 4 strategic platforms prioritized on top (`Meta Ads`, `TikTok Ads`, `Google Ads`, `Pancake Chat`) with 1 primary CTA + collapsible secondary auth methods + "Explore all platforms" tab for deferred/secondary connectors + Multi-Resource Picker. | **`ENGINEERING_VERIFIED_IN_CANDIDATE` (External V2 Wave E; awaits promotion cutover)** |
| **`H3-RBAC-01`** | **P2** | `UX-OBS-02` (`PM-1`) | Clarify and implement non-PII aggregate reporting read access for `viewer` role (`/v1/crm/reports/funnel`, `/v1/revenue/intelligence` aggregates) while keeping PII/mutations strictly denied. | Requires `PM-1` confirmation |
| **`H3-AI-01`** | **P2** | `UX-OBS-05` (`EVAL-02` / `EVAL-03`) | Evidence Sufficiency 6-state pre-generation gate + safe fallback + provider-agnostic AI Model Gateway + 12 Reusable Commercial Skills + Universal Context-Aware Copilot Drawer + Automation NL Draft (`draftOnly`). `EVAL-02` abstention improved `7/12 -> 9/12` (`0/8` false positive, `0/72` leakage, `36/36` grounding, locked corpus untouched); `EVAL-03` 5/5 PASS; `EVAL-01` 140/140 PASS. | **`ENGINEERING_VERIFIED_IN_CANDIDATE` (Long-Run Waves 1–3; awaits promotion cutover)** |
| **`H3-REL-01`** | **P2** | `OD-02B` | Final finite merge qualification package for superseding PR #9 -> `main` once Option B UAT and P0 fixes stabilize. | `OD-02B` Protected Merge **HOLD** |
| **`H3-REPAIR-01`** | **P3** | `OD-03` | Execute rehearsed governed historical duplicate WorkItem repair (`acceptance-general-9d39aa63`) ONLY if/when Owner authorizes `OD-03`. | `OD-03` **HOLD** (historical rows preserved untouched) |

---

## 2. `OD-10` Controlled Real Cohort Readiness Checklist (Both Starter Kits Prepared)

Owner previously selected **BOTH** Starter Kits (`General Sales` and `Education/Telesales`) for controlled pilot preparation. Both profiles are now live-verified on Option B (`c19f4bd`).

**Strict Pre-Launch Guardrail:** Zero real user accounts, zero Keycloak invitations, zero real business data imports, and zero unapproved live policies have been created for `OD-10`.

To activate a real `OD-10` pilot cohort later, Owner supplies only these 6 particulars:

1. **Clean Workspace Name(s) & ID(s):** e.g., `pilot-live-general-sales` and/or `pilot-live-education` (kept strictly separate from `owner-demo-*` and `ws-pilot-owner`).
2. **Named Pilot Roster & Roles:** Exact list of real participants (`name`, `email`, assigned role `admin | manager | sales | viewer`, campus branch if Education).
3. **Authorized Data Scope & Retention Window:** Exact start date, end date, data classification, and export/deletion policy at pilot end.
4. **Distribution & Attention Live Activation Choice:** Confirm whether approved starter policies (`DIST-POL-01..04`, `ATT-POL-01..05` with exact `600s/900s` SLA) should be enabled on the cohort workspace(s).
5. **External Data Scope (Optional):** Whether cohort starts Native-CRM-only (recommended first week) or includes an approved Scoped Read-Only Pilot Wave (`P0-A` Pancake Chat).
6. **Success Measurement Dates & KPIs:** Baseline review date + target adoption checkpoints (Daily Work Center completion rate, Quote-to-Order corroboration latency, AI Center proposal approval ratio).
