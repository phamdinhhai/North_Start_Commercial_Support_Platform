# GRAND-REVIEW-01 — Consolidated Findings Register (Reconciled — M1+M2/M3 Merged, Controlled-Pilot-01 Active)

**Immutable Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54` (CI `#48028051186`)
**Released `main` Baseline (PR #6 + PR #7 Merged):** `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` (PR #7 merged from `8e0823c4b9477ac0eaf3a6d352ffa34756210e38`; post-merge `main` CI `#48257731104` — 4/4 PASS)
**Active Successor Stream (Draft PR #8 — DO NOT MERGE):** `candidate/controlled-pilot-01` (`UT1*` Authentic Brand Logos, MarCom-OS Verified Ads/POS/Zalo Protocol Fixes, Migration `054` Zero-`.env` Workspace OAuth App Config & Universal Official MCP, Controlled Per-Workspace Distribution/Attention Activation, Sales Decision Header, Manager Cockpit SQL Projection, PG16 Process-Restart Sync, AI Quality Eval)
**Six-Tier Evidence Scale (§16):** `Implemented` | `Integrated` | `Regression-verified` | `Product-verified` | `Live-verified` | `Operationally verified`

> Historical discovery baseline `a857e42` is preserved verbatim. External Owner decisions (credentials, DPA/billing, production infra, Draft PR #8 review) are tracked separately from completed engineering work.

---

## 1. Critical P0 Findings

| ID | Capability | Original Defect (`a857e42`) | Fix Lineage | Verification Evidence | 6-Tier Status | Residual Scope (Type) |
|---|---|---|---|---|---|---|
| **GR02-F01** | Revenue continuity / Journey I | Revenue UI key mismatches & missing currency/evidenceRef. | `3b103ee`, `8e0823c`, `main` `be8000c` | Cross-boundary HTTP #8, 6-persona local walkthrough on `:3000`, `PosOrdersContextPanel` separation | `Product-verified` | Production cutover (External — M4) |
| **GR02-F02** | Native CRM lifecycle / Journey B | `LeadCreate`/Customer 360 mismatches & RBAC races. | `8e0823c`, `main` `be8000c`, PR #8 | Mandatory UI-only Playwright + Dual-Model Local Pilot (`General Sales` + `Education`) + `LeadSalesDecisionHeader` + `LeadReadableAuditTimeline` + 6/6 Persona UX | `Product-verified` | UX ergonomic measurement with live pilot reps |
| **GR02-F03 / GR10-F01** | ADR-011 CE-1 | `commercial-state-adr011.ts` dead code. | `98e76d0`, `main` `be8000c` | `253/253` Pilot/ADR-011 specs, merged in `main` | `Regression-verified` | None |
| **GR03-F01** | Distribution & Attention / Journey D | Bulk proposals audit-only; 594s mismatch; no per-workspace gate. | `8e0823c`, `a24d6b1`, PR #8 | Exact `600s` warning consistency, `DISTRIBUTION_ALLOWED_WORKSPACES`/`ATTENTION_ALLOWED_WORKSPACES` fail-closed guards, live `:3000` policy create `201` on `acceptance-general-9d39aa63` vs `404` on unapproved `acceptance-education-9d39aa63` | `Product-verified` *(controlled workspace)* | Business pilot adoption measurement across 5-day window |
| **GR05-F01-ADS** | External sync — Ads | Fetch/count only; missing pagination, GAQL `BETWEEN`, `metrics.campaign_name`, `fb_exchange_token`, Universal MCP. | `8e0823c`, `3870433`, `c7caf13`, PR #8 | Google Ads `v21` + finite `BETWEEN` GAQL + MCC discovery; TikTok `40100` rate-limit fix + `metrics.campaign_name` + ≤30d chunk; Meta `v22.0` + `fb_exchange_token`; PG16 process-restart sync (`pg-runtime-restart-sync.integration.spec.ts`); 5/5 Official MCP (`meta-ads-mcp`, `tiktok-ads-mcp` Auto-DCR, `google-ads-mcp`) | `Regression-verified` *(PG16 + loopback protocol-faithful)* | External: Owner enters live credentials / OAuth apps in UI (`Live-verified = 0/17`) |
| **GR05-F01-POS** | External sync — Pancake POS | Fetch/count only; wrong `/orders` incremental params & `+07:00` parsing. | `7cc8129`, `3870433`, `c7caf13`, PR #8 | Migration `053` `pos_order_observation` (`verified_revenue_mutated=FALSE`), `updateStatus=updated_at` + Unix `startDateTime`/`endDateTime` + `error_code: 105`, `pancake-pos-mcp` (`X-Api-Key`), `PosOrdersContextPanel` UI | `Regression-verified` *(loopback + UI contract)* | External: Authorized live POS credentials (`Live-verified = 0/17`) |
| **GR05-F01-CRM** | External sync — External CRM (HubSpot) | HubSpot normalizes via `ADR-013` with `recordsPersisted: 0`. | `16a1522`, `756f56b` | `connector-truthful-counts.spec.ts`, Native CRM First directive | **`DEFERRED` (P2)** | Optional future interoperability/migration milestone |
| **GR05-F06** | Live/synthetic classification | Misclassified live mode as `'synthetic'`. | `330296a`, `main` `be8000c` | `uif-c06-session-wizard.test.mjs`, local `:3000` `data=real` verified | `Product-verified` | None |
| **GR06-F01** | AI Copilot / Journey H | Payload mismatch; no governed model provider or quality rubric. | `8e0823c`, `a24d6b1`, PR #8 | Extended PII redaction, `vendorBillingCapEnforced: false`, 6 Copilot slices + 10/10 synthetic quality rubric (`ai-copilot-quality-eval.spec.ts`), `first-model-activation-proposal.md` | `Regression-verified` *(deterministic + test-double)* | External: Owner DPA, vendor billing limit & key approval (`MODEL_PROVIDER_MODE=disabled`) |
| **GR06-F02** | Workflow automation | Audited only; no authoritative WorkItem for Native CRM Leads. | `8e0823c`, PR #8 | `PilotWorkItemExecutor` authoritative `pilot_work_item` creation verified in PG16 (#80) AND live `:3000` (`replayWorkItemCount: 1`) | `Product-verified` *(single-worker)* | Multi-worker distributed leases out of scope for pilot |
| **GR06-F03** | Knowledge approval / Journey H | Approve omitted `expectedRevision`. | `511cd56`, `main` `be8000c` | Cross-boundary HTTP #11, `ai-copilot-quality-eval.spec.ts` | `Regression-verified` | None |
| **GR08-F01** | Production transport | Transport env mismatch vs compose. | `a8edbe5`, `main` `be8000c` | `production-http-hardening.spec.ts`, `production-infra.test.mjs` `8/8` | `Regression-verified` | External (M4): Production remains **NO-GO** |

---

## 2. High P1, Medium P2 & `UT1*` Findings

| ID | Area | Original Defect / Scope | Fix Lineage | Verification Evidence | 6-Tier Status | Residual Scope (Type) |
|---|---|---|---|---|---|---|
| **GR02-F04** | Identity graph | Candidate persistence diagnostics & unlink race safety. | `511cd56`, `main` `be8000c` | `identityCandidateStatus`, concurrent PG16 unlink test | `Regression-verified` | Optional background reconciliation job |
| **GR02-F05 / GR07-F02** | Employee invitation & membership | Token lost across Keycloak redirect; manual link copy friction. | `ecac7f8`, `main` `be8000c`, `a24d6b1` | Live `:3000` + Keycloak `:8081` acceptance 9/9 PASS + 1-click `Sao chép liên kết mời` | `Product-verified` | None on single-instance pilot |
| **GR02-F06 / GR07-F01** | Structured flexibility & Brand UI | Dynamic flexibility + platform icons used generic `<Plug />`. | `8e0823c`, `c0d0e08`, PR #8 | Dual-model browser pilot + `PlatformLogo.tsx` inline SVG brand logos mounted across all surfaces | `Product-verified` | Ongoing B2B Starter Kit browser rehearsal |
| **GR02-F07 / F08 / GR03-F02** | Retention, Identity Convergence, Effective Won SQL | Repeat episodes, ADR-012 convergence, repurposed Won stage keys. | `7cc8129`, `main` `be8000c` | Mandatory UI-only Repeat Episode (2x) + ADR-012 + `resolveEffectiveWonStageKeys` PASS | `Product-verified` / `Integrated` | Non-destructive projection retirement in major milestone |
| **GR05-F02 (`UT1*`)** | Zero-`.env` OAuth & Universal MCP | Required `.env` app secrets; `meta-ads-mcp`/`tiktok-ads-mcp`/`pancake-pos-mcp` incomplete; single-POST JSON-RPC. | `a24d6b1`, `c7caf13`, PR #8 | Migration `054` (`workspace_integration_app_config` + `oauth_mcp_pending_state`), PG16 suite #81, `IntegrationAppConfigDrawer`, Streamable HTTP client (`Triple-Gate`), `UniversalMcpController` & `UniversalMcpWizardPanel` (5/5 official MCPs + TikTok Auto-DCR, 205/205 integration tests) | `Regression-verified` *(PG16 + loopback E2E + UI live discovery)* | Post-exchange OAuth grant cache remains process-local (pre-exchange PKCE is PG-backed); External: live provider credentials (`0/17`) |
| **GR05-F03 / F04** | Webhooks & PG Restart Sync (`§10`) | Webhooks disabled; helper-level vs full PG child-process restart proof. | `c3056de`, PR #8 | `verify-connector-live-readiness.mjs` `17/17` PASS; PG16 child-process restart & resume suite #82 (`pg-runtime-restart-sync.integration.spec.ts`) | `Regression-verified` | External: Live recurring sync (`Live-verified = 0/17`) |
| **GR08-F02 / F03 / F07 / §20** | Readiness, Restore, Identity, Build Gate | Migrations `001..054`, 82 PG16 suites, local `north_start_op` migrated to `054`. | `a24d6b1`, PR #8 | `npm run runtime:verify` PASS at `c7caf13` (`:3000` + `:55460` + `:8081` + worker); backup preserved | `Product-verified` *(local single-host)* | External (M4): Production off-host WAL/DR remains **NO-GO** |

---

## 3. Honest Governance & Evidence Boundaries

- **Local Product Runtime (`GR-E`):** **ONLINE & VERIFIED** at `http://127.0.0.1:3000/v1/app/` (`north_start_op` on `:55460` at migration `054`; Keycloak `:8081`; `managed-sync-worker` healthy; `Provider exec mode: disabled`; `MODEL_PROVIDER_MODE: disabled`; Distribution & Attention enabled **ONLY** on ratified `acceptance-general-9d39aa63`).
- **Authorized Live Providers (`Live-verified`):** **`0/17`** (`first-live-provider-enablement-pancake.md` ready for Owner test-Page token entry via UI).
- **External LLM:** **`disabled`** (AI rubric 10/10 on fixtures/test-double only; zero external LLM calls/spend).
- **HubSpot / External CRM:** **`DEFERRED`** · **Production:** **`NO-GO`** · **Draft PR #8:** `OPEN` / `DRAFT`.
