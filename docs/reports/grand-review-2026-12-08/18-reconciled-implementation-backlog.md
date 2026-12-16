# GRAND-REVIEW-01 — Reconciled Implementation Backlog & M1–M4 Release Roadmap (18)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Released `main` Baseline (PR #6 + PR #7 Merged):** `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` (post-merge `main` CI `#48257731104` — 4/4 PASS)
**Active Stream (`CONTROLLED-PILOT-01` + `UT1*` — Draft PR #8):** `candidate/controlled-pilot-01`
**Status Values:** `COMPLETED_VERIFIED` | `IN_PROGRESS` | `READY_FOR_EXECUTION` | `BLOCKED_EXTERNAL` | `DEFERRED`

---

## 1. Released Baseline (`main` @ `be8000c` — PR #6 & PR #7 MERGED)

- [x] **M1-BASE (`a857e42..76e2da46`) + M2/M3 Pilot Baseline (`76e2da46..8e0823c` → `main` `be8000c`):** Migrations `001..053`, **80/80** PG16 integration suites, `RESTORE_TABLES` covering `001..053`, `60/60` frontend contracts, `11/11` cross-boundary HTTP suite, mandatory UI-only Native CRM Playwright, real Keycloak invite acceptance (9/9 PASS), 6-persona daily UX polish, Dual-Model local Native CRM pilot (`General Sales` + `Education / Telesales`), OAuth loopback E2E, checkpoint sync + POS readback, authoritative Automation `PilotWorkItem`, and post-merge `main` CI `#48257731104` 4/4 PASS. **Status:** `COMPLETED_VERIFIED`.

---

## 2. `CONTROLLED-PILOT-01` & `UT1*` Engineering Stream (Draft PR #8 — `candidate/controlled-pilot-01`)

- [x] **UT1-BRAND-LOGOS (`c0d0e08`):** Authentic self-contained inline SVG brand logos (`PlatformLogo.tsx`, 0 CDN) across `ProviderCatalog`, `ConnectWizard`, `OAuthConnectStep`, `UniversalMcpWizardPanel`, `IntegrationsPage`, `ConnectionJobsPanel`, `DurableAdsReporting`, and `AdsPage`. **Status:** `COMPLETED_VERIFIED`.
- [x] **UT1-ADS-PROTOCOL (`3870433`):** Adopted 5 verified read-only, SSRF-safe fixes from `MarCom-OS` (Google Ads `v21` + finite `BETWEEN` GAQL + MCC discovery; TikTok `40100` rate-limit + `metrics.campaign_name`/`currency` + ≤30d chunking + `advertiser/info/`; Meta `v22.0` + `fb_exchange_token` + `actions,action_values`; Pancake POS `updateStatus=updated_at` + Unix seconds + `+07:00` + `error_code: 105`; Zalo OA error codes). **Status:** `COMPLETED_VERIFIED`.
- [x] **UT1-ZERO-ENV-APP-CONFIG (`a24d6b1`):** Migration `054` (`workspace_integration_app_config` + `oauth_mcp_pending_state`) with AES-256-GCM custody, Admin API + `IntegrationAppConfigDrawer` UI with copyable Callback URLs (zero `.env` required). **Status:** `COMPLETED_VERIFIED`.
- [x] **UT1-UNIVERSAL-MCP (`c7caf13`):** Shared Streamable HTTP MCP client (`Triple-Gate` read-only + SSRF pinning) + `UniversalMcpController` + `UniversalMcpWizardPanel` UI covering all 5 official MCP connectors (**Meta Ads MCP**, **TikTok Ads MCP Auto-DCR**, **Pancake Chat MCP**, **Pancake POS MCP `X-Api-Key`**, **Google Ads Self-Hosted MCP Sidecar**; `17/17` connector parity, live `:3000` verified `5/5` profiles). **Status:** `COMPLETED_VERIFIED`.
- [x] **CP-1-WORKSPACE-ACTIVATION (`a24d6b1`, `9b20baf`):** Updated `owner-policy-ratification-package.md` (`600s` warning ratified), implemented `DISTRIBUTION_ALLOWED_WORKSPACES` / `ATTENTION_ALLOWED_WORKSPACES` fail-closed per-workspace gates, and verified live `:3000` activation ONLY on `acceptance-general-9d39aa63` vs `404` on unapproved `acceptance-education-9d39aa63`. **Status:** `COMPLETED_VERIFIED`.
- [x] **CP-2/3-WORKSPACE-COCKPIT (`a24d6b1`, `9b20baf`):** Added `LeadSalesDecisionHeader`, `LeadReadableAuditTimeline` (+ Admin/Manager technical toggle), 1-click Copy Invite Link, and SQL-aggregated `ManagerOperationalCockpit` (verified in CI + live `:3000`). **Status:** `COMPLETED_VERIFIED`.
- [x] **CP-4-PG-RESTART-SYNC (`c3056de`):** Registered `pg-runtime-restart-sync.integration.spec.ts` (#82) and `pg-workspace-integration-app-config.integration.spec.ts` (#81) in Hosted CI; proved child-process termination, restart cursor resume, and zero duplicate replay against PG16. **Status:** `COMPLETED_VERIFIED`.
- [x] **CP-5/6-AI-EVAL-AND-RUNBOOKS (`a24d6b1`):** 10/10 Copilot synthetic quality rubric (`ai-copilot-quality-eval.spec.ts`), [first-model-activation-proposal.md](first-model-activation-proposal.md), [first-live-provider-enablement-pancake.md](first-live-provider-enablement-pancake.md), and [pilot-success-measurement-baseline.md](pilot-success-measurement-baseline.md). **Status:** `COMPLETED_VERIFIED` *(awaiting live 5-day pilot user cohort)*.

---

## 3. External Owner Decisions & Deferred Capabilities (Separate from Engineering Work)

- [x] **OWNER-M1-MERGE & OWNER-PR7-MERGE:** Authorized and merged (`main` @ `76e2da46` → `be8000c`). **Status:** `COMPLETED_VERIFIED`.
- [x] **OWNER-POL-RATIFY (`§§3–4`):** Owner ratified `DIST-POL-01..04` & `ATT-POL-01..05` (`600s` warning) for controlled activation on `acceptance-general-9d39aa63`. **Status:** `COMPLETED_VERIFIED`.
- [ ] **OWNER-PR8-MERGE:** Review & authorize merge of Draft PR #8 (`candidate/controlled-pilot-01`) after 4/4 Hosted CI PASS. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-LIVE-CREDS (`§11`):** Admin enters authorized **Pancake Conversations** test-Page token through North Start UI (`first-live-provider-enablement-pancake.md`) to advance `Live-verified` from `0/17` → `1/17`. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-LLM-AUTH (`§13`):** Legal/Finance/Security sign-off (`first-model-activation-proposal.md`) + hard vendor spend cap before enabling external LLM. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **W8-A-02 (`GR05-F01-CRM`):** External CRM destination persistence & HubSpot OAuth. **Status:** `DEFERRED` (P2).
- [ ] **M4-PROD (`W8-H-01`):** Production cutover (`Keycloak > 26.1.4`, KMS, off-host WAL/DR, DNS/ACME, immutable image boot). **Status:** `BLOCKED_EXTERNAL` (**Production NO-GO**).
