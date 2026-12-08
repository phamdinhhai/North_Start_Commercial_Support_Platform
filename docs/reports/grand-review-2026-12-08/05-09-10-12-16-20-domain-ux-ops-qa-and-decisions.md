# GRAND-REVIEW-01 — Domain, AI, UX, Security/Ops, Dependency Map, Track V QA & Owner Decision Packages (05, 09, 10, 12, 16, 20)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Remediation Candidate:** `36a28d8a09378ee8ea2dcdc39d16572c9cca1f82` (CI `#48053054440` 4/4 PASS)
**Coverage Map:** Completes remaining GRAND-REVIEW-01 deliverables **05 (Native CRM Audit & Target Model)**, **09 (AI, Knowledge & Automation Audit)**, **10 (UX & Interaction Audit)**, **12 (Security & Operational Readiness)**, **16 (Dependency & Impact Map)**, **20 (Independent QA & Challenge Report — Track V persisted)**, plus **Owner Decision Packages** (`W8-0` Disk Cleanup, `DIST-POL-01..04`, `ATT-POL-01..05`).

---

## 1. Native CRM Audit & Target Model (05)

- **Operating Modes (`ADR-010`):** Single canonical domain (`Customer != ContactPoint != ExternalIdentity != Organization != Lead != Deal`) serves both Native CRM Mode and optional CRM-Connected Mode (`ADR-013`).
- **Closed in Remediation (`a857e42..36a28d8`):** `ADR-011` wired into runtime `PilotCommandContext` (`98e76d0`), intake & customer-link payloads aligned (`29d9e9f`), `FollowUp` outcome enabled in UI (`7a9307d`), no-prior-deal repeat episodes & Lead-scoped `sales` Customer 360 implemented (`33aa78a`), bulk distribution delegated to `DistributionProposalCommandService` (`32f084f`).
- **Remaining Native CRM Target Gaps (`W8-C` / `W8-D`):**
  1. Auto-populate `crm_identity_candidate` on manual intake & CSV commit (`GR02-F04`).
  2. Reconcile legacy `001` `customer` table & `crm_customer_lead_link` vs `crm_identity_link_record` (`GR08-F04`, `GR02-F08`).
  3. Complete custom-field/stage CRUD UI and remove hardcoded Education fields from `LeadCreate.tsx` (`GR07-F01`).
  4. Reconcile default workspace profile fallback (`createDefaultEducationProfile` vs `general_sales_default` in `PRODUCT_DESIGN_DOCTRINE.md`).

---

## 2. AI, Knowledge & Automation Reality Audit (09)

| Capability | Actual Execution Mode | Verified State | Gaps (`W8-F`) |
|---|---|---|---|
| **Knowledge Base (`KB-01/02`)** | Deterministic Unicode/diacritic lexical chunker (`lexical-v1`) in PG (`035`, `047`) | Approve `expectedRevision` & effective dates fixed (`b31a725`) | `KNOWLEDGE_ENABLED` defaults `false`; loads all workspace chunks into Node memory (needs PG GIN/FTS pushdown) |
| **AI Sales Copilot (`/v1/copilot/*`)** | **100% deterministic regex + template** (zero LLM SDK) | UI response keys fixed (`b31a725`); strictly `I-03` draft-only | Hardcoded Vietnamese Education regexes; needs `generationMode: 'DETERMINISTIC_RULES'` + governed `ModelProvider` RFC (`GR06-F04`) |
| **Workflow Automation (`/v1/automation/*`)** | 5 SQL-bounded internal rules + workspace kill switch + append-only runs | UI payload/response fixed (`b31a725`) | Manual HTTP `POST /v1/automation/evaluate` only; needs periodic `sync-worker` tick & outbox (`GR06-F07`) |
| **Governed Actions** | `Propose -> Preview -> Authorize -> Execute -> Verify -> Audit` | `PRODUCTION_CAPABILITY_CATALOG = []` (deny-all per `ADR-007`) | Intentionally blocked for live outbound (`NCB-PROV-03`) |

