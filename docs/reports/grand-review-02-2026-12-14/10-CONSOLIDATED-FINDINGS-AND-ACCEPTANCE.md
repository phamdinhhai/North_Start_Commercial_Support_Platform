# 10 — Consolidated Findings Register, Gate Matrix & Acceptance Journeys

- **Frozen Audit Baseline:** `b151f0b2af18b2d22e35d41917aeedffc1f1e1c0`
- **Total Confirmed Findings:** **`29` (`4` P0 · `12` P1 · `11` P2 · `2` P3)** — zero speculative items; every entry verified directly in code, SQL, CI, or live runtime.

---

## 1. Canonical Reconciled Findings Register (`GR02-*`)

| ID | Sev | Area | Confirmed Defect (Exact File / Evidence) | Disposition / Batch |
|---|---|---|---|---|
| `GR02-D-01` / `GR02-H-01` | **P0** | EPX / DB | `PgExchangedOAuthGrantStore` (`570fe0f` / `060`) unwired (`0` callers, `0` tests), crashes PG `23502` on `create()` (omits `status NOT NULL`) & `cancel()` (`ciphertext=NULL` on `BYTEA NOT NULL`), key-rotation bug (`updateDiscovery` no `FOR UPDATE`, stale `key_id`), `finalize` leaves ciphertext, `public()` leaks `claimToken`, missing FK to `workspace`; D2/D3/D4 = 0%; `activatePendingGrant` has no lock. | **BATCH 1 (D1 schema/store/PG test)** + **BATCH 2 (D2–D4 DI wiring & MCP lock)** |
| `GR02-E-01` / `GR02-H-02` | **P0** | EPX / TikTok | `tiktok-ads-mcp-report.ts:6,38` (`4451c6c`) requires unallowlisted `'read_tiktok_campaign_report'` (official: `'report_integrated_get'`), requires `metadata.currency`/`timezoneName` never populated by discovery (`{}`), ignores `content[0].text`/`isError`, wrong pagination (`cursor` vs `page`/`page_info`), rejects `"YYYY-MM-DD 00:00:00"`; tests mocked over allowlist. | **BATCH 1 (Fix + Real Allowlist Test)** |
| `GR02-E-02` | **P0** | EPX / Pancake | `source-integration.service.ts:188–222` (`a1c4add`) retained-history fallback skips `!ctx.isDemo`, `identityMode ∈ {oidc-live, oidc-local-idp}`, and synthetic guards; `pg-source-integration.store.ts:229–239` omits `connector_credential` join. | **BATCH 1 (Fix + Regression Tests)** |
| `GR02-F-01` | **P0** | CCX / Revenue | `3dc0a50` fixed `I-05` equal-timestamp attribution ordering ONLY in `InMemoryRevenueContinuityStore`; 5 PG queries (`pg-revenue-continuity.store.ts:86,136,273,459` & `.intelligence.ts:219`) still sort `computed_at DESC, id DESC` (random UUID tiebreak). | **BATCH 2 (Migration `062` `revision_seq` + PG test)** |
| `GR02-I-01` | **P0** | Ops / Capacity | Drive `C:` at **`2.75 GiB` free** (Docker `53.28 GiB`); `.claude/worktrees` `10.86 GiB` (`145` entries) on `D:`; runtime `:3000` lags 18 commits / 3 migrations (`b110d40` / `056`); Keycloak healthcheck `unhealthy` (`5s` timeout). | **GATED (`OD-CAP-01` + `OD-02`)** |
| `GR02-B-01` | **P1** | RCX / SLA | `attention-feature-mode.ts:8` hard-blocks Attention SLA (`600/900s`) in `pilot`, `staging`, and `production` (`!['local', 'test'].includes(...)`). | **BATCH 2** |
| `GR02-B-02` | **P1** | RCX / Search | Vietnamese search broken: zero `unaccent`/`pg_trgm`/ICU on `north_start_op` (Alpine musl `en_US.utf8`); `pg-native-crm-customers.ts:167` ignores phone/email despite `CustomerDirectoryPage:185` placeholder. | **BATCH 2 (SQL + PG ICU plan)** |
| `GR02-E-03` | **P1** | EPX / Pancake | Targeted pilot bounds (`conversationId`, `maxMessages`) caller-supplied (not allowlist-bound), ignored by `PancakeTokenSyncHandler:55`, and `pancake-token-http.ts:286,388,407` sends `current_count=maxMessages` (offset misused as limit). | **BATCH 2** |
| `GR02-E-04` | **P1** | EPX / OAuth | `OAuthAuthorizationFlowService:268–289,377` never calls `bindReportingAccount()` on `activateGrant()` or `refreshConnectionToken()` → `meta-ads-oauth` & `tiktok-ads-oauth` fail PG sync with `CREDENTIAL_FENCE_CONFLICT`. | **BATCH 2** |
| `GR02-E-05` | **P1** | EPX / Meta Lead | `meta-lead-ads-oauth` stores `oauth2-bundle` (`accessToken`) while `MetaLeadAdsSyncHandler` matches only `'page-access-token'` (`pageAccessToken`). | **BATCH 2** |
| `GR02-E-06` | **P1** | EPX / Google | `google-ads-oauth-connector.service.ts:325–329` silently drops `developerToken` even when provided. | **BATCH 2** |
| `GR02-E-07` | **P1** | EPX / Google | `google-ads-service-account-connector.service.ts:168,290` requires `developerToken` omitted from UI manifest (`connector-registry-ads.ts:311–317`); `google-ads-mcp` has no sidecar container/supervisor artifact. | **BATCH 2 / Train C** |
| `GR02-F-02` | **P1** | CCX / Catalog | Price History (`057`/`059`, `c4978f8`) has `0` PG behavioral tests, no monotonic `revision_no`, absent from `RESTORE_TABLES`. | **BATCH 1 (Restore) + BATCH 2 (PG test + `revision_no`)** |
| `GR02-F-03` | **P1** | CCX / UI+API | 4 Price History bugs: `native-crm.service.ts:146` missing `assertUuid(productId)` (HTTP 500 `22P02`); `ProductCatalogPage:414` raw `priceMinor` (**100x USD error**); `L64–70` cross-workspace modal leak on `generation`; `L183–191` missing race fence & `encodeURIComponent`. | **BATCH 1 (Fix + Regression Tests)** |
| `GR02-F-04` | **P1** | CCX / Gov | Zero Actor SoD on payment corroboration (`revenue-continuity.service.ts:162–179`); zero `idempotency_key` on `crm_order`/`crm_payment_evidence` (`049`). | **BATCH 2 / `OD-07`** |
| `GR02-G-01` | **P1** | AI Security | `copilot-model-assist.ts:147–157` + `http-model-provider.ts:237–259` inject raw customer `source_receipt` utterances into `AUTHORIZED_EVIDENCE` outside `<<<UNTRUSTED_CONVERSATION_CONTEXT>>>`. | **BATCH 1 (Fix + Regression Test)** |
| `GR02-G-02` | **P1** | AI Budget/SSRF | No durable pre-call workspace budget reservation, no cross-instance concurrency/circuit breaker, no DNS-rebinding IP check in `validateModelBaseUrl`. | **BATCH 2 (Pre-`OD-06`)** |
| `GR02-H-03` | **P1** | Backup / CI | **27/102 tables missing from `RESTORE_TABLES`** (`restore-rehearsal.mjs`); `restore-rehearsal.test.mjs:344` hardcoded `extractCreatedTables(30, 56)`; `.github/workflows/ci.yml` never executes `npm run test:backup`. | **BATCH 1 (`RESTORE_TABLES` + test range `1..61`)** + **BATCH 2 (CI job)** |
| `GR02-H-04` | **P1** | DB Constraints | Missing `I-05` append-only triggers on `045` (`crm_customer_lead_link`, `crm_deal_stage_history`) & `BEFORE TRUNCATE` on `051`/`052`; missing FKs on `049`, `053`, `060`. | **BATCH 1 (`060` FK via `061`)** + **BATCH 2 (`045/049/051/052/053`)** |
| `GR02-H-05` | **P1** | RBAC / Perf | `NativeCrmService.listCustomers` paginates top-200 *before* Sales RBAC (silently hides older assigned customers) + N+1; `listDeals`/`listOrders` unbounded N+1. | **BATCH 2** |
| `GR02-H-06` | **P1** | Data Export | `PgLeadExportStore:14–39` omits all post-030 Lead-scoped PII/commercial tables without declaring them in `exclusions`. | **BATCH 2** |
| `GR02-A-01` | **P2** | Security / UI | Legacy `/v1/operator` HTML route mounted unconditionally with inline `<script>` and zero CSP headers. | **BATCH 2** |
| `GR02-C-01` | **P2** | RCX / UX | `ProductCatalogPage:302` `"Xóa bộ lọc"` forgets `setStatusFilter('all')`. | **BATCH 1 (Fixed)** |
| `GR02-D-02` | **P2** | EPX / Sync | Missing `withCheckpointLease`/`readIncrementalWindow` on `meta-system-user-token`, `google-ads-mcp`, `google-ads-service-account`; `IntegrationSyncService:250` omits `expectedConnectorId`; `google-ads-mcp:204` drops `loginCustomerId` on rotate. | **BATCH 2** |
| `GR02-D-03` | **P2** | EPX / Wizard | `ConnectWizard:279` never sends `syncWindowDays`; `IntegrationEligibilityService:470` ignores workspace `app.redirectBaseUrl`; `parseScopedReadPilotAllowlist:132` permits `zalo-personal-companion`. | **BATCH 2** |
| `GR02-F-05` | **P2** | CCX / Lifecycle | No `POST /v1/revenue/payments/:id/dispute`; `deriveOrderStatusFromCorroboratedPayments` overwrites `cancelled`; Overview hardcodes `verifiedRevenue: 'UNKNOWN'`; `EducationPipelinePage:343` exposes `seed-education` on General Sales; `LeadOrdersPanel`/`CreateDealDialog` hardcode `VND`; `seedEducationCatalog` skips opening price revision. | **BATCH 2** |
| `GR02-G-03` | **P2** | Automation | Full-table `audit_record` scan + split-transaction WorkItem/governed-action commit. | **BATCH 2** |
| `GR02-G-04` | **P2** | Knowledge | GIN index unused; `ingestDocument` defaults `approved`; post-limit synthetic filter. | **BATCH 2** |
| `GR02-G-05` | **P2** | AI UI | `/intelligence` omits Copilot correction submit and Automation governed action list. | **BATCH 2** |
| `GR02-H-07` | **P2** | Security / HTTP | `preMembership` sessions in RAM; 9 controllers omit `Cache-Control: no-store`; `MetaLeadAdsFixtureController` omits deployment mode guard. | **BATCH 2** |
| `GR02-H-08` | **P2** | Test Quality | 8/11 FE contract tests are regex-only; `ci-integration.mjs` cannot catch new PG stores with 0 integration tests. | **BATCH 2** |
| `GR02-A-02` | **P3** | Hygiene | Orphan FE components `PerformanceTable.tsx` & `EpxPrerequisiteChecklist.tsx`; API-only `pilot/lifecycle` & `pilot/feedback`; `ProductCatalogPage:332` hides price history from `sales`/`viewer`; migration `058` skipped. | **BACKLOG (Cleanup)** |

