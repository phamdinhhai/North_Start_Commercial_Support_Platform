# North Start — Consolidated Owner Qualification & Acceptance Dossier (`2026-12-19 ICT`)

> **Engineering Closure Status (`W10-06`):** **COMPLETE & INDEPENDENTLY VERIFIED** on exact executable candidate **`b722d43e3a03696fd9800fce983fdb64c4da47d3`** (`candidate/unified-runtime-closure`) — **92/95** mandatory tasks accepted L0–L4 (`ENGINEERING_COMPLETE` / `READY_FOR_OWNER`), **3/95** genuinely `BLOCKED_EXTERNAL` (`W00-04`/`O-CLEANUP`, `W09-02`/`O-FIN`, `W09-03`/`O-FUL`), **0** `FAILED_REWORK`, **0** `BLOCKED_DEPENDENCY`, `todo.py check` exit `0`, `todo.py exit` exit `0`, `test_todo.py` `8/8` PASS.
> **Operational & Governance Posture:** **Engineering closure is NOT operational acceptance.** All **17/17 Owner Decision Gates** remain strictly **`HOLD`** (`decision_ref: null`). `0/30` live provider streams executed. `OD-06` hosted LLM disabled (`\$0.00` spend). Zero W2 Finance or W3 Fulfillment code. Commercial Stable (`:3000`, `b426fba`, schema `070`), operational PostgreSQL (`:55460/north_start_op`), AI Lab (`:3100`), and protected branch `main` remain **100% untouched**. Production is **NO-GO**.

---

## 1. Exact Verified Release Candidate & Clean-Tree Evidence Anchors

| Verification Anchor | Exact Value & Artifact |
|---|---|
| **Pinned Executable Candidate SHA** | **`b722d43e3a03696fd9800fce983fdb64c4da47d3`** (`candidate/unified-runtime-closure`) |
| **Hosted CI (on `b722d43e`)** | [**`50455472634` — 4/4 `SUCCESS`**](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50455472634) (`docs/program/evidence/hosted-ci-50455472634-b722d43e.json`): `React frontend build and contract`, `Focused J02 and typed Ads PostgreSQL acceptance`, `Browser operator workflow`, `product` (**108/108** PG16 suites, >=80% coverage, `test:backup` `001..095`, `E2E HTTP smoke`) |
| **Clean-Tree Golden Journeys A/B/C** | **`workingTreeDirty: false`** (`docs/program/evidence/w09-golden-journeys-crm-retention-b722d43e.json`) — **10/10 PASS**, `0` page errors, **10 actual PNG screenshots** in `docs/program/evidence/screenshots-b722d43e/golden/` |
| **Clean-Tree 4-Viewport Browser (`W10-04`)** | **`workingTreeDirty: false`** (`docs/program/evidence/w10-04-composed-4viewport-browser-b722d43e.json`) — matching `frontendBuildIdentity.buildSha == backendBuildIdentity.buildSha == b722d43e3a03696fd9800fce983fdb64c4da47d3`, 4 viewports `0px` overflow, real PNG/WAV/PDF/MP4/410 media, `sales` OIDC RBAC (`agents=200`, `models=403`, `ag05=403`) |
| **Clean-Tree Upgrade & Restore (`W10-02`)** | **`workingTreeDirty: false`** (`docs/program/evidence/w10-02-upgrade-070-to-095-rehearsal-b722d43e.json`) — `070 -> 095` (`8` additive reversible deltas `[71,72,90,91,92,93,94,95]`), `RPO = 0`, `operationalDbTouched = false` |
| **Clean-Tree Workload Benchmark (`W10-03`)** | **`workingTreeDirty: false`** (`docs/program/evidence/w10-03-workload-benchmark-b722d43e.json`) — 120 customers / 150 leads / 120 Ads / 260-message thread, warm p95 `<= 1s` SLA, HTTP `200` Pancake webhook ack, 4 `EXPLAIN ANALYZE` plans |
| **W07-06 Locked 200-Case Holdout + Rubric** | `docs/program/evidence/w07-ai-corebrain-rag-memory-eval-b722d43e.json` + `docs/program/evidence/w07-06-human-review-rubric.md` — **200/200 PASS** (SHA-256 `b06cc7455389bb70b2fa846adfef8326a8119f57d279680649612857d4a2a123`, `55/55` red-team `0%` violations, 40-case blinded human-review protocol), strictly separate from 27 deterministic regressions and held `OD-06` hosted inference |
| **W01-08 & W03/W04 Residual Closure** | Immutable `missingCanonicalKeys` + non-synthetic recovery job + `PREEXISTING_RECORD_BEFORE_RECOVERY` rejection (`adaptive-gap-resolution.helper.ts`); zero silent date/timezone/grain/currency defaults in Meta/TikTok async & CSV reconciler (`adaptive-ads-async-scope.ts`, `native-export-reconciler.ts`) |
| **Independent Read-Only QA Audits** | `docs/program/evidence/independent-qa-w00-w04-b722d43e.md` · `independent-qa-w05-w07-b722d43e.md` · `independent-qa-w08-w10-b722d43e.md` (including final residual audit `95098d2a` **4/4 PASS** on `b722d43e`) |

