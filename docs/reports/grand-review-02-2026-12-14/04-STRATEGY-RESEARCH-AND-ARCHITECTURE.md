# 04 — Strategic Brainstorm, Research Absorption & Architecture Reassessment

- **Scope:** Independent challenge of product thesis, workflow ergonomics, domain boundaries, competitive absorption, ADRs, and delivery strategy — without violating frozen `I-01..I-12` invariants or unilaterally resolving `OD-*` decisions.

---

## 1. Strategic Positioning Challenge (3 Concrete Alternatives)

| Option | Thesis & Core Tradeoff | Fit with Current Codebase (`b151f0b2`) | Recommendation |
|---|---|---|---|
| **Option A (RECOMMENDED): Native Commercial OS First, Decoupled External Enrichment** | Deliver an independently valuable Native CRM + Commercial Core (Lead → Customer 360 → Work → Pipeline → Catalog/Quote/Order → Collections) on its own release train (**Trains A/B**), while **ECDOE / External Connectors (Train C)** enrich Ads & Inbox asynchronously without blocking business pilot adoption. | **Highest fit.** Native CRM is already `M4` (fixable to clean `G2/G9` in 1–2 batches); Ads/Inbox live connectors are `0/17` and blocked on external provider apps + `OD-04`. | **ADOPT.** Preserves Playbook v1.0 vision while breaking the "0/17 connectors stalls the entire company" deadlock. |
| **Option B: Integration-Led Revenue Attribution Platform First** | Hold Native CRM pilot until all 4 priority providers (Pancake, Meta, TikTok, Google) reach `G4/G5` live, positioning North Start primarily as an Ads-to-CRM attribution layer. | **Poor fit & high risk.** External app reviews (Meta/TikTok/Google) and sidecar hosting create unpredictable multi-week waits while `M4` Native CRM sits unused. | **REJECT.** Contradicts Owner's Native CRM First directive. |
| **Option C: Vertical-Only Education/Telesales CRM Fork** | Narrow product strictly to Sashi-style Education/Telesales (`L0–L8`, courses, tuition collections) and defer General Sales & multi-industry flexibility. | **Unnecessary retreat.** Structured Flexibility Starter Kits already support both General Sales and Education/Telesales cleanly without forking. | **REJECT.** Keep Education/Telesales as flagship Starter Kit #1 on top of horizontal Native CRM core. |

---

## 2. Delivery Strategy Challenge: Fixing the "Green CI / Broken Product" Anti-Pattern

Two structural shifts are required in how North Start ships code:

1. **Decoupled Dual-Track Release Trains (Replacing Monolithic R4.x Checkpoints):**
   - **Train A (Integrity, Security & Ops Foundation):** Zero-crash migrations, full `RESTORE_TABLES` + CI `test:backup`, PG causal `I-05`, capacity/runtime parity.
   - **Train B (Native CRM + Commercial Core — RCX/CCX):** Search, RBAC-before-pagination, Attention in `pilot`, Catalog/Price History fixes → `G2/G9` Native Pilot → post-`OD-01/07` W1–W2 slices.
   - **Train C (EPX/ECDOE Per-Provider Vertical Slices):** Close one provider completely (`G3 → OD-04 → G4 → G5`) starting with **Pancake Chat REST** (highest operational readiness) and **Meta Ads MCP** (PG admission proven), rather than half-building 4 providers in parallel.
2. **Mandatory "Real Boundary" Definition of Done (No More Unwired Migrations or Mocked Allowlists):**
   - Every new migration MUST be paired with: (a) a PG16 integration spec registered in `ci-integration.mjs`, (b) entry in `RESTORE_TABLES` validated by `npm run test:backup` inside `.github/workflows/ci.yml`, and (c) at least one wired DI consumer or explicit removal.
   - Provider reporting unit tests MUST execute against the real `OFFICIAL_MCP_PROFILES` allowlist and real payload parser — never mock both `discover` and `call` with synthetic tool names.

---

## 3. Research & Donor Absorption Ledger (Recovered, Not Redone)

