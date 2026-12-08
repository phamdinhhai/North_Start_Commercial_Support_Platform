# GRAND-REVIEW-01 — Reconciled Implementation Backlog & Finite Release Proposal (18)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Last Verified Green Milestone:** `511cd569ef7493950c6a2aed8961c5d9e9bc3d62` (Hosted CI `#48116295987` & `#48116280560` — 4/4 PASS)
**Current Execution Stream:** Wave 8 Batch 3 (Migration `053`, 79 PG16 suites, Mandatory UI-only Native CRM Playwright, Durable PG Checkpoints, Verified IdP Invitations)
**Status Values:** `COMPLETED_VERIFIED` | `IN_PROGRESS` | `READY_FOR_EXECUTION` | `BLOCKED_EXTERNAL` | `DEFERRED`

---

## 1. Completed Wave 8 Batches 1–3 Summary

- [x] **Batch 1 & Phase 8-Recovery (`a857e42..756f56b`):** P0 UI/backend contract alignment, ADR-011 CE-1 runtime wiring, `RESTORE_TABLES`, post-build `verify:build-artifacts` CI gate, `ADR-010` *Native CRM First* addendum — `COMPLETED_VERIFIED`
- [x] **Batch 2 (`511cd56` — CI `#48116295987` 4/4 PASS):** Structured Flexibility archival & dynamic `LeadCreate`, 2-tier Distribution Policy UI, Guided Onboarding, 9-state `ConnectorSyncOutcome`, Ads & POS destination bridges, Google SA JWT + Meta Lead Ads protocol fixes, 11-scenario cross-boundary HTTP suite, PG16 concurrent unlink race test — `COMPLETED_VERIFIED`
- [x] **Batch 3 — Ads Acquisition & Metric Revision (`W8-B3-1`, §§4–5):** Real reporting queries on all 6 Ads connectors (Meta `/insights`, Google GAQL `segments.date`+`currency_code`, TikTok `/report/integrated/get/`), stable reporting identity decoupled from mutable display metadata (rename dedup), `store.revise()` invocation & authoritative latest readback — `COMPLETED_VERIFIED` *(unit + PG16; live provider creds pending)*
- [x] **Batch 3 — P0 Durable PG Checkpoints (`W8-B3-1`, §6, `GR05-F04`):** Migration `053` `connector_sync_checkpoint`, `PgConnectorCheckpointStore` composed in `connectors.module.ts` for `postgres` mode, fail-closed partial-failure guard, independent restart PG16 suite (`pg-connector-checkpoint.integration.spec.ts`) — `COMPLETED_VERIFIED`
- [x] **Batch 3 — Typed POS Order Context (`W8-B3-1`, §7, `GR05-F01-POS`):** Migration `053` `pos_order_observation` (`verified_revenue_mutated = FALSE`), `GET /v1/crm/pos-orders`, zero conversation/Lead/Attention pollution (`pg-pos-order-observation.integration.spec.ts`) — `COMPLETED_VERIFIED`
- [x] **Batch 3 — Mandatory UI-Only Native CRM Acceptance (`W8-B3-4`, §8):** `native-crm-ui-only.browser.spec.ts` (0 API fallback, Manager + Sales + cross-workspace/RBAC negatives) wired into Hosted CI `browser` job on dedicated PG16 DB — `COMPLETED_VERIFIED` *(Hosted CI)*
- [x] **Batch 3 — Multi-Model `mandatoryContext` & Effective Historical Won SQL (`W8-B3-2`, §§9, 12, 16):** Authoritative backend enforcement (`intake`, `stage_exit`, `outcome`, `expectedConfigVersion` 409), `multi-model-flexibility.spec.ts`, `resolveEffectiveWonStageKeys` (repurposed stage protection), `ADR-012-identity-convergence-gr02-f08.md` — `COMPLETED_VERIFIED`
- [x] **Batch 3 — P0 Verified IdP Employee Invitations (`W8-B3-2`, §10, `GR02-F05`):** Migration `053` `workspace_invitation`, `POST/GET /v1/workspace/invitations` + verified OIDC `/accept`, zero `sub = email` derivation in `WorkspaceMembersPanel.tsx`, PG16 `pg-workspace-invitation.integration.spec.ts` — `COMPLETED_VERIFIED`
- [x] **Batch 3 — Strategic OAuth2 PKCE Foundation (`W8-B3-4`, §13):** `OAuthAuthorizationFlowService` (`S256` PKCE, single-use state) for 5 Native-CRM-supporting OAuth connectors (HubSpot deferred) + `strategic-oauth-enablement-guide.md` — `COMPLETED_VERIFIED`
- [x] **Batch 3 — Model-Assisted Copilot Slice, Governed Automation Action & Starter Policies (`W8-B3-3`, §§11, 14, 15):** `HttpModelProvider` (SSRF/PII/injection/citation guards, loopback `MODEL_ASSISTED_TEST_DOUBLE` + `POST /v1/copilot/corrections`), idempotent `CREATE_INTERNAL_WORK_ITEM` + resolve/cancel + `single_worker_verified`, `pilot-starter-policies.ts` + `owner-policy-ratification-package.md` — `COMPLETED_VERIFIED`