---

## 2. Owner-Accessible Local Acceptance Environment (Live Synthetic UAT)

- **Live Product App URL:** **`http://127.0.0.1:3500/v1/app/`**
- **Sign-In / 5-Role OIDC Picker:** `http://127.0.0.1:3500/v1/operator` → **Sign in** → `http://127.0.0.1:3501/authorize`
- **Pinned Build:** Exact SHA **`b722d43e3a03696fd9800fce983fdb64c4da47d3`**, Schema `095_proposal_integrity_and_dispatch`, Isolated DB `127.0.0.1:55501/north_start_owner_uat`, Workspace `owner-uat-unified`
- **Authorized UAT Roles (all 5 verified live via OIDC + RBAC):**
  - `uat-admin` (**Admin** — full workspace; `/v1/ai-center/models` `200`)
  - `uat-manager` (**Manager** — Cockpit, Exceptions, Ads, AG-05, Revenue; `/v1/ai-center/models` `403`)
  - `uat-marketing` (**Marketing** — Ads Hierarchy, Creatives, AG-05, Revenue; `/v1/ai-center/models` `403`)
  - `uat-sales` (**Sales** — Daily Work Center, Leads, Customer 360, Inbox, Copilot; `/v1/ai-center/models` & `AG-05` `403`)
  - `uat-customer-service` (**Customer Service** — Inbox read-only leadless support threads, Customer 360 Retention, Knowledge Base; `/v1/ai-center/models` & `AG-05` `403`)
- **Complete Role-Based UAT Guide & Capability Matrix:** `docs/program/OWNER_UAT_GUIDE.md`
- **Captured Primary Surface Screenshots (22 real PNGs on `b722d43e`):**
  - **12 Live UAT Surfaces:** `docs/program/evidence/screenshots-b722d43e/uat/` (`01-uat-oidc-role-picker.png` through `12-uat-integration-center.png`, `0` page errors)
  - **10 Clean-Tree Golden Journeys:** `docs/program/evidence/screenshots-b722d43e/golden/` (`journey-a-ads-hierarchy-creatives-ag05.png` through `journey-c-model-management-center.png`, `workingTreeDirty: false`)

---

## 3. Qualification Dependencies & Recommended Execution Sequence (17/17 Gates Strictly `HOLD`)