---

## 3. Product UX & Interaction Audit (10)

- **Closed:** UTF-8 mojibake in `north-start.tsx` (`7a9307d`), `FollowUp` outcome & conditional operational/synthetic copy (`7a9307d`), Revenue & Native CRM & Copilot/Automation/KB form contracts (`3b103ee`, `29d9e9f`, `b31a725`), `LeadList` bulk distribution payload (`32f084f`).
- **Remaining UX Gaps (`W8-C`):**
  1. Guided first-time onboarding & non-technical team invitation (`GR02-F05`/`GR07-F02`).
  2. Custom field add/edit/archive and pipeline stage add/remove/reorder in `CrmConfigBusinessTier.tsx` (`GR07-F01`).
  3. ARIA `tablist` semantics in `CrmWorkspaceConfigPanel`, `LeadCreate`, `EducationPipelinePage`, unassociated `<Label>` inputs in `CrmConfigBusinessTier`, and unconditional `role="status"` in W4 tabs (`GR07-F03`).
  4. Deduplicate `/v1/crm/leads/:id/context` fetch between `LeadCareCockpitBar` and `LeadCrmContextPanel` (`GR07-F07`).

---

## 4. Security, Operational Readiness & Track V Independent QA Report (12 & 20)

### 4.1 Independent Verification Verdict (Track V QA on `a857e42..36a28d8`)
- **CI Verified (`#48053054440` & `#48053046378` on `36a28d8`):** 4/4 jobs PASS (`product`, `React frontend build and contract` with mandatory post-build `verify:build-artifacts`, `Focused J02 & Ads PG16`, `Browser operator workflow`).
- **QA-Identified Residual Risks & Limitations:**
  1. **Static-regex vs live E2E gap:** Frontend Wave 4/6/7 fixes are verified by `57/57` contract/payload-helper tests, not yet by Playwright browser E2E against live PostgreSQL (`W8-B`).
  2. **Residual `GR08-F07`:** `PgIdentityGraphStore.detectDownstreamReferences` currently checks `customer:<uuid>` and `lead:<uuid>` prefixes; must audit all 5 ADR-012 link types (`organization`, `contact_point`, `external_identity`) and concurrent unlink safety (`W8-D`).
  3. **ADR-011 transition persistence:** `PilotCommandContext` persists transitions into `audit_record`; `W8-G` will evaluate whether `audit_record` immutability/queryability is sufficient before adding any new table.
  4. **Local runtime offline (`GR-E` BLOCKED):** Docker Desktop daemon is stopped (`npipe` unavailable); ports `3000`/`8081`/`55460` not listening.
  5. **Production Deployment Posture:** Remains **NO-GO** (`W8-H`) until Keycloak >`26.1.4` CVE upgrade, immutable image rehearsal, external KMS, off-host WAL/DR, and real DNS/ACME TLS are provisioned.

### 4.2 Reachability Classification Standardization (§7 / Wave 8 §7)
Future registers replace ambiguous `REACHABLE_E2E` with exact tiers: `REACHABLE` | `REACHABLE_FEATURE_GATED` | `CONTRACT_VERIFIED` | `INTEGRATED_VERIFIED` | `PRODUCT_JOURNEY_VERIFIED` | `LIVE_VERIFIED` | `OPERATIONAL_VERIFIED`.

---

## 5. Dependency & Impact Map (16)