---

## 2. Review Gate Verdicts (`GR02-0 .. GR02-5`) & Product Gate Matrix (`G0..G10`)

- **`GR02-0` (Baseline & Corpus Reconciliation):** **PASS** — Exact SHA `b151f0b2`, all anchors, 59 migrations, live R3.1 runtime, dry-run fingerprint, and `C:` `2.75 GiB` capacity verified.
- **`GR02-1` (Retrospective & Playbook Traceability):** **PASS** — All 66 Playbook IDs, `ECD-01..20`, GRAND-REVIEW-01 crosswalk, and R4.x vs Playbook R4 naming reconciled.
- **`GR02-2` (Whole-Product Audit):** **PASS** — 29 concrete findings verified by code/SQL/runtime lines across all 10 workstreams.
- **`GR02-3` (Strategic Brainstorm & Architecture):** **PASS** — 3 positioning options, Train A–E delivery redesign, ADR & research absorption ledger completed.
- **`GR02-4` (Rebaseline, Backlog, Decisions):** **PASS** — Unified dispositions, Owner Decision Board (`OD-01..10`, `OD-CAP-01`), proposed Playbook v1.1 delta published.
- **`GR02-5` (Safe Phase E Remediation & CI):** **IN PROGRESS** — Executing Commit 2 on `candidate/gr02-remediation-batch1` for Hosted CI 4/4 verification.