```
Phase 0 (Now — No Gate Required):
  Owner completes synthetic Product UAT on http://127.0.0.1:3500/v1/app/ across all 5 roles.

Phase 1 (Parallel Safe First Qualifications — Non-MCP, Zero Production Impact):
  ├─► [O-CRED] Owner revokes/rotates exposed MCP tokens at issuer & closes CRED-2026-12-17-MCP-01
  ├─► [O-PAN]  OD-04 Packet 1 — Pancake metadata/history (non-MCP Page token, <=3 calibration probes, <=40 GET, isolated DB north_start_qual_od04)
  ├─► [O-META] OD-04 Packet 3 — Meta direct Graph API (non-MCP System User token, <=30 GET, matching Ads Manager CSV, isolated DB north_start_qual_od04)
  └─► [O-AI]   OD-06 Synthetic-Only Hosted Benchmark (gpt-4o-mini, vendor hard cap, isolated AI Lab, locked 200-case holdout + 40-case blinded human review)

Phase 2 (Dependent Live Qualifications — Only After Phase 1 Evidence Passes):
  ├─► [O-MEDIA] OD-04 Packet 2 — Pancake binary media (requires O-PAN qualifying references; <=10 assets / 25 MB / 24h TTL)
  ├─► [O-TIK]   OD-04 Packet 4 — TikTok Ads (requires O-CRED closure if MCP route, or fresh non-MCP direct OAuth token + matching CSV)
  └─► [O-EXTRA] Individually split per-stream packets (NEVER blanket-approved)

Phase 3 (Release, Repair & Pilot Activation — Separate Explicit Approvals):
  ├─► [O-REPAIR] OD-03 historical lead repair on refreshed snapshot (backup + dry-run + reversible apply)
  ├─► [O-MAIN]   Protected main merge of exact verified SHA (separate from operational promotion)
  ├─► [O-PROMOTE] Controlled local promotion (070 -> 095) with fresh pg_dump + restore rehearsal
  ├─► [O-SYNC]   Per-provider continuous read sync / webhook activation (after bounded qualification PASS)
  ├─► [O-ACTIONS] Per-action-class external write authority (separate from human proposal approval)
  └─► [O-PILOT]  Real internal one-enterprise pilot cohort (named workspace, staff, data scope, dates)

Phase 4 (Deferred / Separately Scoped — Remain HOLD):
  └─► [O-FIN] W2 Finance · [O-FUL] W3 Fulfillment · [O-CLEANUP] Sensitive worktree ns-gr03-pdx-qa · [O-PROD] Public Production (NO-GO)
```

---

## 4. Exact Owner Actions Required & Individual Copy-Paste Approval Templates

> **Governance Rule:** Each decision below is **strictly independent**. Approving one template NEVER grants authority for any other gate. Do **NOT** paste raw secrets/tokens in chat; supply credentials only via the authorized secure local credential entry flow.

### Template 1 — `O-CRED` (`CRED-2026-12-17-MCP-01` Security Incident Closure)
```text
APPROVE O-CRED (CRED-2026-12-17-MCP-01):
- Issuer revocation/rotation completed for: [list rotated MCP issuers/tokens]
- Sanitized access review confirmed: [date / ticket ref]
- Scope: Permits re-qualification of affected MCP routes ONLY under separate OD-04 packet approval.
```

### Template 2 — `O-PAN` (`OD-04` Packet 1 — Pancake Metadata/History, Recommended First)
```text
APPROVE O-PAN (OD-04-ADAPTIVE-PAN-META):
- Exact executable SHA: b722d43e3a03696fd9800fce983fdb64c4da47d3
- Isolated DB: north_start_qual_od04 (127.0.0.1:55501) — north_start_op untouched
- Resource: 1 Pancake Page [e.g. ttm_-000QI_XpG1_EacQm4Z69rgQ6dRt4Q2_-xkH] via non-MCP pancake-page-token-api
- Scope: Date window [YYYY-MM-DD..YYYY-MM-DD ICT], <=3 calibration probes, <=40 GET, <=25 conversations, <=300 messages, <=10 MB, concurrency 1, NO binary media, NO ongoing sync, NO webhook writes.
```

### Template 3 — `O-META` (`OD-04` Packet 3 — Meta Direct Graph API, Recommended First)
```text
APPROVE O-META (OD-04-ADAPTIVE-META):
- Exact executable SHA: b722d43e3a03696fd9800fce983fdb64c4da47d3
- Isolated DB: north_start_qual_od04 (127.0.0.1:55501)
- Resource: 1 Meta Ad Account [e.g. act_1495026762143307] via non-MCP meta-system-user-token
- Scope: Date window [YYYY-MM-DD..YYYY-MM-DD], explicit accountTimezone [Asia/Ho_Chi_Minh], reportGrain [campaign], <=30 GET, <=15 MB, <=100 campaigns, <=250 daily rows, concurrency 1, NO lead forms, NO POST/media/ongoing sync.
- Native comparator: Matching Meta Ads Manager CSV supplied securely for same account/dates/currency/timezone/grain.
```