```text
[W8-0 Disk Cleanup + Docker Restore] ──► unlocks local runtime (W8-GATE-0, GR-E)
                                         (does NOT block W8-A..W8-G code/CI lanes)

[W8-A Connector Destinations & Cursors] ─► Ads -> PgAdsReportingStore ─► Revenue Intelligence (W8-G)
                                         ─► HubSpot -> ADR-013 mapper ─► External CRM Coexistence (Journey J)
                                         ─► Pancake POS -> Order context (separated from Verified Revenue)

[W8-B Cross-Boundary HTTP Contracts + Playwright E2E] ──► upgrades W8-C/W8-D/W8-F/W8-G to PRODUCT_JOURNEY_VERIFIED

[W8-C Structured Flexibility + Onboarding] ──► removes Education hardcoding across LeadCreate / Settings
[W8-D Identity Candidates + Policy CRUD]   ──► closes GR02-F04, GR03-F01 remainder, GR08-F07 residual
[W8-E Multi-Auth & Protocol Accuracy]      ──► fixes Google SA & Meta Lead Ads before live OAuth2 redirect
[W8-F Copilot Mode + Automation Worker]    ──► periodic sync-worker evaluation + ModelProvider RFC
[W8-G Revenue won_deals SQL + Audit Check] ──► fixes General Sales won_claimed reporting accuracy
```

---

## 6. Owner Decision Packages (Escalations Only)

### Package 1 — Safe Disk Cleanup & Local Runtime Restoration (`DEC-01`, `W8-0`)
- **Context:** Host disk pressure (`C:` ~3.7 GB free / 99%; `D:` ~4.4–5.4 GB free / 98%) prevents Docker Desktop from running (`:55460`, `:8081`, `:3000` offline). Note: freeing `D:` alone may not resolve Docker Desktop if its WSL2 `ext4.vhdx` / `docker_data.vhdx` resides on `C:`.
- **Protected (NEVER touch):** `D:\AI-for-Enterprise\North_Start_Commercial_Support_Platform` (`main` dirty), `D:\AI-for-Enterprise\ns-ep-1202`, `D:\AI-for-Enterprise\ns-integrated-candidate`.
- **Tier 1 (Low-risk, ~15.4 GB on `D:`):**
  1. `North_Start_Commercial_Support_Platform/.claude/worktrees` (103 historical agent worktrees — `10.21 GB`) — prune only clean/merged worktrees after verifying commit reachability.
  2. Legacy `ns-r3-*` / `ns-r4-*` worktrees (`~3.32 GB`) — remove via `git worktree remove` after confirming merged/superseded.
  3. Disposable local PG sandboxes (`ns-ep-pg16-1202` `1.12 GB` + `north-star-sandbox-pg-20261117` `0.25 GB` = `1.37 GB`).
  4. Ephemeral MCP/npm/CI temp caches (`0.47 GB`).
- **Tier 2 (Requires explicit Owner confirmation, +7.4 GB on `D:`):** `research-cache` (`5.98 GB`), `ns-ext-*` (`0.85 GB`).
- **Recommended Choice:** Approve Tier 1 cleanup on `D:` + verify/relocate Docker Desktop WSL VHDX off `C:` if needed, then restore isolated PG `:55460` + Keycloak `:8081` + API `:3000`.

### Package 2 — `DIST-POL-01..04` & `ATT-POL-01..05` Pilot Policy Ratification (`DEC-02`, `W8-D`)
- **Context:** `DISTRIBUTION_ENABLED` and `ATTENTION_ENABLED` default `false` pending policy defaults.
- **Proposed Pilot Defaults (preserving `DIST-POL-04` proposal-only & `I-03`):**
  - `DIST-POL-01` (Strategy): `round_robin` with `user_id_lexicographical` tie-breaker.
  - `DIST-POL-02` (Daily Capacity): `per_recipient` default cap `30` proposals/day (configurable per policy revision).
  - `DIST-POL-03` (Proposal TTL & Expiry): `24 hours` default TTL; expired proposals release capacity without mutating Lead ownership.
  - `DIST-POL-04` (Responsibility): **Frozen** — proposal NEVER mutates Lead owner; explicit `RecipientAcceptance` required.
  - `ATT-POL-01..05` (Attention SLA): Default IANA timezone `Asia/Ho_Chi_Minh`, working hours `08:30–18:00` Mon–Sat, first-response SLA `15 minutes` (warning at `10m`), monotonic human-reply watermark (bot/archive never closes SLA), `UNKNOWN` on invalid policy/DST.
- **Recommended Choice:** Approve these pilot defaults so `W8-D` can enable Distribution & Attention in controlled pilot environments.
