# Wave H — Production Runtime Qualification, Security Remediation & Skill Governance Report

> **Candidate Branch:** `candidate/unified-runtime-closure` · **Schema Head:** `103_wave_g_enterprise_governance_identity_ai_ops` (85 migration pairs)  
> **Release Verdict:** **`NO-GO`** · **All 17/17 Owner Gates:** Strictly **`HOLD`** (`decision_ref: null`, zero live provider calls, `$0` hosted LLM spend)  
> **Protected Environments:** Commercial Stable (`:3000`, `b426fba`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), Owner UAT (`:3500`), Owner Preview (`:3590`), and protected `main` — **100% UNTOUCHED**.

---

## 1. Isolated Real Production-Mode Docker + Keycloak Qualification (`11/11 PASS`)

Executed against the built immutable image `north-start-api:wave-h-qual` (`product/infra/production/Dockerfile`), real PostgreSQL 16 (clean DB migrated `001..103`), real Keycloak `26.1.4` (`Profile prod`, realm `north-start`), Caddy HTTPS TLS (`https://app.qual.localhost:3595` & `https://id.qual.localhost:8481`), read-only container rootfs (`cap_drop: ALL`, `user: 1000:1000`), `DEPLOYMENT_MODE=production`, `AUTH_MODE=oidc`, `PROVIDER_EXECUTION_MODE=live`, `MODEL_PROVIDER_MODE=disabled`, zero fixture IdP, zero synthetic auto-seeding (`docs/reports/production-transformation/WAVE-H-PROD-QUAL-EVIDENCE.json`):

1. **`01_negative_boot_guardrail` (`PASS`):** `docker run` with `DEPLOYMENT_MODE=production`, `AUTH_MODE=legacy`, `OIDC_FIXTURE_IDP=true` refused boot with `ProductionBootGuardrailError`.
2. **`02_production_readiness` (`PASS`):** `/health/readiness` returned `status=ok`, `store=postgres`, `durable=true`, `migrations=ok`, schema head `103_wave_g_enterprise_governance_identity_ai_ops`.
3. **`03_real_keycloak_oidc_pkce_pre_membership` (`PASS`):** Real Chrome OIDC PKCE S256 login as `owner@minhphat.example` persisted durable AES-256-GCM pre-membership session and landed on the self-service Enterprise Bootstrap UI.
4. **`04_self_service_enterprise_bootstrap_ui` (`PASS`):** Created `"Công ty Thương mại Minh Phát"` entirely through the browser UI (`POST /v1/auth/workspaces`), atomically creating `workspace`, `admin` membership, `workspace_onboarding_checklist`, and `employee_profile` with `deploymentMode=production`.
5. **`05_org_unit_created_via_ui` (`PASS`):** Created `PKD-MB / Phòng Kinh doanh Miền Bắc` through Settings (`#/settings?tab=members`).
6. **`06_employee_invitation_issued` (`PASS`):** Issued single-use workspace invitation for `sales@minhphat.example` (`Trần Thu Hà`, `sales`).
7. **`07_employee_invite_acceptance_and_rbac_enforcement` (`PASS`):** Accepted invitation in a separate browser context via real Keycloak login; verified `HTTP 403` on `/v1/enterprise/audit` AND percent-encoded bypass `/v1/workspace/%6demberships`.
8. **`08_permission_bundle_assigned_via_ui` (`PASS`):** Assigned `sales_rep` functional bundle to `Trần Thu Hà` via `EnterpriseGovernancePanel`.
9. **`09_internal_commercial_workflow_executed` (`PASS`):** Created real production-mode Lead `Lê Hoàng Nam` inside `cong-ty-thuong-mai-minh-phat`.
10. **`10_four_viewport_impeccable_screenshots_and_zero_sandbox` (`PASS`):** Captured 9 Impeccable v4.13.16 screenshots across `1920`, `1440`, `1280`, and `390px` mobile; `maxOverflow=0px`, `adsSyntheticHidden=true` (`Dữ liệu mẫu` hidden in production mode), `pageErrors=0`.
11. **`11_worker_restart_and_pg_backup_restore_rehearsal` (`PASS`):** Restarted `ns-waveh-qual-worker` (`status=running` in `/var/run/north-start/worker-state.json`) and executed full `pg_dump` -> clean DB `psql` restore rehearsal (`workspace_count=1`).