### Template 4 — `O-AI` (`OD-06` Synthetic-Only Hosted Benchmark)
```text
APPROVE O-AI (OD-06-BOUNDED-BENCHMARK-PACKET):
- Exact executable SHA: b722d43e3a03696fd9800fce983fdb64c4da47d3
- Scope: Isolated synthetic-only benchmark process (0 customer PII egress), pinned https://api.openai.com/v1, model gpt-4o-mini, vendor hard billing cap [$X.XX USD], locked 200-case holdout SHA-256 b06cc7455389bb70b2fa846adfef8326a8119f57d279680649612857d4a2a123 + 40-case blinded human review.
- Runtime default MODEL_PROVIDER_MODE=disabled remains UNCHANGED.
```

### Template 5 — `O-PROMOTE` (`OD-02C` Controlled Local Operational Promotion `070 -> 095`)
```text
APPROVE O-PROMOTE (OD-02C):
- Exact executable SHA: b722d43e3a03696fd9800fce983fdb64c4da47d3 (Hosted CI 50455472634 4/4 SUCCESS)
- Target runtime: http://127.0.0.1:3000/v1/app/ (replacing Commercial Stable b426fba4e8f5, schema 070 -> 095, 8 additive reversible deltas)
- Required posture: [commercial_stable | full], MODEL_PROVIDER_MODE=disabled, live provider execution disabled, fresh pre-cutover pg_dump + restore rehearsal PASS required before quiescence.
```

### Template 6 — `O-MAIN` (`OD-02B` Protected `main` Merge)
```text
APPROVE O-MAIN (OD-02B):
- Merge exact verified SHA b722d43e3a03696fd9800fce983fdb64c4da47d3 (plus its doc-only closure commit) into protected main via PR, separate from operational promotion.
```

*(Separate packets for `O-MEDIA`, `O-TIK`, `O-EXTRA`, `O-REPAIR`, `O-SYNC`, `O-ACTIONS`, `O-PILOT`, `O-FIN`, `O-FUL`, `O-CLEANUP`, and `O-PROD` remain strictly `HOLD` in `docs/program/OWNER_DECISION_QUEUE.json` and require individual scoped approvals only when their prerequisites pass.)*

---

## 5. Release, Migration & Rollback Prerequisites

1. **Migrations (`070 -> 095`):** Exactly **8 additive, reversible migration pairs** (`071`, `072`, `090`, `091`, `092`, `093`, `094`, `095`) — verified forward upgrade, `pg_dump` backup, and full rollback/restore to `070` with **`RPO = 0`** and **`operationalDbTouched = false`** (`docs/program/evidence/w10-02-upgrade-070-to-095-rehearsal-b722d43e.json`).
2. **Pre-Cutover Mandatory Checklist (if `O-PROMOTE` is later approved):**
   - Quiesce writes on `:3000` & stop standalone sync worker.
   - Capture fresh `pg_dump` of `127.0.0.1:55460/north_start_op` and rehearse restore onto disposable `:55501`.
   - Build immutable release directory `D:/ns-runtime/releases/b722d43e3a03/` with matching `frontendBuildIdentity.buildSha == backendBuildIdentity.buildSha == b722d43e3a03696fd9800fce983fdb64c4da47d3`.
   - Preserve prior immutable release `D:/ns-runtime/releases/b426fba4e8f5/` intact for instant rollback (`< 2s` DB restore + symlink/process cutback).
3. **Hard Stop Conditions:** Any invariant failure, backup/restore mismatch, unexpected cross-tenant exposure, or missing prerequisite immediately halts promotion and rolls back to `b426fba4e8f5`.