---

## 2. Open External / Privileged Items

- [ ] **W8-0-02 (`GR-E`):** Local host stack (`127.0.0.1:55460`, `:8081`, `:3000`) recovery & local browser UX review. **Status:** `BLOCKED_EXTERNAL` (Docker Desktop service restart required on host).
- [ ] **W8-D-03 (`DIST-POL` / `ATT-POL`):** Owner ratification of `owner-policy-ratification-package.md` before flipping Distribution/Attention flags ON in pilot workspaces. **Status:** `IN_PROGRESS` (awaiting Owner decision).
- [ ] **W8-E-02 / Live Pilot:** Owner deployment registration of OAuth apps (`strategic-oauth-enablement-guide.md`) and authorized live provider credentials (`LIVE_VERIFIED`: `0/14`). **Status:** `BLOCKED_EXTERNAL`.
- [ ] **W8-F-LIVE:** Owner DPA, secret provisioning, and HTTPS allowlist approval to switch `MODEL_PROVIDER_MODE` from `disabled` to `openai_compatible`. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **W8-A-02 (`GR05-F01-CRM`):** Optional future external CRM destination persistence & HubSpot OAuth. **Status:** `DEFERRED` (P2 — never blocks Native CRM acceptance).
- [ ] **W8-H-01 (Production Cutover):** Keycloak > `26.1.4` CVE upgrade, KMS, off-host WAL/DR, DNS/ACME, immutable image boot. **Status:** `BLOCKED_EXTERNAL` (Production remains `NO-GO`).

---

## 3. Proposed Finite Release Boundary & Milestone Gates (§20)

To prevent PR #6 from expanding indefinitely, separate acceptance into **4 finite, independently authorized milestones**:

| Milestone | Scope Boundary | Exit Criteria | Current Status |
|---|---|---|---|
| **M1 — Engineering Baseline (PR #6 Release Cut)** | Frozen scope through Wave 8 Batch 3 (`001..053`, 79 PG16 suites, UI-only Native CRM Playwright, durable PG checkpoints, verified IdP invitations, typed POS orders, Ads reporting + revision, Copilot test-double slice, governed internal WorkItem action). Excludes HubSpot persistence, live provider credentials, external LLM keys, and Production infra. | Hosted CI 4/4 PASS on Batch 3 SHA + Owner lifts PR #6 `HOLD` (`DEC-03`). | **Ready for Owner Release Review (HOLD preserved)** |
| **M2 — Controlled Native CRM Pilot (Pilot A)** | Independent Native CRM operation (General Sales & Education Starter Kits) with real local/staging IdP, verified employee invitations, and Owner-ratified `DIST-POL`/`ATT-POL` flags. Zero external provider dependency. | Local/staging runtime online (`GR-E` closed) + Owner ratifies `owner-policy-ratification-package.md`. | **Pending `GR-E` runtime restart + Owner policy sign-off** |
| **M3 — Authorized Live External-Data Pilot (Pilot B)** | 1–2 prioritized live connectors (e.g., Pancake Conversations + 1 Ads account or Pancake POS) connected via real Owner-provisioned credentials/OAuth apps with live readback & restart verification. | `LIVE_VERIFIED >= 1/14` with sanitized live evidence + rollback/revocation verified. | **Pending Owner credentials / OAuth app registration** |
| **M4 — Production Release (`GO`)** | Multi-tenant production deployment. | Keycloak > `26.1.4`, KMS, off-host WAL/DR rehearsal, DNS/TLS/ACME, immutable image boot, Owner Production GO. | **NO-GO (`BLOCKED_EXTERNAL`)** |