*(Full `G0..G10` gate summary is in [00-EXECUTIVE-REVIEW.md](00-EXECUTIVE-REVIEW.md) §3.)*

---

## 3. Mandatory Acceptance Journey Register (`GR02-J01..J15`)

| Journey ID | Scenario | Status at `b151f0b2` | Blocking Finding / Gate |
|---|---|---|---|
| `GR02-J01` | General Sales Admin → Manager → Sales Lead/Work/Deal/Order UI-only | **PASS (CI Fixture)** | `GR02-B-01` (`pilot` SLA), `GR02-B-02` (search) |
| `GR02-J02` | Education/Telesales full lifecycle UI-only | **PASS (CI Fixture)** | `GR02-F-05` (`seed-education` leak) |
| `GR02-J03` | Sales >200 workspace customers RBAC + Vietnamese/phone/email search | **FAIL** | `GR02-H-05`, `GR02-B-02` |
| `GR02-J04` | Catalog CRUD + multi-currency USD Price History + workspace switch | **FAIL** | `GR02-F-02/03`, `GR02-C-01` *(Batch 1 fixes UI/API)* |
| `GR02-J05` | Equal-timestamp Payment + Refund Attribution on PostgreSQL (`I-05`) | **FAIL** | `GR02-F-01` |
| `GR02-J06` | Payment Corroboration SoD + Duplicate-Submit Idempotency + Dispute | **FAIL** | `GR02-F-04`, `GR02-F-05` |
| `GR02-J07` | Full Backup & Restore Rehearsal across all 102 tables | **FAIL** | `GR02-H-03` *(Batch 1 fixes `RESTORE_TABLES`)* |
| `GR02-J08` | Durable OAuth Grant create → discovery → finalize/cancel + key rotation | **FAIL (PG Crash)** | `GR02-D-01/H-01` *(Batch 1 fixes D1 PG store)* |
| `GR02-J09` | Pancake Chat REST connect → bounded sync → Inbox → revoke (emulator) | **PARTIAL** | `GR02-E-02` *(Batch 1)*, `GR02-E-03` |
| `GR02-J10` | Meta Ads MCP / OAuth connect → report → Ads UI readback (emulator) | **PARTIAL** | `GR02-E-04` (OAuth binding) |
| `GR02-J11` | TikTok Ads MCP allowlist report → Ads UI readback (emulator) | **FAIL** | `GR02-E-01/H-02` *(Batch 1 fixes adapter)* |
| `GR02-J12` | Google Ads MCP sidecar / REST OAuth → Ads UI readback (emulator) | **FAIL** | `GR02-E-06/07` |
| `GR02-J13` | Copilot adversarial prompt injection via `source_receipt` | **FAIL** | `GR02-G-01` *(Batch 1 fixes fence)* |
| `GR02-J14` | First Authorized Live Provider (`Pancake-first` S6–S9, `G4`) | **GATED (`0/17`)** | `OD-04` + `GR02-E-02/03` |
| `GR02-J15` | 5-Day Representative Native CRM Business Pilot (`G9`) | **GATED** | `OD-CAP-01`, `OD-02`, `OD-03`, `OD-10` |
