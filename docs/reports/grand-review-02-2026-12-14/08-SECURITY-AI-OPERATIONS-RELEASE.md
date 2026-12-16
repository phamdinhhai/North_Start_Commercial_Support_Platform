# 08 — Security, AI Governance, Data Integrity, Operations & Release Audit

- **Audit SHA:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Audit Surface:** All `64` NestJS controllers, `59` migrations (`102` tables), AI Copilot/Knowledge/Automation pipeline, `restore-rehearsal.mjs`, `.github/workflows/ci.yml`, and local host runtime/disk posture.

---

## 1. Security & Threat-Model Matrix

| Threat / Invariant Area | Observed State at `b151f0b2` | Severity & ID |
|---|---|---|
| **Prompt Injection / Untrusted Data Fence (`I-03`)** | `copilot-model-assist.ts:147–157` + `http-model-provider.ts:237–259` inject raw customer `source_receipt` utterances into `AUTHORIZED_EVIDENCE` **outside** `<<<UNTRUSTED_CONVERSATION_CONTEXT>>>`, allowing adversarial customer chat messages to masquerade as trusted system evidence once an LLM is enabled. | **P1 `GR02-G-01`** *(Fixed in Batch 1)* |
| **AI Spend & SSRF/DNS Rebinding (`OD-06`)** | `MODEL_PROVIDER_MODE=disabled` protects runtime today, **but** code lacks durable pre-call workspace budget reservation, cross-instance concurrency/circuit breaker, and DNS-rebinding IP verification inside `validateModelBaseUrl`. | **P1 `GR02-G-02`** |
| **Tenant / Scope Isolation (`I-09`)** | `NativeCrmService.listCustomers` paginates top 200 workspace rows *before* Sales RBAC filtering (silently hides older assigned customers & incurs N+1); `listDeals`/`listOrders` unbounded N+1. | **P1 `GR02-H-05`** |
| **Pancake Retained-History Isolation (`I-10/I-12`)** | `source-integration.service.ts:188–222` bypasses `!ctx.isDemo`, `identityMode`, and `PILOT_SYNTHETIC_ONLY` guards when `enabled === false`; `hasRetainedPancakeInbox` skips `connector_credential` join. | **P0 `GR02-E-02`** *(Fixed in Batch 1)* |
| **Legacy Shadow HTML / XSS Surface** | `/v1/operator` (`operator.controller.ts`) mounted unconditionally in `AppModule` with inline `<script>` and zero CSP headers. | **P2 `GR02-A-01`** |
| **HTTP Cache & Deployment Mode Guards** | 9 sensitive controllers omit `Cache-Control: no-store`; `MetaLeadAdsFixtureController` omits explicit `DEPLOYMENT_MODE` guard; `preMembership` sessions live in RAM (`in-memory`). | **P2 `GR02-H-07`** |
| **GDPR / Data Export Completeness (`I-09`)** | `PgLeadExportStore` (`pg-lead-export.store.ts:14–39`) omits all post-030 Lead-scoped PII/commercial tables (`crm_deal`, `crm_order`, `crm_payment_evidence`, `copilot_draft`, `crm_custom_field_value`, etc.) without declaring them in `exclusions`. | **P1 `GR02-H-06`** |

---

## 2. Database Integrity, Append-Only (`I-05`) & Backup/Restore Audit

### A. `RESTORE_TABLES` Blind Spot — **27 of 102 Tables Missing (`GR02-H-03` [P1])**
- `product/scripts/restore-rehearsal.mjs` omits **27 tables** from restore verification, including:
  - **Recent migrations (`057`–`060`):** `crm_product_price_revision`, `oauth_exchanged_grant`
  - **Core domain/audit tables (`001`–`029`):** `customer`, `commercial_event`, `handoff`, `outcome`, `external_identity`, `pilot_work_item`, `membership_audit`, `governed_action_proposal`, `governed_action_execution`, and related core tables.
- **Root Cause:** `product/scripts/restore-rehearsal.test.mjs:344` hardcoded `extractCreatedTables(30, 56)` (ignoring `001..029` and everything after `056`!), AND `.github/workflows/ci.yml` **never executes `npm run test:backup`**.
- **Phase E Batch 1 Action:** Expand `RESTORE_TABLES` to cover ALL tables (including `001..029`, `057/059`, `060/061`), update `restore-rehearsal.test.mjs` to enforce full migration range `extractCreatedTables(1, 61)`, and run `npm run test:backup` cleanly. (Adding `npm run test:backup` to `.github/workflows/ci.yml` as an explicit CI step in Batch 2.)