### Real Production Defects Caught & Fixed During Qualification
- `product/infra/production/init-keycloak-db.sh`: converted Windows CRLF (`\r\n`) to strict LF (`\n`) (prevented PG entrypoint exit `126` `/bin/sh^M: bad interpreter`).
- `product/infra/production/Dockerfile`: copied full `product/scripts` for `nest build` and switched runtime stage to `COPY --chown=1000:1000` (prevented multi-minute overlayfs copy-up hang on `node_modules`).
- `product/src/api/enterprise-governance.controller.ts`: added missing `@Inject(EnterpriseGovernanceService)` alongside `@Optional()` on union type `T | null` (AST-verified 0 remaining variants across `product/src/`).
- `product/src/application/governance/enterprise-org-and-onboarding.service.ts`: coalesced invited `display_name` & `work_email` from accepted `workspace_invitation` into `listEmployees` so newly invited staff immediately populate permission-bundle and offboarding dropdowns.
- `product/infra/production/docker-compose.production.yml`: added `uid=1000,gid=1000,mode=0750` on `tmpfs` mounts (`/var/run/north-start`, `/workspace/product/.runtime-local`) so non-root `sync-worker` can write `worker-state.json` on read-only rootfs.

---

## 2. Skill Governance, Static Security Review & Concrete Audit Remediations

### Installed Skill Inventory & Dispositions
- **Workspace `.agent/skills/`:** `impeccable` v4.13.16 (active, mandatory for all UI) + **6 new North Start project-specific skills** created (`north-start-enterprise-authz`, `north-start-production-qualification`, `north-start-ai-intelligence`, `north-start-commercial-workflows`, `north-start-connected-data`, `north-start-evidence-governance`).
- **Workspace `.agents/skills/` (21 installed, read-only):** 20 approved candidates verified statically (`hasSkillMd=True`, zero automatic execution); **all 5 quarantined skills (`requesting-code-review`, `differential-review`, `skill-creator`, `receiving-code-review`, `docker-compose-patterns`) are absent**; `insecure-defaults` removed as unavailable.
- **Static Security Review of `promptfoo-provider-setup` (11/11 files inspected, 0 executed):**
  - **Disposition: `APPROVE_FOR_OFFLINE_ONLY`**. Scanner medium-risk flags stem from `SKILL.md:105-110` (`npx promptfoo validate target` remote validation egress), `references/local-prerequisites.md` (`@latest` global install), and `agents/openai.yaml` (`allow_implicit_invocation: true`). Scripts contain zero network calls, zero `process.env` reads, zero `exec`/`spawn`/`eval`. Strictly restricted to offline reading/drafting under `O-AI HOLD`.