| Research / Donor Source | Exact Provenance | What Was Successfully Absorbed | Residual Unabsorbed High-Value Patterns |
|---|---|---|---|
| **Sashi / ChatbotX Native Backlog** | `docs/research/chatbotx-sashi-native-backlog-2026-11-27/`, `chatbotx-sashi*` | Education/Telesales Starter Kit, 4 reporting perspectives (Conversion/Status/Occurrence/Remaining), Order Care cockpit patterns, contextual mandatory fields | High-velocity Vietnamese phone/accent-insensitive instant search (`GR02-B-02`); post-sale Customer Care queue distinct from pre-sale Lead ownership; structured call/disposition quick-log |
| **Base CRM / MISA Benchmark** | `docs/reports/decision-demand-2026-11-13/research/crm-domain-integration-report.md` | Native CRM First doctrine, Catalog CRUD, multi-stage pipeline, role-based Manager cockpit | Line-item Quote→Order, partial payment schedules/allocations (CCX W1–W2, gated on `OD-01/07`), multi-currency formatting consistency (`GR02-F-03/05`) |
| **Pancake Revenue Documentation** | `docs/research/pancake-revenue-platform-documentation/` | Pancake Chat REST/MCP separation from POS & CRM (`I-10/I-11`), read-only headers, POS order observation != verified revenue | Correct Pancake API pagination (`current_count` is offset, not limit — `GR02-E-03`) |
| **MarCom-OS Donor** | `D:\AI-for-Enterprise\MarCom-OS` @ `a5418ac723d906641adc519f1b7251be5e497d8d` (`05-marcom-os-absorption-register.md`) | Meta MCP reporting admission semantics, TikTok DCR/PKCE contract metadata, Google Ads MCP micros/alias reference, currency-grouped Ads UI | TikTok official `report_integrated_get` + `page`/`page_info` pagination (`GR02-E-01`); managed Google Ads MCP sidecar lifecycle (`GR02-E-07`); CAS credential rotation & durable OAuth grant consumption (`GR02-D-01`). **Zero donor secrets/live data imported.** |

---

## 4. Canonical ADR & Boundary Health Audit

| Canonical ADR | Scope | Compliance at `b151f0b2` | Action Required |
|---|---|---|---|
| **ADR-008** (Revenue Continuity) | Order gross, payment evidence, attribution, `I-05` append-only | **VIOLATED in PG (`GR02-F-01`)** & weak governance (`GR02-F-04`) | Add monotonic `revision_seq` on `attribution_record`, Actor SoD, `idempotency_key`, `/dispute` endpoint. |
| **ADR-010** (Native CRM + Optional Connected Mode) | Independent Native CRM, HubSpot optional/deferred | **COMPLIANT** | Preserve HubSpot `DEFERRED`; enforce via Train A/B independence. |
| **ADR-011** (Structured Flexibility & Pipeline Semantics) | Separate Canonical State vs Business Stage vs Occurrence vs WorkItem | **COMPLIANT** (minor General/Edu seed leak `GR02-F-05`) | Guard `seed-education` by workspace profile; preserve `I-08` UNKNOWN honesty. |
| **ADR-012** (Distribution & Attention Authority) | Proposed != accepted responsibility; exact `600/900s` working-time SLA | **BLOCKED in `pilot` (`GR02-B-01`)** | Unblock `attention-feature-mode.ts` for `pilot` while preserving workspace allowlist gate. |
| **ADR-013** (External CRM Anti-Corruption / Integration Boundary) | Adapters do not own canonical commercial semantics (`I-10/I-11`) | **COMPLIANT** (weakened by Pancake fallback `GR02-E-02`) | Enforce strict identity/demo/synthetic gates on all readback paths. |

---

## 5. Target Information Architecture & Cross-Role Handoffs (Refined)

Keep the clean 4-role RBAC foundation (`admin`, `manager`, `sales`, `viewer`) while tightening **data-scope enforcement** and **cross-role handoffs**:
1. **Marketing / Growth → Sales:** Ads Workspace (`/ads`) shows truthful `LIVE_VERIFIED` vs `FIXTURE` freshness badge and links acquisition campaigns to Leads without inflating attribution before `G4`.
2. **Manager → Sales:** Manager Cockpit (`/`) uses DB-authoritative counts + active Attention SLA (`600/900s` in `pilot`) → Distribution Proposal → Explicit Sales Acceptance in Daily Work Center (`/work`).
3. **Sales → Finance/Manager (CCX W1–W2):** Lead/Customer → Catalog (multi-currency formatted, price history visible read-only to Sales) → Order → Payment Evidence → Separate-actor Corroboration (SoD) / Dispute.
4. **Sales → Customer Care:** Preserve Customer 360 conversation & order continuity across repeat/renewal episodes without overwriting prior commercial history (`I-01/I-05/I-06`).
