# GRAND-REVIEW-01 — Executive Review, Maturity, Journeys, Blueprint & Roadmap (00, 04, 13, 15, 17, 19)

**Review Reference Baseline (Immutable):** `a857e422fff33b5e224d7e8e7f37c02644dcdc54` (CI `#48028051186`)
**Current Remediation Candidate:** `33aa78a` on `candidate/integrated-ads-j02-j01` (PR #6)
**Program Status:** **GRAND-REVIEW-01 SUBSTANTIVELY COMPLETED (9/10 gates evidenced; Gate GR-E local runtime verification blocked by offline Docker Desktop)**
**Coverage Map:** Satisfies deliverables **00 (Executive Review)**, **04 (Maturity Assessment)**, **13 (Cross-Module Journey Register)**, **15 (Decision Register)**, **17 (Target Product & Architecture Blueprint)**, and **19 (Integrated Execution Roadmap)**.

---

## 1. Executive Assessment (§24 Answers)

- **Exact current candidate:** `candidate/integrated-ads-j02-j01` @ `33aa78a` (PR #6). `main` (`a6babf7`, dirty) and `ns-ep-1202` untouched.
- **Root cause of CI failure on `31165a1` (`#48041651254` & `#48041641227`):** `git diff --check` failed with exit code 2 solely due to two trailing spaces in `docs/reports/grand-review-2026-12-08/01-project-baseline-manifest.md:3` and `14-consolidated-findings-register.md:3` (zero secret patterns detected). Fixed at `6968a7f`; Hosted CI `#48045666493` (`pull_request`) and `#48045664484` (`push`) both **PASSED 4/4 jobs**. Duplicate runs occur because `.github/workflows/ci.yml` triggers on both `push` and `pull_request` for the PR branch.
- **Defects closed since baseline `a857e42`:**
  - `GR05-F06` (`330296a`): Live `workspaceClassification` bug fixed + C06 generation rotation.
  - `GR02-F01` (`3b103ee`): Revenue UI (`LeadOrdersPanel`, `RevenueIntelligencePage`) contracts aligned to backend.
  - `GR06-F01/F02/F03` (`b31a725`): Copilot, Workflow Automation, and Knowledge Approval (`expectedRevision`) contracts aligned.
  - `GR02-F02` (`29d9e9f`): Native CRM intake (`sourceChannel`, `utterance`, `customFieldValues`) & Customer link (`contactPoints`, `evidenceRef`) aligned.
  - `GR08-F01/F02` (`a8edbe5`): Production transport env parity & full migration head (`001..052`) readiness probe.
  - `GR02-F03 / GR10-F01` (`98e76d0`): `ADR-011` (`commercial-state-adr011.ts`) wired into live `PilotCommandContext` runtime path (253/253 tests pass).
  - `GR08-F07` (`108e2a9`): `IdentityGraphService` restricted to `admin`/`manager` for workspace reads, rejects `isDemo` mutations, and computes `hasDownstreamReference` server-side inside `PgIdentityGraphStore` at both create and unlink time.
  - `GR08-F03` & `§20` (`6bdbd54`): `RESTORE_TABLES` expanded to cover all migrations `030..052`; mandatory post-build `verify:build-artifacts` step wired into `.github/workflows/ci.yml`.
  - `GR03-F01` (`32f084f`): `POST /v1/crm/bulk/distribution-proposals` now delegates to `DistributionProposalCommandService.generateForLead` (fails closed `503 DISTRIBUTION_DISABLED` when off); `LeadList.tsx` sends `note` + `idempotencyKey`.
  - `GR07-F04/F05` (`7a9307d`): Repaired UTF-8 mojibake in `north-start.tsx`; enabled canonical `FollowUp` outcome & conditional operational/synthetic copy in `LeadDetail.tsx` and `SmartViewsBar.tsx`.
  - `GR02-F07` (`33aa78a`): Repeat-purchase episode works without a prior Deal; `sales` has Lead-scoped Customer 360 (`I-09`).
- **Remaining P0 / High gaps:**
  - `GR05-F01` (**P0**): 9/14 connectors (6 Ads, 2 HubSpot, 1 Pancake POS) execute count-only syncs without persisting normalized records to product destinations.
  - `GR03-F01` remainder (**P1**): Distribution Policy CRUD HTTP/UI (`/v1/distribution/policies`) still absent; `DISTRIBUTION_ENABLED` and `ATTENTION_ENABLED` default OFF.
  - `GR07-F01 / GR02-F06` (**P1**): Settings UI cannot add/edit custom fields or add/remove stages; `LeadCreate.tsx` hardcodes 5 Education fields.
  - `GR02-F04` (**P1**): `crm_identity_candidate` is not yet auto-populated on intake/CSV import.
  - `GR05-F02 / F03 / F04` (**P1**): 6 OAuth connectors are token-paste only; webhooks are fixture-gated; connector pulls lack persisted cursors.
  - `GR06-F04 / F07` (**P1/P2**): Copilot is deterministic Education regex/lexical only (no LLM boundary); Workflow Automation is manual HTTP only (no worker tick).
  - **Local runtime (`GR-OPS-001`):** Docker Desktop is stopped (`npipe` unavailable); ports `3000`, `8081`, `55460` not listening; disk C: 3.7 GB free (99%), D: 5.4 GB free (98%).

---

## 2. Module Maturity Assessment (L0–L5)

| Module / Capability | Current Maturity | Highest Evidence Class | Key Remaining Blocker to Next Level |
|---|---|---|---|
| **Native CRM Core & Wave 7 Flexibility** | **L2** | Unit + PG16 CI (`76/76`) + Contract (`57/57`) | Custom-field/stage CRUD UI (`GR07-F01`), `crm_identity_candidate` writer (`GR02-F04`), Wave 6/7 Playwright E2E |
| **ADR-011 Commercial State & Pilot Loop** | **L2/L3** | Wired E2E (`98e76d0`), Unit (`253/253`), PG16 + Browser CI | Local runtime verification on latest HEAD |
| **ADR-012 Identity Graph** | **L2** | Hardened (`108e2a9`), PG16 CI (`051`) | Auto-populating candidates from intake/CSV (`GR02-F04`); reconcile `crm_customer_lead_link` (`GR02-F08`) |
| **Distribution & Attention Operations** | **L1–L2** | Engine PG16-tested; Bulk wired (`32f084f`) | Feature flags default OFF; Policy CRUD UI; Owner policies `DIST-POL-01..04` & `ATT-POL-01..05` |
| **Revenue Continuity & Attribution** | **L2** | Contracts fixed (`3b103ee`), PG16 CI (`049`) | `won_deals` SQL alignment (`won_claimed`); Browser E2E for Journey I |
| **AI Sales Copilot & Knowledge Base** | **L1–L2** | Deterministic rules + lexical KB; UI fixed (`b31a725`) | `KNOWLEDGE_ENABLED` defaults OFF; no LLM provider boundary/eval (`GR06-F04`); no Copilot-to-action bridge |
| **Workflow Automation** | **L2** | 5 SQL rules + kill switch; UI fixed (`b31a725`) | No periodic `sync-worker` tick or outbox (`GR06-F07`) |
| **External Platform — Messaging (5/14)** | **L2** | Parity 14/14, durable broker (`040`), sync jobs (`042`/`044`) | Provider cursors (`GR05-F04`), live webhooks (`GR05-F03`), live OAuth (`GR05-F02`), live creds |
| **External Platform — Ads/CRM/POS (9/14)** | **L1** | Composed + unit-tested | **Count-only syncs without destination persistence (`GR05-F01`)** |
| **Security, IAM, Custody & Ops Infra** | **L2–L3 (local) / L1 (prod)** | Hardened (`a8edbe5`, `108e2a9`, `6bdbd54`) | Production **NO-GO**: immutable image, Keycloak `26.1.4` CVE upgrade, KMS, off-host WAL/DR, DNS/ACME |

---

## 3. Cross-Module Business Journey Register (Journeys A–L)

| Journey | Status (Candidate `33aa78a`) | Maturity | Remaining Blockers |
|---|---|---|---|
| **A — First-time onboarding** | Partial | **L1** | No guided onboarding wizard; `WorkspaceMembersPanel` requires raw OIDC `issuer`/`sub` (`GR07-F02`) |
| **B — Native CRM (no external platforms)** | Executable (backend + UI contracts fixed) | **L2** | Needs Playwright E2E on `33aa78a`; dynamic custom fields in `LeadCreate` (`GR07-F01`) |
| **C — Omnichannel conversation** | Executable synthetic (live classification fixed `330296a`) | **L2** | Cursors (`GR05-F04`), live webhooks (`GR05-F03`), live OAuth (`GR05-F02`), live creds |
| **D — Marketing-to-Sales & Distribution** | Bulk wired (`32f084f`), feature-gated | **L1–L2** | Policy CRUD HTTP/UI; `DISTRIBUTION_ENABLED=false` default; `DIST-POL-01..04` |
| **E — Customer retention (repeat purchase)** | Fixed (`33aa78a`: no-prior-deal + sales Customer 360) | **L2** | Needs Playwright E2E; `crm_identity_candidate` auto-population (`GR02-F04`) |
| **F — Attention recovery** | Feature-gated | **L2** | `ATTENTION_ENABLED=false` default (blocked in prod); `ATT-POL-01..05` |
| **G — Configurable business operations** | Backend L2, UI partial | **L1–L2** | Settings UI custom-field CRUD & stage add/remove (`GR07-F01`); config rollback endpoint (`GR10-F02`) |
| **H — AI-assisted Sales** | Deterministic UI fixed (`b31a725`) | **L1–L2** | `KNOWLEDGE_ENABLED` default OFF; deterministic-only (`GR06-F04`); Copilot-to-action bridge (`GR06-F08`) |
| **I — Revenue continuity** | Contracts fixed (`3b103ee`) | **L2** | `won_deals` SQL stage check (`GR03-F02`); Playwright E2E |
| **J — External CRM coexistence** | Mapper aligned (`df3d34f`) but dead code | **L1** | HubSpot persistence (`GR05-F01`) + wiring `crm-external-id-mapper.ts` |
| **K — Operational recovery** | CI/PG verified; restore tables expanded (`6bdbd54`) | **L2** | Local Docker/runtime offline; provider cursors (`GR05-F04`) |
| **L — Security lifecycle** | Hardened (`108e2a9`, `330296a`, `7a9307d`) | **L2–L3** | Local browser E2E on `33aa78a`; minor `logoutKeycloakSso` & CSV `fetch` hygiene (`GR07-F08`) |

---

## 4. Target Product Blueprint & Integrated Execution Roadmap (Deliverables 15, 17, 19)

### Unified Architecture Direction (Preserve, Complete, Consolidate)
1. **Preserve:** Hexagonal modular monolith (`0` architecture findings), invariants `I-01..I-12`, `ADR-005..013`, `PgCredentialBroker`, `PgBrowserSessionStore`, durable sync jobs/schedules, 52 ordered migrations, and deny-all outbound gate (`NCB-PROV-03`).
2. **Complete (Next Execution Program — Wave 8, Native CRM First):**
   - **W8-C (P0/P1 — Native CRM, Structured Flexibility & Onboarding):** Complete independent Native CRM journeys (Customer 360, Dynamic Fields & Stage CRUD shipped at `ac5af39`, guided onboarding checklist without external CRM requirement, Lead & Care Cockpit polish).
   - **W8-D (P1 — Identity & Commercial Operations):** Auto-populate `crm_identity_candidate` + expanded unlink downstream checks + `/v1/distribution/policies` CRUD (shipped at `4252760`), Distribution Policy Admin UI, and `DIST-POL`/`ATT-POL` pilot ratification.
   - **W8-B (P1 — Cross-Boundary HTTP Contracts & E2E Proof):** Real Fastify/NestJS HTTP contract tests consuming frontend payload builders + Playwright E2E specs for Journeys B, E, G, H, I.
   - **W8-A (P0 — Strategic Integration Destinations & Cursors):** Close `GR05-F01-ADS` (6 Ads connectors -> `PgAdsReportingStore`) and `GR05-F01-POS` (Pancake POS -> order context) + `GR05-F04` provider cursors. **External CRM (`GR05-F01-CRM`: HubSpot/Salesforce/Twenty) is DEFERRED to P2** (existing adapters, SDK & `ADR-013` normalizer preserved; never required for Native CRM acceptance).
   - **W8-F & W8-G (P1 — Intelligence & Revenue):** Copilot `generationMode` honesty & automation worker tick (shipped at `2a1317b`), dynamic `won_deals` SQL (shipped at `ab36d32`), plus governed `ModelProvider` RFC.
   - **W8-E (P2 — Multi-Auth & Protocol Accuracy):** Google Ads SA token exchange, Meta Lead Ads form scope, webhook manifest alignment, and OAuth2 redirect for strategic Ads/Messaging connectors (external CRM OAuth deferred).
3. **Owner Decisions Required (Escalations Only):**
   - **DEC-01:** Approve disk cleanup / Docker Desktop restart on host (`C:` 3.7 GB free) to unlock local runtime Gate `GR-E`.
   - **DEC-02:** Ratify `DIST-POL-01..04` and `ATT-POL-01..05` policy defaults before enabling `DISTRIBUTION_ENABLED` / `ATTENTION_ENABLED` in pilot.
   - **DEC-03:** Confirm whether to merge PR #6 (`candidate/integrated-ads-j02-j01 -> main`) after fresh CI passes on `33aa78a`, or hold until `GR05-F01` (9/14 connector persistence) lands.
   - **DEC-04:** Provision staging environment prerequisites (Keycloak >26.1.4 CVE upgrade, KMS, off-host WAL, DNS/ACME) before lifting Production `NO-GO`.

---

## 5. Status of All Ten GRAND-REVIEW-01 Gates (§23)

| Gate | Status | Evidence Obtained | Remaining Blocker / Next Action |
|---|---|---|---|
| **GR-A — Baseline Truth** | **PASS** | `01-project-baseline-manifest.md`, exact SHA `a857e42` vs `33aa78a`, PR #6, CI `#48045666493` (4/4 PASS) | Keep baseline immutable |
| **GR-B — Knowledge Recovery** | **PASS** | `02-06-knowledge-research-and-absorption-matrix.md` recovered Sashi/Base/MISA, ChatbotX Phase 1–2, R4.10/R4.16 donors | None |
| **GR-C — Product Coverage** | **PASS** | Full capability inventory & L0–L5 maturity matrix across all 12 areas | None |
| **GR-D — Technical Depth** | **PASS** | Source-level audit + §7 Reachability Matrix + §8 Contract Convergence + 10 P0/P1 fixes integrated | None |
| **GR-E — Product Reality** | **BLOCKED (External)** | Hosted CI Playwright E2E PASS; **local runtime offline** (Docker Desktop stopped, C: 99% full) | Owner restarts Docker Desktop after disk cleanup to run local browser review |
| **GR-F — Research Depth** | **PASS** | Reconciled absorption matrix separating absorbed vs unabsorbed vs permanently rejected (`NCB-REJ-01..04`) | None |
| **GR-G — Cross-Agent Reconciliation** | **PASS** | Findings reconciled across CRM, Integrations, AI/KB, UX, Architecture/Security, Research, and QA | None |
| **GR-H — Independent Challenge** | **PASS** | GR-10 independent QA reproduced ADR-011 dead-code, CI diff-check, static parity vs live readiness | Track V verification on `33aa78a` |
| **GR-I — Strategic Convergence** | **PASS** | One coherent Dual-Mode Native CRM + Structured Flexibility + Universal Integration Blueprint | Owner decisions `DEC-01..04` |
| **GR-J — Execution Readiness** | **PASS** | Prioritized Wave 8 roadmap (`W8-A..E`) + reconciled backlog mapped to stable finding IDs | Ready for execution |