### Per-Work-Package Skill Application & Remediated Findings
| Work Package | Skills Applied | Concrete Findings Remediated | Verification Evidence |
|---|---|---|---|
| **P04 Enterprise AuthZ & P02 Identity** | `sharp-edges`, `post-patch-validation`, `variant-analysis`, `spec-to-code-compliance`, `semgrep-rule-creator` | **P0-1:** Fixed percent-encoded URL bypass in `EffectivePermissionGuard` (`req.routeOptions?.url` + fail-closed `decodeURIComponent` -> `400`). **P0-2:** Closed all uncovered/mismatched routes in `route-capability-policy.ts` (`convert-to-order`, `commands/outcome`, `workforce/runtime-policy`, `PUT /ai-center/models/*`, `approvals/:id/decision`, `integrations/app-configs/*`, etc.). **P0-3:** Blocked `createDelegation` capability escalation (`403 DELEGATION_EXCEEDS_AUTHORITY`). **P1-1:** Revoking a narrowed user's sole bundle locks capabilities to `[]` instead of escalating to unrestricted `baseRole`. **P1-2:** Added `pg_advisory_xact_lock` + `FOR UPDATE OF u` on enterprise bootstrap. **P1-5:** Fixed `beginInvitationLogin({ switchAccount: true })` to read durable PG store. Encoded 4 regression rules in `docs/config/semgrep/north-start-security.yml`. | `effective-permission-enforcement.integration.spec.ts` **5/5 PASS** (Vectors 1–16) + live Keycloak `403` on `/v1/workspace/%6demberships` |
| **P06 Commercial Integrity & P09 Workforce/DLQ** | `dimensional-analysis`, `postgresql-best-practices`, `post-patch-validation` | **P0:** Fixed quote line-level discount cap bypass on `issueQuoteFlow` & `convertQuoteToOrderFlow` (computes true pre-discount gross subtotal & total discount). **P1:** Fixed `PgPricingApprovalGuard` mixed-currency guard, `[0..100]` cap validation & fail-closed when `approvedCapPct === null`; synced `ZERO_DECIMAL_CURRENCIES` + negative `BigInt` formatting in `pg-exact-attribution.store.ts`; enforced `daily_budget_micro_usd` + fail-closed error handling in `PgWorkforceGovernanceStore` & `ai-sales-copilot.module.ts`; fixed `parseAdSpendToMinor` snake_case `cost_micros`; fixed `upsertAiWorkspaceRuntimePolicy` `COALESCE` preserve & `replayDeadLetter` workspace lookup-before-evaluate. | `p09-workforce-and-dlq.integration.spec.ts` **3/3 PASS** + `revenue-continuity.service.spec.ts` **5/5 PASS** |
| **P08 AI Intelligence & Supply Chain** | `promptfoo-evals`, `dimensional-analysis`, `supply-chain-risk-auditor`, `verification-before-completion` | Replaced `fmtVnd` 100x USD inflation with `formatCurrencyMinor` (`ZERO_DECIMAL_CURRENCIES` aware) & separated `claimed` vs `remaining`; removed corpus-tuned hardcoded strings in `copilot-commercial-resolver.ts`; added same-name disambiguation, mid-turn `I-09` revocation refusal, and `PgDurableRagIndexStore.upsertChunkEmbeddings` write-through cache. Supply-chain offline audit confirmed 0 non-registry URLs, 0 missing SRI hashes, 0 install-time scripts across `product` (525) & `frontend` (199) lockfile entries (online CVE/ACL check explicitly marked unassessable offline). | `eval09-blinded-qualification.integration.spec.ts` **2/2 PASS** (30/30 cases, `$0` spend) + `copilot-commercial-resolver.holdout.spec.ts` **5/5 PASS** |
| **P03–P05 & P10 Production UI** | `impeccable` v4.13.16 (`Operate`), `playwright-cli` | Self-service Enterprise Creation UI (`InviteAcceptPage.tsx`), multi-workspace switcher (`Layout.tsx`), permission bundle assignment + offboarding handover + Work Hub summary (`EnterpriseGovernancePanel.tsx`), Automation Dead-Letter UI (`AutomationDeadLetterCard.tsx`), production-mode hiding of synthetic Ads toggle (`AdsReportingControlBar.tsx`). | `frontend` `typecheck` + `build` + **153/153** contract tests PASS + 9 live 4-viewport screenshots (`0px` overflow, `0` page errors) |

---

## 3. Remaining Limitations & Independent Next Steps

1. **AI Reasoning Quality:** `EVAL09-WAVE-H-BLINDED-SME-PACKET.json` remains **`PENDING_BLINDED_HUMAN_SME_EVALUATION`** until independent human SMEs score Track A; Track B hosted LLM comparison remains **`O-AI HOLD`**.
2. **Live Connected Data (`P07`):** All live provider gates (`O-CRED`, `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-SYNC`, `O-ACTIONS`) remain strictly **`HOLD`**.
3. **Human UAT (`L6`) & Public HTTPS Cutover (`O-PROMOTE`):** 6-persona human UAT (`O-PILOT`) and public DNS/ACME staging cutover (`O-PROMOTE`) remain pending explicit Owner authorization.
4. **Offline-Unassessable Supply-Chain Advisories:** Run live `npm audit` / CVE check and upgrade deprecated `eslint@9.39.1` / `diacritic@0.0.2` during routine dependency maintenance.
