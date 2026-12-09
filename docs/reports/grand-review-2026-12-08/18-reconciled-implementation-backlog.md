# GRAND-REVIEW-01 — Reconciled Implementation Backlog & M1–M4 Release Roadmap (18)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Released M1 Engineering Baseline (`main`):** `76e2da46a4b72e25da8b86e9f5074b5a02ba1a10` (PR #6 merged from `6c1e32431f498b8602712ae75c8fffbe085871cd`; post-merge `main` CI `#48236722890` — 4/4 PASS)
**Active Successor Branch (Draft PR #7 — OPEN / DRAFT):** `candidate/m2-m3-controlled-pilot`
**Status Values:** `COMPLETED_VERIFIED` | `IN_PROGRESS` | `READY_FOR_EXECUTION` | `BLOCKED_EXTERNAL` | `DEFERRED`

---

## 1. M1 Engineering Baseline (`main` @ `76e2da46` — MERGED)

- [x] **M1-BASE (`a857e42..6c1e324` → `main` `76e2da46`):** Migrations `001..053`, **79/79** PG16 integration suites, `RESTORE_TABLES` covering `001..053`, 59/59 frontend contracts + post-build `verify:build-artifacts`, **11/11** cross-boundary HTTP suite, mandatory **UI-only Native CRM Playwright** (0 API fallback, Manager + Sales + RBAC on PG16 + Chromium, 4 real defects fixed at `a16a4e2`/`31d8b69`/`576e72c`/`6c1e324`), local operational DB forward migration rehearsal (`050 -> 053`), `security:audit` clean (`0` waivers), post-merge `main` CI `#48236722890` 4/4 PASS. **Status:** `COMPLETED_VERIFIED`.

---

## 2. M2 & M3 Controlled Pilot Engineering Stream (Draft PR #7 — `candidate/m2-m3-controlled-pilot`, Hold Until Owner Authorization)

### M2 — Controlled Native CRM Pilot (Pilot A — Zero External Provider Dependency)
- [x] **M2-INV-01 (§9):** Real frontend `/v1/app/#/invite/accept` + pre-membership OIDC session preserving pending invitation across real Keycloak `:8081` redirect without manual token re-entry (`ecac7f8`), **Product-verified** on live `:3000` + Keycloak `:8081` (admin issue `201`, manager escalation blocked, wrong identity `403`, account switch + CSRF rotation `200`, cross-workspace `400`, replay `409`, revocation `409`, expiry `410`). **Status:** `COMPLETED_VERIFIED`.
- [x] **M2-UX-01 (§7):** Completed real 6-persona daily operations UX polish & live browser walkthrough (`Owner`, `Manager`, `Sales`, `Customer Care`, `Marketing`, `Administrator` on `:3000` + Keycloak `:8081`: 6/6 login+logout PASS, 0 pageErrors, resolved authorized assignee display names, dynamic General Sales vs Education Pipeline heading, cleaned internal jargon, fixed false empty-table `role="alert"` & phantom heading, Settings `<details>` progressive disclosure, Vietnamese WorkItem status labels). **Status:** `COMPLETED_VERIFIED` *(P1/P2 ergonomic backlog tracked in `m2-daily-operations-ux-review.md`)*.
- [x] **M2-DIST-01 (§10):** Unified Attention warning threshold to exact `600s` (`breachWarningElapsedSeconds`), preserved deployment vs per-workspace gating (`DISTRIBUTION_ENABLED=false`, `ATTENTION_ENABLED=false`), and verified complete controlled Distribution → Acceptance → Attention 600s warning → Escalation → Owner-only Human Closure lifecycle (`controlled-distribution-attention-pilot.spec.ts`, 94/94 unit/controlled tests PASS). **Status:** `COMPLETED_VERIFIED` *(engineering; live workspace activation gated on `OWNER-POL-RATIFY`)*.
- [x] **M2-AUTO-01 (§11):** Wired authoritative `PilotWorkItemExecutor` + populated canonical `leadId` across all `pg-workflow-evaluators.ts` evaluators; proved all 8 §11 steps for ordinary Native CRM Leads (never `audit_proposal_only`, visible in Sales queue, completable with evidence, reconciled back to Automation `resolved`, zero duplicates across restart/replay) via unit (`native-crm-overdue-workitem.spec.ts`) + PG16 suite #80 (`pg-native-crm-automation-workitem.integration.spec.ts`). **Status:** `COMPLETED_VERIFIED` *(single-worker topology explicitly disclosed)*.
- [x] **M2-CRM-02 (§8 / `GR-E`):** Executed live local dual-model Native CRM pilot on `http://127.0.0.1:3000/v1/app/` + Keycloak `:8081` + `north_start_op` across BOTH **General Sales** (`acceptance-general-9d39aa63`) and **Education / Telesales** (`acceptance-education-9d39aa63`) on the same codebase with zero external CRM dependency (`dual-model-crm-evidence.json` + screenshots). **Status:** `COMPLETED_VERIFIED`.

### M3 — Authorized Live External Data & Intelligence Pilot (Pilot B — Protocol-Faithful Loopback Verified; Live Providers `0/14`)
- [x] **M3-OAUTH-01 (§12):** Completed 8-endpoint OAuth-to-Product lifecycle + `OAuthConnectStep.tsx` + encrypted `CREDENTIAL_BROKER` custody + provider-specific descriptors (Meta v22+/Lead Ads, Google Ads non-read-only scope guard, TikTok `app_id`/`auth_code`, Zalo OA PKCE+`secret_key`) + synthetic loopback `baseUrl` fix, verified end-to-end against loopback HTTP provider emulator (`oauth-to-product-lifecycle.e2e.spec.ts`, including cancel/expiry/replay/actor/restart fail-closed). **Status:** `COMPLETED_VERIFIED` *(engineering — single-instance process-local pending grant store disclosed; live OAuth apps gated on `OWNER-LIVE-CREDS`)*.
- [x] **M3-SYNC-01 (§13):** Wired `readIncrementalWindow`, `withCheckpointLease`, malformed-row quarantine blocking watermark advance, and SSRF-safe multi-page pagination into real Meta/Google/TikTok/Pancake POS connector loops; verified end-to-end (`connector-checkpoint-and-pos-readback.e2e.spec.ts` + PG16 `pg-connector-checkpoint.integration.spec.ts`). **Status:** `COMPLETED_VERIFIED` *(loopback protocol-faithful; live soak gated on `OWNER-LIVE-CREDS`)*.
- [x] **M3-POS-01 (§13):** Mounted `PosOrdersContextPanel.tsx` in Customer 360 & Revenue Intelligence UI (`verified_revenue_mutated=FALSE`, zero Conversation/Lead/Attention pollution) and `DurableAdsReporting.tsx` latest revised metrics readback. **Status:** `COMPLETED_VERIFIED` *(engineering + UI contracts; live data gated on `OWNER-LIVE-CREDS`)*.
- [x] **M3-AI-01 (§14):** Expanded PII redaction (phone/email/VN CCCD/bank-card/address across excerpts & model drafts), enforced `vendorBillingCapEnforced: false` honest disclosure, and verified all 6 Sales Copilot slices across `DETERMINISTIC_RULES` & `MODEL_ASSISTED_TEST_DOUBLE` (`ai-sales-copilot-slices.spec.ts`, external LLM strictly `disabled`). **Status:** `COMPLETED_VERIFIED` *(engineering; live LLM gated on `OWNER-LLM-AUTH`)*.

---

## 3. External Owner Decisions & Deferred Capabilities (Separate from Engineering Work)

- [x] **OWNER-M1-MERGE:** Authorized and completed — PR #6 merged to `main` (`76e2da46`). **Status:** `COMPLETED_VERIFIED`.
- [ ] **OWNER-PR7-MERGE:** Owner review & authorization to merge Draft PR #7 (`candidate/m2-m3-controlled-pilot`) once Hosted CI 4/4 PASS and local runtime walkthrough are reviewed. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-POL-RATIFY (§10):** Owner ratification of `DIST-POL-01..04` & `ATT-POL-01..05` (`owner-policy-ratification-package.md`) to enable Distribution/Attention on specific pilot workspaces. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-LIVE-CREDS (§12–§13):** Provision authorized live provider credentials / OAuth app registrations (prioritizing Pancake Conversations or 1 strategic Ads/POS provider; `Live-verified = 0/14`). **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-LLM-AUTH (§14):** Data-processing approval, vendor billing cap configuration, and secret provisioning before switching `MODEL_PROVIDER_MODE` from `disabled` to `openai_compatible`. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **W8-A-02 (`GR05-F01-CRM`):** External CRM destination persistence & HubSpot OAuth. **Status:** `DEFERRED` (P2 — never blocks Native CRM).
- [ ] **M4-PROD (`W8-H-01`):** Production cutover (`Keycloak > 26.1.4`, KMS, off-host WAL/DR, DNS/ACME, immutable image boot, durable multi-instance OAuth grant store). **Status:** `BLOCKED_EXTERNAL` (**Production NO-GO**).