### B. Missing Database Constraints & Triggers (`GR02-H-04` [P1])
- **Missing `I-05` Append-Only Triggers:** Migration `045` (`crm_customer_lead_link`, `crm_deal_stage_history`) has no `BEFORE UPDATE OR DELETE` protection; Migrations `051`/`052` omit `BEFORE TRUNCATE` triggers.
- **Missing Foreign Keys:** `049` (`crm_order.deal_id`, `crm_order.customer_id`), `053` (`pos_order_observation`, `connector_sync_checkpoint`, `workspace_invitation`), and `060` (`oauth_exchanged_grant.workspace_id` — fixed in Batch 1 via `061`).

### C. Automation & Knowledge Integrity (`GR02-G-03` & `GR02-G-04` [P2])
- **Automation (`GR02-G-03`):** Scheduler runs full-table `audit_record` scans and commits WorkItem creation and governed-action record in split transactions (crash between the two leaves unlinked WorkItem).
- **Knowledge (`GR02-G-04`):** Postgres GIN index on `knowledge_document` is unused by query shape; `ingestDocument` defaults newly ingested documents to `status = 'approved'` instead of `'draft'`/`'pending_review'`; synthetic filter is applied *after* SQL `LIMIT`.

---

## 3. Operations, Capacity P0 & Release Readiness Assessment

### A. Capacity P0 Safe Reclaim Plan (`GR02-I-01` — Requires Owner Approval `OD-CAP-01`)
Drive `C:` has **`2.75 GiB` free**. Without reclaiming space safely, Docker Desktop WSL2 or Windows paging can crash `ns-op-pg-55460` / `ns-op-kc-keycloak-1`.

| Step | Target | Est. Reclaim | Safety / Protection Guard |
|---|---|---|---|
| **1 (Immediate, Low Risk)** | `C:\Users\admin\AppData\Local\npm-cache` + stale `C:\Users\admin\AppData\Local\Temp` | ~`3–4 GiB` | Fully regenerable; zero business data |
| **2 (Docker Safe Prune)** | Dangling/unused Docker images (`24.77 GB` reclaimable) + build cache (`3.56 GB`) + exited test containers (`1.18 GB`) — **NEVER `volume prune` without allowlist** | ~`20–28 GiB` logical | **STRICTLY PROTECT:** `ns-op-*`, `postmill-*`, `marcom-*`, `supabase_*_adport`. Must follow with WSL2 `Optimize-VHD` / `diskpart compact` while Docker stopped to physically shrink `ext4.vhdx` (`53.28 GiB`). |
| **3 (Drive `D:` Hygiene)** | Review & archive/remove clean obsolete worktrees among `145` entries in `North_Start_Commercial_Support_Platform\.claude\worktrees` (`10.86 GiB`) | ~`6–9 GiB` on `D:` | Inspect ignored paths/backups before pruning any worktree; never touch `ns-integrated-candidate` or dirty legacy `main`. |

### B. Operational Runtime Gaps
- **Runtime Lag:** Live `:3000` still runs R3.1 `b110d40` (`56` migrations), 18 commits behind `b151f0b2`. Do NOT upgrade until Batch 1 CI passes + `OD-CAP-01` restores `C:` headroom + verified backup of `north_start_op`.
- **Keycloak Healthcheck:** `ns-op-kc-keycloak-1` returns OIDC `200` but Docker healthcheck reports `unhealthy` (`5s` timeout) — tune healthcheck timeout/endpoint on next controlled maintenance window.
- **Collation:** `north_start_op` runs Alpine musl `en_US.utf8`; plan migration to Debian/ICU PG16 image (`icu` locale + `unaccent`/`pg_trgm`) before broad Vietnamese CRM adoption.

### C. Release Distinction: Native Commercial Pilot vs Production (`G10`)
- **Native Commercial Pilot (`G2/G9`):** Reachable after Batch 1 + Batch 2 fixes, `OD-CAP-01`, `OD-02` (superseding engineering merge), `OD-03` (1,249 duplicate repair), and `OD-10` (cohort selection) — **does NOT require waiting for 4 external providers or paid LLM**.
- **Production (`G10` / `OD-09`):** Remains strict **NO-GO** until supported/healthy Keycloak, HTTPS/TLS/DNS, KMS/key rotation, off-host WAL/DR, durable OAuth + preMembership sessions (`D1–D4`), security/pentest sign-off, and explicit Owner `OD-09` authorization.
