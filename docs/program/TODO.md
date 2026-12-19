# NORTH START — MASTER TODO & ACCEPTANCE CHECKLIST

**Generated view.** Edit `TASK_REGISTER.json` and `EVIDENCE_MANIFEST.json`, then run `python tools/todo.py render`. Do not maintain a competing status register.

Read [Master Execution Order](NORTH-START-MASTER-PRODUCT-COMPLETION-AND-AUTONOMOUS-EXECUTION-ORDER.md) and [START HERE](README.md) first. Baseline: `ac6a6c6b9c0be28616cb07898ce4606af671376d`; current tracked executable: `c3eaa539cec836d237d882b9476bda26e82f0bc9`. Unified executable SHA 7a6a755195df0b4694ed7abcb3c8bffdfffaf505 verified 4/4 Hosted CI (50355437526), 105 PG16 suites, clean-tree 4-viewport Chromium acceptance, strict offline E5/mMARCO RAG, and Independent-QA-Subagent-7a6a7551 PASS. All 17 Owner Gates remain HOLD.

## Program status

- Tasks: 95; data streams and avatar tracks: 32.
- Engineering: BLOCKED_DEPENDENCY: 8, BLOCKED_EXTERNAL: 3, ENGINEERING_COMPLETE: 15, FAILED_REWORK: 23, READY_FOR_OWNER: 46.
- Actual live/operational acceptance is separate. An empty checkbox is not a claim that implementation is absent.
- Mandatory: L0–L4, scoped criterion-level evidence, on-disk SHA-256 verification, and substantive independent review (blanket aggregate mapping rejected).
- Owner gate holds do not stop independent engineering. A blocked task is not DONE.
- Workstream W00-04 is nonblocking housekeeping; preserve sensitive holds.

## Ready / resume now

- **W05-06** [P0] Exact attribution runtime and revenue conservation — FAILED_REWORK
- **W06-02** [P0] Inbox conversation and history experience — FAILED_REWORK
- **W06-06** [P0] Integration Center operator workflow — FAILED_REWORK
- **W07-02** [P0] Model Management and credential custody — FAILED_REWORK
- **W09-07** [P1] Customer Success and remaining approved North Star outcomes — FAILED_REWORK

## W00 — Baseline & register (3/4 engineering accepted)

### [x] W00-01 — Rebaseline one integrated candidate
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** none
- **Master:** §2, §3.1
- **Build/integrate:** Inspect current branch, clean tree, migration graph, existing runtime/evidence; keep protected stable and AI Lab isolated.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Current SHA and executable diff recorded; exact CI and builds verified — `docs/program/evidence/hosted-ci-50436450931-c3eaa539.json` (EV-W00-c3eaa539)
  - [x] 2. Stable b426fba / schema 070 and operational DB untouched; disposable environments isolated — `docs/program/evidence/w10-02-upgrade-070-to-090-rehearsal-c3eaa539.json` (EV-W00-c3eaa539)
  - [x] 3. No competing permanent integration branch — `docs/program/evidence/w00-rebaseline-and-governance-c3eaa539.json` (EV-W00-c3eaa539)
- **Evidence:** EV-W00-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W00-02 — Import all original goals into task register
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §3.1, §16
- **Build/integrate:** Map G01–G16, Extended North Star, PDX, AI and W2/W3 commitments to task IDs; add missing mandatory work with criteria/dependencies.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every existing goal mapped or explicitly retained with disposition — `docs/program/GOAL_CROSSWALK.md` (EV-W00-c3eaa539)
  - [x] 2. Single authoritative register; no dropped scope or duplicated source of status — `docs/program/TASK_REGISTER.json` (EV-W00-c3eaa539)
  - [x] 3. Owner gates and frozen quality thresholds preserved — `docs/program/OWNER_DECISION_QUEUE.json` (EV-W00-c3eaa539)
- **Evidence:** EV-W00-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W00-03 — Initialize evidence and independent QA discipline
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §3.2–3.3, §16
- **Build/integrate:** Establish per-task evidence IDs, versioned acceptance cases, protected holdout and reviewer assignment.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact-SHA evidence schema and safe artifact paths usable — `docs/program/tools/todo.py` (EV-W00-c3eaa539)
  - [x] 2. No self-certified completions; independent reviewer assigned — `docs/program/tools/test_todo.py` (EV-W00-c3eaa539)
  - [x] 3. Existing test coverage/quality floors retained — `product/scripts/ci-integration.mjs` (EV-W00-c3eaa539)
- **Evidence:** EV-W00-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [ ] W00-04 — Recover and safely clean residual worktrees
- **State:** `BLOCKED_EXTERNAL` | **Priority:** P2 | **Depends:** W00-01
- **Master:** §13.3
- **Build/integrate:** Resolve remaining unique/sensitive/error entries; inspect nested repositories, dirty/untracked/deleted/binary content, restore archived samples; retain sensitive holds.
- **Owner gates (live/operational only):** O-CLEANUP
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Recoverability verified beyond checksum counts
  - [ ] 2. No unreviewed deletion, no secret exports or operational runtime changes
  - [ ] 3. Residuals logged with exact disposition
- **Evidence:** EV-W00-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Preserve ns-gr03-pdx-qa untouched; continue reopened engineering tasks.
- **Blocker:** {"decision_id": "O-CLEANUP", "independent_work_complete": true, "evidence_ref": "EV-W00-c3eaa539", "reason": "Sensitive dirty worktree ns-gr03-pdx-qa requires explicit Owner decision before deletion or export.", "reproduction": "node product/scripts/audit-dirty-worktrees-nul.mjs", "remaining_work": "Await explicit Owner disposition for ns-gr03-pdx-qa.", "unblock_condition": "Owner issues scoped O-CLEANUP approval.", "next_independent_action": "Preserve ns-gr03-pdx-qa untouched; continue reopened engineering tasks."}


## W01 — Shared acquisition (9/9 engineering accepted)

### [x] W01-01 — Pin authoritative native contracts and field catalog
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §5, §15
- **Build/integrate:** Read R01–R06; pin REST/Webhook YAML and Meta/TikTok SDK/API versions; map source fields and actual routes; distinguish unsupported vs unimplemented.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. 30 exact stream IDs + 2 avatar tracks mapped — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W01-c3eaa539)
  - [x] 2. Native contract tests assert required request/response fields, auth, error bodies and pagination — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 3. Sources/version/checksum and research gaps recorded — `docs/reports/adaptive-acquisition-2026-12-18/OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W01-02 — Unify provider connection and credential lifecycle
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §5.1
- **Build/integrate:** Reuse Credential Broker, OAuth, direct token, supported MCP; discover/select/reconnect/disconnect/revoke with server origin and resource binding.
- **Owner gates (live/operational only):** O-CRED, O-PAN, O-META, O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Wrong workspace/resource/token type/revocation rejected — `product/src/infra/acquisition/pg-adaptive-governance.store.ts` (EV-W01-c3eaa539)
  - [x] 2. No secrets in UI/logs/URLs outside prescribed transport — `product/src/application/integration/adaptive-grant-scope.ts` (EV-W01-c3eaa539)
  - [x] 3. Actual composed discovery and operator status readback — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-CRED, O-PAN, O-META, O-TIK).

### [x] W01-03 — Immutable grant and transport limits
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-02
- **Master:** §5.2
- **Build/integrate:** Enforce grant operation/category/field/date, cumulative request/byte/record/rate/concurrency budgets at enqueue/lease/call/persistence; retries/redirects metered.
- **Owner gates (live/operational only):** O-PAN, O-META, O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Restart and multi-job budgets exact — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 2. Mid-stream oversized response aborts; mid-run revocation prevents unauthorized calls/commits — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W01-c3eaa539)
  - [x] 3. Boundary overfetch discarded before persistence/logging; no arbitrary origin or widened scope — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN, O-META, O-TIK).

### [x] W01-04 — Durable scheduling, leasing and checkpoint recovery
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.2
- **Build/integrate:** Use existing jobs/worker/scheduler, heartbeats, fencing, retry/backoff, dead letter, kill switch, incremental overlap and continuation.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Crash/restart each checkpoint boundary without loss/duplicate — `product/src/infra/acquisition/pg-adaptive-acquisition.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 2. Two workers cannot double apply; rate/backoff/revoke obeyed — `product/src/infra/acquisition/pg-adaptive-acquisition.store.ts` (EV-W01-c3eaa539)
  - [x] 3. Actual scheduler/worker/HTTP paths and health readback proven — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-SYNC).

### [x] W01-05 — Canonical receipts and revision reconciliation
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.3
- **Build/integrate:** Separate receipt, object identity, source/effective/observed time, revision, authority, canonical record, field provenance; handle tombstones and late updates.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Cross-route replay idempotent; conflict quarantined; late stale cannot overwrite — `product/src/infra/acquisition/pg-cross-route-reconciler.store.ts` (EV-W01-c3eaa539)
  - [x] 2. Partial absence not deletion; unknown not zero; rollback atomic — `product/src/application/integration/native-export-reconciler.ts` (EV-W01-c3eaa539)
  - [x] 3. No synthetic live rows; actual canonical consumer readback — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W01-06 — Field-level privacy and safe evidence
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.3, §6.1
- **Build/integrate:** Replace depth-limit passthrough, raw copies and regex-only masking with recursive allowed fields and fail-closed unknown/deep objects; separate source IDs, PII, URLs and evidence.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Nested aliases/numeric PII/depth >8/signed URLs negative tests — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 2. Authorized identifiers preserved; prohibited data absent from receipts, logs, AI, exports — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W01-c3eaa539)
  - [x] 3. Retention/deletion and RBAC verified — `product/src/infra/media/media-rbac-and-transport.integration.spec.ts` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W01-07 — Route comparison and dynamic coverage
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-01, W01-04, W01-05
- **Master:** §5.4
- **Build/integrate:** Maintain per-stream route choices; compare REST/SDK/MCP/webhook/export/import/downstream/ELT; record denominator, distinct IDs, freshness, conflicts, terminal reason and cost.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No fabricated coverage percentage for unknown denominator — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 2. Budget-bounded and repeated cursor paths visibly partial — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 3. Route matrix and Integration Center derive from durable runtime, not static flags — `frontend/src/modules/integrations/AdaptiveRouteCoverageCard.tsx` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W01-08 — Executable automatic gap repair
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-04, W01-05, W01-07
- **Master:** §5.4
- **Build/integrate:** Detect missing partition, propose/authorize, schedule actual native adapter, ingest and reconcile; resolve only after verified source readback.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Injected missing records recovered end-to-end — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 2. Restart and revoked grant tested; no fake partitionRepaired marker — `product/src/api/adaptive-acquisition.controller.ts` (EV-W01-c3eaa539)
  - [x] 3. Actual coverage, audit and operator repair reason visible — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-SYNC).

### [x] W01-09 — Canonical import/export reconciliation alternatives
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-05, W01-07
- **Master:** §5.4
- **Build/integrate:** Build authorized import parsers and source diff tooling; prove idempotency with native routes, schema validation, exact scope and fallback selection.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Same native identity through CSV and REST does not duplicate — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W01-c3eaa539)
  - [x] 2. Source vs DB diff lists missing/extra/revision/invalid IDs — `product/src/application/integration/native-export-reconciler.ts` (EV-W01-c3eaa539)
  - [x] 3. Controlled import and export workflow; no browser capture bypass — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W01-c3eaa539)
- **Evidence:** EV-W01-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.


## W02 — Pancake (21/21 engineering accepted)

### [x] W02-01 — Page discovery and resource lifecycle
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.page_directory`
- **Build/integrate:** Native Account/Page discovery, names/channel/timezone/status, scope selection and Page token binding.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact eligible Page IDs; scoped switching; revoked resource denied — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W02A-c3eaa539)
  - [x] 2. No automatic token regeneration — `product/src/infra/acquisition/pg-adaptive-governance.store.ts` (EV-W02A-c3eaa539)
  - [x] 3. Actual Connection Center labels and health — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-02 — Durable Customer Directory to CRM
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05, W01-06, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.customer_profiles`
- **Build/integrate:** Use required since/until/page_number/page_size/total; wire production projectCanonicalCustomer; retain PSID, page/global IDs and allowed profile context; fix changed-field revision and distinct count across restart.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >100 customers and multi-page restart, changed/duplicate/empty pages truthful — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 2. Actual factory -> canonical customer list/Customer 360; 0 fabricated Leads — `product/src/infra/crm/pg-pancake-canonical-customer-projector.ts` (EV-W02A-c3eaa539)
  - [x] 3. No now-as-source-time; out-of-scope PII excluded — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-03 — Native conversation directory
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05, W05-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.conversations`
- **Build/integrate:** v2 last_conversation_id; Page/channel, participants, INBOX/COMMENT, tags, assignment, latest activity, read state and authorized date filter.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >60 rows, same IDs on two Pages, repeated cursor and concurrent updates — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 2. Zero-message support accessible; no preview-as-message — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. Actual Inbox order, filter, paging and role access — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-04 — Native history, lifecycle and continuity
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-03, W02-17, W01-06, W05-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.messages`
- **Build/integrate:** Calibrated current_count path, 30 native batch, overlap/dedup, edits/tombstone, role/time/reply-to, context links, grant window and record cap.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. 0/1/30/31/60/61/250+ histories, restart and arrivals during backfill — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 2. Exact distinct IDs, chronology, source timestamps and known sender; no fabricated messages — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. Uncalibrated native mode stays partial; history API and scroll readback — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-05 — Authorized media retrieval and playback
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-04, W01-03, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.media_attachments`
- **Build/integrate:** Reference-only under metadata grants; pinned-IP fetch, redirect/MIME/byte caps, refresh, scoped cache/TTL/revoke, signed URL protection and Range streaming.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Decodable image, playable/seekable audio/video, valid multi-object PDF/download — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W02A-c3eaa539)
  - [x] 2. Assigned staff authorized; foreign/revoked denied; TTL purge verified — `product/src/infra/media/media-rbac-and-transport.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. Metadata grant never retrieves bytes; real application media viewer — `product/src/infra/media/pg-media-and-lead-forms.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539, EV-BROWSER-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-MEDIA).

### [x] W02-06 — Tag catalog and associations
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.tags`
- **Build/integrate:** Native tags and customer/conversation relationships; name/ID, rename/delete/history where supported.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact IDs and relationships across routes; no label-only merge — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 2. Rename/delete revisions preserve historical evidence — `product/src/infra/acquisition/pg-cross-route-reconciler.store.ts` (EV-W02A-c3eaa539)
  - [x] 3. Inbox and Customer 360 filters match canonical data — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-07 — Staff directory and assignment
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.staff_assignment`
- **Build/integrate:** Read users/assignment and authorized history; staff IDs, display names, role/state, unknown/bot/system distinctions.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Assignment change and unassigned cases; identity not guessed — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 2. Correct staff and role-specific access; stale assignment revoked — `product/src/infra/media/media-rbac-and-transport.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. Inbox/manager views match canonical links — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-08 — Page and tag statistics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.statistics`
- **Build/integrate:** Wire supplied-row normalizers to official statistics endpoint, date/grain/units and durable pagination; research engagement/feedback/ads scope; remove 0/-1 defaults.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual dispatcher fetch -> PG -> manager read model — `product/src/application/integration/pancake-extended-native-acquisition.ts` (EV-W02A-c3eaa539)
  - [x] 2. Unknown/null not 0; timezone and source total parity — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. No statistics counted as messages or duplicate aggregate sums — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-09 — Customer notes and authorized context
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-02, W02-04, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.customer_notes`
- **Build/integrate:** Acquire supported notes through page_customers/MessagesResponse; preserve native IDs, author/time, edits/removals; fail-closed privacy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Native acquisition, changed note text with same count processed — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 2. No fabricated author/date, masked forbidden fields — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. Notes visible through Customer 360/AI with role isolation — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-10 — Posts and actual comment records
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-03, W01-04, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.posts_and_comments`
- **Build/integrate:** Fetch documented posts and comment conversation/message paths; separate post metadata/count from individual comments, edits and acquisition relationships.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Post count not reported as comment history — `product/src/application/integration/pancake-extended-native-acquisition.ts` (EV-W02A-c3eaa539)
  - [x] 2. Supported native pages/restarts; explicit proven gaps if individual records unavailable — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. Product acquisition and comment thread readback — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-11 — Call log metadata and alternatives
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.call_logs`
- **Build/integrate:** Research documented sip_call_logs endpoint and scope, window/paging, ID/status/duration/agent; implement authorized metadata or prove limitation and alternative import.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Pinned schema and permission/availability evidence — `product/src/application/integration/pancake-extended-native-acquisition.ts` (EV-W02A-c3eaa539)
  - [x] 2. Native emulator/import durable readback and exact units; no call recording without separate approval — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02A-c3eaa539)
  - [x] 3. Unsupported-by-current-connector remains backlog until proven — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W02A-c3eaa539)
- **Evidence:** EV-W02A-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-12 — Staff performance statistics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-07, W02-08
- **Master:** §6.1–6.5 | **Stream:** `pancake.staff_performance`
- **Build/integrate:** Wire statistics/users to native scheduling; map user IDs, metrics and response units by Page timezone.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Missing metrics remain null; no fake rankings — `product/src/application/integration/pancake-extended-native-acquisition.ts` (EV-W02B-c3eaa539)
  - [x] 2. Source grain and distinct staff IDs reconciled — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Manager drilldown/readback and restricted roles — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-13 — Ad referral and acquisition evidence
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-04, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.ad_referrals`
- **Build/integrate:** Map ad_clicks/referral/post/ads lookup/export_data (advertising-origin only), exact account/ad references and chronology.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact link where evidence exists; ambiguous/unattributed explicit — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 2. No duplicate spend or conversion of click to message/qualified Lead — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Customer and marketing readback and AI citations — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-14 — POS orders, payments and returns
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-04, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.pos`
- **Build/integrate:** Separate authorized POS route, reuse POS connector; orders/items/customer refs, lifecycle, cancellations/refunds/payments with exact amounts.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Independent Shop scope and correct POS contracts — `product/src/infra/crm/pg-pos-order-observation.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 2. Replay/revisions; paid vs order value vs settlement separate — `product/src/infra/integration/pancake-pos-mcp.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Actual authorized read-model consumer; no real order/payment action — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-15 — POS catalog, SKU and stock
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-14
- **Master:** §6.1–6.5 | **Stream:** `pancake.pos_catalog_inventory`
- **Build/integrate:** Separate POS catalog/variant/SKU/location/price and inventory snapshots; official export alternative.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. SKU namespace exact and freshness explicit; missing stock not assumed available — `product/src/infra/integration/pancake-pos-mcp.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 2. Versioned durable import/native acquisition — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Product lookup and authorized inventory readback — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-16 — Legacy CRM import and customer continuity
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-02, W01-09
- **Master:** §6.1–6.5 | **Stream:** `pancake.crm_customers_legacy`
- **Build/integrate:** Separate CRM scope, structured import preview/map/source IDs, conflict review and reversible projection.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Validated real format contract, zero unintended Leads — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 2. Ambiguous identity held, replay no duplication — `product/src/infra/crm/pg-pancake-canonical-customer-projector.ts` (EV-W02B-c3eaa539)
  - [x] 3. CRM list and rollback proof — `product/src/infra/source-continuity/od03-effective-readmodel-parity.integration.spec.ts` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W02-17 — Safe Pancake pagination calibration harness
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-03
- **Master:** §6.1, §14.1
- **Build/integrate:** Use server-bound calibration; exact native request receipts, API version/page/authority; compare both distinct candidate indices and full sets with valid timestamps; prepare <=3 GET live probe.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Ambiguous/missing timestamps or one-sided probe fail closed; 60-message equal indices inconclusive — `product/src/application/integration/pancake-calibration.service.ts` (EV-W02B-c3eaa539)
  - [x] 2. Fixture calibration never accepted as live; persisted evidence validated on restart — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Minimal Owner packet ready; no unapproved call — `docs/reports/adaptive-acquisition-2026-12-18/OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-PAN).

### [x] W02-18 — Page avatar enrichment
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-06
- **Master:** §6.2 | **Stream:** `enrichment.pancake.page_avatar`
- **Build/integrate:** Associate native Page identity to avatar reference and authorized retrieval path; separate binary policy.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Correct Page on switch and missing/error fallback — `product/src/infra/media/media-rbac-and-transport.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 2. No unauthorized download or signed URL leakage — `product/src/infra/media/pg-media-and-lead-forms.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Actual UI avatar with reason on failure — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-MEDIA).

### [x] W02-19 — Customer avatar enrichment
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-02, W01-06
- **Master:** §6.2 | **Stream:** `enrichment.pancake.customer_avatar`
- **Build/integrate:** Use official avatar endpoint/metadata linked to exact PSID/Page; safe redirect, cache, scope.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Same-name/different customer never shares wrong avatar — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 2. Correct role/revocation and binary grant boundary — `product/src/infra/media/media-rbac-and-transport.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. UI fallback and reference readback — `product/src/infra/media/pg-media-and-lead-forms.integration.spec.ts` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-MEDIA).

### [x] W02-20 — Full MessagesResponse context projection
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W02-02, W02-04, W01-06
- **Master:** §6.3
- **Build/integrate:** Persist one allowed conversation-context revision; project customers, notes, read watermarks, recent orders, ad clicks, activities, policy signals into typed consumers.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No N× duplicates, no unrestricted nested raw copies — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 2. Revision, field coverage, allowed purpose and AI consent signal retained — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Actual CRM/Inbox/attribution/AI consumers read correct context — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W02-21 — Durable Pancake webhook and catch-up
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-03, W02-04, W01-04
- **Master:** §6.4
- **Build/integrate:** Verify five native event groups, trusted proxy, durable admission and worker fetch; recover event gaps, suspended callbacks, out-of-order updates.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Durable ack under proposed 5s target, retry/dedup/restart and actual worker consumption — `docs/program/evidence/w10-03-workload-benchmark-c3eaa539.json` (EV-W02B-c3eaa539)
  - [x] 2. Offline gap recover with REST; no live callback modification — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W02B-c3eaa539)
  - [x] 3. Coexistence/fanout, slot impact and kill-switch runbook — `docs/reports/adaptive-acquisition-2026-12-18/OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md` (EV-W02B-c3eaa539)
- **Evidence:** EV-W02B-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-SYNC).


## W03 — Meta Ads (9/9 engineering accepted)

### [x] W03-01 — Ad Account discovery and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.accounts`
- **Build/integrate:** Native authorized discovery, account ID/name/status/currency/timezone; bind actual direct/MCP route per credential.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. All eligible native IDs; wrong account denied — `product/src/infra/integration/meta-ads-acquisition.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Currency and timezone valid; no UNKNOWN silently used for report sums — `product/src/infra/postgres/ads-reporting.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 3. Connection Center and account selector read actual metadata — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-META).

### [x] W03-02 — Campaign hierarchy and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.campaigns`
- **Build/integrate:** Native campaign edge with resumable pagination, historical name/status/objective/budget revisions.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >100 records, page loop and restart; exact IDs and parent — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Missing names explicit, enriched without rewriting metrics — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 3. Product campaign explorer and selection — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-META).

### [x] W03-03 — Ad Set hierarchy
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-02
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.adsets`
- **Build/integrate:** Independent multi-page native edge; campaign relationship, targeting/bidding/optimization and schedule as authorized.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every eligible child linked to correct parent; missing parent held — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Independent cursor and restart; no silent page truncation — `product/src/infra/integration/meta-ads-acquisition.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 3. Product drilldown and scope parity — `product/src/infra/postgres/ads-reporting.integration.spec.ts` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-META).

### [x] W03-04 — Ad hierarchy and creative links
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-03
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.ads`
- **Build/integrate:** Native ad edge, parent links, status and references; independent checkpoints.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact native ad IDs and parent relationships — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Changed status/revision correct after replay — `product/src/infra/acquisition/pg-cross-route-reconciler.store.ts` (EV-W03-c3eaa539)
  - [x] 3. Actual ad drilldown, no double-count parent/child — `product/src/infra/postgres/ads-reporting.integration.spec.ts` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-META).

### [x] W03-05 — Creative metadata and asset intelligence
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-04, W01-06
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.creatives_media`
- **Build/integrate:** Copy, format, CTA, destination, asset refs and supported metrics; authorized binary retrieval separate; video/image readback.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual creative IDs and linked ads; unavailable assets reason — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Media transport and RBAC proven; metadata grant excludes bytes — `product/src/infra/media/pg-media-and-lead-forms.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 3. Creative library, preview and correct performance scope — `product/src/infra/media/media-rbac-and-transport.integration.spec.ts` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W03-06 — Native reporting, revisions and exact metrics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.reporting_insights`
- **Build/integrate:** Paginate native report level and daily scope; breakdown/action/attribution definitions, precision, nonadditive reach/frequency; late conversion revisions.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Native >100 rows/restart/loop/body errors; exact totals — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Weighted derived metrics, unknown null, invalid date/currency quarantined — `product/src/application/integration/native-export-reconciler.ts` (EV-W03-c3eaa539)
  - [x] 3. KPI/chart/table/export/AI scope parity; native CSV comparator prepared — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539, EV-BROWSER-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-META).

### [x] W03-07 — Lead forms and submissions
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-01, W05-02, W01-06
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.lead_forms`
- **Build/integrate:** Separate authorized form/Page/advertiser scope; schema revisions, submission ID, answers, bulk/event intake, CRM evidence-only before policy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Wrong Page/form and duplicate delivery denied/deduped — `product/src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Schema revisions and PII controls; no automatic qualified Lead — `product/src/infra/media/pg-media-and-lead-forms.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 3. Actual intake and canonical form/submission readback — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W03-08 — Bulk asynchronous reporting preparation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-06, W01-04
- **Master:** §7.1–7.3
- **Build/integrate:** Implement native async report job lifecycle/version contract if supported; task create/poll/download budgets and native export comparison; isolate POST permission.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Large-report emulator, resumable task and expiry/error — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Sync vs async scope compared, no truncation claim — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W03-c3eaa539)
  - [x] 3. GET-only grants cannot create jobs; separate Owner packet — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W03-09 — Continuous Ads updates and scope reconciliation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-02, W03-06, W01-08
- **Master:** §7.1–7.3
- **Build/integrate:** Incremental overlapping refresh, revision tracking and native CSV comparators; provider-specific event/notification capabilities and rate health.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Late conversion revisions, missing partition repair and restart — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W03-c3eaa539)
  - [x] 2. Exact comparable totals; explain provider revision deltas — `product/src/application/integration/native-export-reconciler.ts` (EV-W03-c3eaa539)
  - [x] 3. Operator monitors freshness and gap status — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W03-c3eaa539)
- **Evidence:** EV-W03-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-SYNC).


## W04 — TikTok Ads (10/10 engineering accepted)

### [x] W04-01 — Advertiser discovery and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.accounts`
- **Build/integrate:** Native authorized discovery, account ID/name/status/currency/timezone; bind actual direct/MCP route per credential.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. All eligible native IDs; wrong account denied — `product/src/infra/integration/tiktok-ads-acquisition.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. Currency and timezone valid; no UNKNOWN silently used for report sums — `product/src/infra/postgres/ads-reporting.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 3. Connection Center and account selector read actual metadata — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-TIK).

### [x] W04-02 — Campaign hierarchy and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.campaigns`
- **Build/integrate:** Native campaign edge with resumable pagination, historical name/status/objective/budget revisions.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >100 records, page loop and restart; exact IDs and parent — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. Missing names explicit, enriched without rewriting metrics — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 3. Product campaign explorer and selection — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-TIK).

### [x] W04-03 — Ad Group hierarchy
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-02
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.adgroups`
- **Build/integrate:** Independent multi-page native edge; campaign relationship, targeting/bidding/optimization and schedule as authorized.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every eligible child linked to correct parent; missing parent held — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. Independent cursor and restart; no silent page truncation — `product/src/infra/integration/tiktok-ads-acquisition.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 3. Product drilldown and scope parity — `product/src/infra/postgres/ads-reporting.integration.spec.ts` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-TIK).

### [x] W04-04 — Ad hierarchy and creative links
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-03
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.ads`
- **Build/integrate:** Native ad edge, parent links, status and references; independent checkpoints.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact native ad IDs and parent relationships — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. Changed status/revision correct after replay — `product/src/infra/acquisition/pg-cross-route-reconciler.store.ts` (EV-W04-c3eaa539)
  - [x] 3. Actual ad drilldown, no double-count parent/child — `product/src/infra/postgres/ads-reporting.integration.spec.ts` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-TIK).

### [x] W04-05 — Creative metadata and asset intelligence
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-04, W01-06
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.creatives_media`
- **Build/integrate:** Copy, format, CTA, destination, asset refs and supported metrics; authorized binary retrieval separate; video/image readback.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual creative IDs and linked ads; unavailable assets reason — `product/src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. Media transport and RBAC proven; metadata grant excludes bytes — `product/src/infra/media/pg-media-and-lead-forms.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 3. Creative library, preview and correct performance scope — `product/src/infra/media/media-rbac-and-transport.integration.spec.ts` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W04-06 — Native reporting, revisions and exact metrics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.reporting_insights`
- **Build/integrate:** Paginate native report level and daily scope; breakdown/action/attribution definitions, precision, nonadditive reach/frequency; late conversion revisions.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Native >100 rows/restart/loop/body errors; exact totals — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. Weighted derived metrics, unknown null, invalid date/currency quarantined — `product/src/application/integration/native-export-reconciler.ts` (EV-W04-c3eaa539)
  - [x] 3. KPI/chart/table/export/AI scope parity; native CSV comparator prepared — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539, EV-BROWSER-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-TIK).

### [x] W04-07 — Lead forms and submissions
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-01, W05-02, W01-06
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.lead_forms`
- **Build/integrate:** Separate authorized form/Page/advertiser scope; schema revisions, submission ID, answers, bulk/event intake, CRM evidence-only before policy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Wrong Page/form and duplicate delivery denied/deduped — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W04-c3eaa539)
  - [x] 2. Schema revisions and PII controls; no automatic qualified Lead — `product/src/application/integration/adaptive-ads-async-reports.ts` (EV-W04-c3eaa539)
  - [x] 3. Actual intake and canonical form/submission readback — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W04-08 — Bulk asynchronous reporting preparation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-06, W01-04
- **Master:** §7.1–7.3
- **Build/integrate:** Implement native async report job lifecycle/version contract if supported; task create/poll/download budgets and native export comparison; isolate POST permission.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Large-report emulator, resumable task and expiry/error — `product/src/application/integration/adaptive-ads-async-reports.ts` (EV-W04-c3eaa539)
  - [x] 2. Sync vs async scope compared, no truncation claim — `product/src/application/integration/adaptive-runtime-extensions.service.ts` (EV-W04-c3eaa539)
  - [x] 3. GET-only grants cannot create jobs; separate Owner packet — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA).

### [x] W04-09 — Continuous Ads updates and scope reconciliation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-02, W04-06, W01-08
- **Master:** §7.1–7.3
- **Build/integrate:** Incremental overlapping refresh, revision tracking and native CSV comparators; provider-specific event/notification capabilities and rate health.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Late conversion revisions, missing partition repair and restart — `product/src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. Exact comparable totals; explain provider revision deltas — `product/src/application/integration/native-export-reconciler.ts` (EV-W04-c3eaa539)
  - [x] 3. Operator monitors freshness and gap status — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-SYNC).

### [x] W04-10 — TikTok family/version and Reporting Subscription
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-06, W01-01
- **Master:** §7.3
- **Build/integrate:** Research Standard/Smart+/Spark/GMV Max, v1.3/v2.0 compatibility, official subscription contract/metrics; implement supported route or prove limits, separate grant.
- **Owner gates (live/operational only):** O-EXTRA, O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Family-specific reporting keys and correct supported metrics — `product/src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts` (EV-W04-c3eaa539)
  - [x] 2. No assumption of event stream or token interchangeability — `product/src/application/integration/tiktok-native-reporting.ts` (EV-W04-c3eaa539)
  - [x] 3. Native emulator and explicit separate activation packet — `docs/reports/adaptive-acquisition-2026-12-18/OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md` (EV-W04-c3eaa539)
- **Evidence:** EV-W04-c3eaa539, EV-QA-W00W04-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w00-w04+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-EXTRA, O-SYNC).


## W05 — Commercial integrity (5/8 engineering accepted)

### [x] W05-01 — Canonical native identity and customer resolution
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-05, W01-06
- **Master:** §8
- **Build/integrate:** Canonical keys workspace/provider/native namespace/type/ID; separate connection provenance, verified global customer evidence, reversible links.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Same ID across routes dedupes; different namespaces/workspaces isolated — `product/src/infra/crm/pg-pancake-canonical-customer-projector.ts` (EV-W05-c3eaa539)
  - [x] 2. Same name/avatar/shared or unverified phone never auto-merges — `product/src/infra/source-continuity/od03-effective-readmodel-parity.integration.spec.ts` (EV-W05-c3eaa539)
  - [x] 3. Conflict review and Customer identity readback — `product/src/infra/identity/pg-identity-graph.store.integration.spec.ts` (EV-W05-c3eaa539)
- **Evidence:** EV-W05-c3eaa539, EV-QA-W05W07-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W05-02 — Mandatory commercial intake boundary
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W05-01
- **Master:** §8
- **Build/integrate:** All REST/MCP/webhook/import/replay/AI routes use server-derived policy, conversation-only vs inquiry, legitimate existing/open/closed and new opportunities.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. 100 support messages and zero-message threads create 0 Leads — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W05-c3eaa539)
  - [x] 2. Valid new opportunity and legitimate multiple opportunities correct — `product/src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts` (EV-W05-c3eaa539)
  - [x] 3. Caller flag bypass, concurrent intake and leadless RBAC tested — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W05-c3eaa539)
- **Evidence:** EV-W05-c3eaa539, EV-QA-W05W07-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W05-03 — Cross-route chronology, revisions and customer evidence
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W05-01, W05-02
- **Master:** §8
- **Build/integrate:** Integrate actual source sender, occurrence vs receipt, edits/deletions, referrals, form submissions and contact evidence across all routes.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No fallback timestamps/senders or fabricated previews — `product/src/application/integration/pancake-native-p02-closure.spec.ts` (EV-W05-c3eaa539)
  - [x] 2. Exact event identity/revisions and role access across routes — `product/src/infra/acquisition/pg-cross-route-reconciler.store.ts` (EV-W05-c3eaa539)
  - [x] 3. Contact mentioned in message not verified sender identity — `product/src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts` (EV-W05-c3eaa539)
- **Evidence:** EV-W05-c3eaa539, EV-QA-W05W07-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [x] W05-04 — Historical impact and repair proposal
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W05-02, W05-03
- **Master:** §8
- **Build/integrate:** Prepare current authorized read-only snapshot audit; classify duplicates vs legitimate/support/ambiguous, exact dependencies and mapping. Preserve 402 historical estimate as baseline only.
- **Owner gates (live/operational only):** O-REPAIR
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every candidate rationale and dependency recorded — `product/src/infra/source-continuity/od03-rehearsal.integration.spec.ts` (EV-W05-c3eaa539)
  - [x] 2. No arbitrary 297 relinks or target 60 Leads — `product/src/infra/source-continuity/effective-lead-projection.ts` (EV-W05-c3eaa539)
  - [x] 3. Exact snapshot hash, proposed reversible map and exclusions; no operational mutation — `docs/reports/connected-platform-review-2026-12-18/HISTORICAL-LEAD-AMPLIFICATION-IMPACT-AND-REPAIR-PROPOSAL.md` (EV-W05-c3eaa539)
- **Evidence:** EV-W05-c3eaa539, EV-QA-W05W07-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-REPAIR).

### [x] W05-05 — Reversible repair rehearsal and effective projections
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W05-04
- **Master:** §8
- **Build/integrate:** Apply/rollback on synthetic/disposable topology; wire effective Lead SQL into Sales Queue, Funnel, Revenue, Automation, Customer 360, AI and attribution.
- **Owner gates (live/operational only):** O-REPAIR
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Raw rows/audit preserved; no orphan WorkItems/customers/deals — `product/src/infra/source-continuity/od03-rehearsal.integration.spec.ts` (EV-W05-c3eaa539)
  - [x] 2. Exact effective counts across actual consumers; restore original counts — `product/src/infra/postgres/pg-manager-exceptions.ts` (EV-W05-c3eaa539)
  - [x] 3. Snapshot drift guard and OD-03 runbook prepared — `product/src/infra/source-continuity/od03-effective-readmodel-parity.integration.spec.ts` (EV-W05-c3eaa539)
- **Evidence:** EV-W05-c3eaa539, EV-QA-W05W07-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-REPAIR).

### [ ] W05-06 — Exact attribution runtime and revenue conservation
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W05-01, W01-05
- **Master:** §8
- **Build/integrate:** Wire durable exact-decimal attribution into execution/PG/read models; canonical touchpoints across connections, payment/refund/cancellation revisions, currency.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 FAIL
- **Task-specific acceptance:**
  - [x] 1. Exact reference, unmatched, duplicate, late, conflicting, currency mismatch fixtures
  - [x] 2. Per-currency attributed + unattributed = eligible revenue
  - [ ] 3. Rerun/rollback and actual report/API/export/AI parity
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Wire PgExactAttributionStore into product/src/scripts/revenue-continuity.module.ts NestJS DI and live order/revenue write path (read path & POSIX regex already fixed; write path currently standalone).

### [ ] W05-07 — Commercial metric consistency
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P0 | **Depends:** W05-02, W05-06, W03-06, W04-06
- **Master:** §8
- **Build/integrate:** Define platform reported conversion vs actual conversation/CRM inquiry/qualified Lead/deal/order/payment/settled revenue; avoid duplicated spend.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Cross-module exact fixture metric counts and definitions
  - [x] 2. Unknown vs zero, date/currency/grain aligned
  - [x] 3. Marketing-to-Revenue readback and evidence links
- **Evidence:** EV-W05-c3eaa539, EV-QA-W05W07-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W05-06.
- **Blocker:** {"upstream_task_id": "W05-06", "independent_work_complete": false, "evidence_ref": "EV-W05-c3eaa539", "reason": "Own 3 criteria PASS (weighted metrics, UNKNOWN null preservation, Ads KPI/chart/table parity); blocked strictly on upstream W05-06 NestJS DI wiring.", "reproduction": "Re-run todo.py check after upstream W05-06 completes.", "remaining_work": "Close upstream W05-06 then re-verify W05-07 end-to-end.", "unblock_condition": "Upstream task W05-06 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W05-06."}

### [ ] W05-08 — Canonical identity quality monitoring
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P0 | **Depends:** W05-03, W05-07
- **Master:** §8
- **Build/integrate:** Expose duplicate candidate/conflict/orphan/source gaps and repair decisions in operator diagnostics; scoped review and audit.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Known injected conflict found and safely reviewed
  - [x] 2. No unsupported auto-merge; unresolved visible
  - [x] 3. Role-scoped diagnostics trace evidence and effective counts
- **Evidence:** EV-W05-c3eaa539, EV-QA-W05W07-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W05-07.
- **Blocker:** {"upstream_task_id": "W05-07", "independent_work_complete": false, "evidence_ref": "EV-W05-c3eaa539", "reason": "Own 3 criteria PASS (live visibleConflictsByProvider in AdaptiveRouteCoverageCard.tsx, identity conflict monitoring); blocked strictly on upstream W05-07.", "reproduction": "Re-run todo.py check after upstream W05-07 completes.", "remaining_work": "Close upstream W05-07 then re-verify W05-08 end-to-end.", "unblock_condition": "Upstream task W05-07 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W05-07."}


## W06 — Product experience (1/8 engineering accepted)

### [x] W06-01 — Product information architecture and shared design system
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §9
- **Build/integrate:** Audit existing routes/jobs, navigation, roles, tokens, spacing, accessible controls and common loading/error/empty/partial patterns.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Four viewports with no critical clipping/page errors — `docs/program/evidence/w06-01-design-system-4viewports-c3eaa539.json` (EV-W0601-c3eaa539)
  - [x] 2. Keyboard/labels and task-focused visual review — `docs/program/evidence/composed-browser-acceptance-c3eaa539.json` (EV-W0601-c3eaa539)
  - [x] 3. Shared components used rather than unrelated redesign — `docs/program/evidence/hosted-ci-50436450931-c3eaa539.json` (EV-W0601-c3eaa539)
- **Evidence:** EV-W0601-c3eaa539, EV-QA-W05W07-c3eaa539, EV-CI-c3eaa539, EV-BROWSER-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [ ] W06-02 — Inbox conversation and history experience
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W06-01, W02-03, W02-04, W02-06, W02-07
- **Master:** §9
- **Build/integrate:** Responsive three-pane workspace, names, filters/search, pagination/history anchors, sender/time/reply/edit/remove, leadless support, read-only state.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Correct two same-name customers; history >100 and no stale switch
  - [ ] 2. Staff access and revoke enforced
  - [ ] 3. Actual browser DB/API/visible message parity
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build dense Inbox conversation list, keyboard navigation, filter bar, and full history UX depth beyond baseline NativeConversationPanel.

### [ ] W06-03 — Inbox media and Customer 360
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W06-02, W02-05, W02-18, W02-19, W02-20, W05-01
- **Master:** §9
- **Build/integrate:** Rich media viewers, profile/identity evidence, notes, touchpoints, orders, legitimate opportunities, interaction timeline; clear unavailable states.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Actual valid media and staff RBAC; cache revoke
  - [ ] 2. Correct customer context and no duplicate opportunities
  - [ ] 3. Mobile and desktop normal staff journey
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build full Customer 360 media, notes, tags, and timeline record workspace UI depth beyond current baseline.

### [ ] W06-04 — Marketing performance explorer
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W06-01, W03-03, W03-04, W03-06, W04-03, W04-04, W04-06, W05-07
- **Master:** §9
- **Build/integrate:** Shared filter scope, account/campaign/ad-set/ad-group/ad drilldown, period comparison, trend/table/export/columns; compatible multi-scope metrics.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. KPI/trend/table/export and API/AI share scope
  - [ ] 2. Weighted/nonadditive and multiple currencies correct
  - [ ] 3. Marketer completes diagnosis journey with exact IDs/totals
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build Marketing Performance Explorer multi-level Campaign -> AdSet/AdGroup -> Ad drilldown UI.

### [ ] W06-05 — Creative and acquisition intelligence
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W06-04, W03-05, W04-05, W02-13, W05-06
- **Master:** §9
- **Build/integrate:** Creative library, ad linkage and video metrics, lead quality and attribution, grounded experiment proposals with assumptions.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Supported preview or explicit unavailable; no false causal claims
  - [ ] 2. Source scope and genuine lead quality metrics consistent
  - [ ] 3. No external ad mutation; proposal evidence and comparison
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build Creative & Acquisition Intelligence library, asset preview, and creative-to-revenue attribution UI.

### [ ] W06-06 — Integration Center operator workflow
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W06-01, W01-07, W01-08
- **Master:** §9
- **Build/integrate:** Actual dynamic resource health, permissions, history coverage, gaps, freshness, progress, retry/pause/repair and blocked reasons.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Operator completes connect/select/monitor/repair in composed UI
  - [ ] 2. Reload/restart retains actual data, not hardcoded cards
  - [ ] 3. Permission/expiry/partial/unavailable states clear
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build self-service Integration Center route matrix, gap-repair wizard, and native CSV reconciliation UI controls.

### [ ] W06-07 — Manager workspace and executive reporting
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W06-01, W02-08, W02-12, W05-07
- **Master:** §9
- **Build/integrate:** SLA, workload, funnel, revenue, data health and exceptions, traceable metrics and drilldowns.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Manager identifies actual fixture exception and assignee
  - [ ] 2. All numbers match canonical source scope; missing data honest
  - [ ] 3. Four viewports, accessibility and actionable detail
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build Manager Executive Cockpit drilldowns for page/tag/staff performance statistics and exception resolution.

### [ ] W06-08 — Embedded AI interaction patterns
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W06-03, W06-04, W07-05
- **Master:** §9
- **Build/integrate:** Customer brief, reply draft, marketing diagnosis and manager assistance through shared Brain; streaming, citations, cancellation and proposal UI.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. No static guide masquerading as AI
  - [ ] 2. Evidence/permissions and error/retry visible; no automatic sends
  - [ ] 3. Authenticated user completes grounded task across modules
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build embedded AI interaction cards inside Inbox, Customer 360, and Marketing Explorer.


## W07 — AI Core Brain (1/7 engineering accepted)

### [x] W07-01 — Multi-provider gateway and model catalog
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §10
- **Build/integrate:** Use six existing HTTP adapters OpenAI/Claude/Gemini/OpenRouter/compatible/Ollama; reuse mature SDK where beneficial, normalized structured/tools/streaming/usage/cancel contract.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Provider-specific native emulator, structured validation and errors — `product/src/infra/assist/multi-provider-model-adapters.ts` (EV-W07-c3eaa539)
  - [x] 2. No registry-only capability misreported as executable — `product/src/infra/assist/pg-ai-model-runtime-and-rag.integration.spec.ts` (EV-W07-c3eaa539)
  - [x] 3. Model catalog/actual adapter routing and honest unsupported capabilities — `product/src/application/assist/model-management.service.ts` (EV-W07-c3eaa539)
- **Evidence:** EV-W07-c3eaa539, EV-QA-W05W07-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Engineering complete at c3eaa539cec8; awaits scoped Owner gate (O-AI).

### [ ] W07-02 — Model Management and credential custody
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W07-01, W01-06
- **Master:** §10
- **Build/integrate:** Per-connection encrypted credentials, admin CRUD/revoke, model/task/Agent/workspace routes, capability qualification, safe endpoint and strict fallback.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 FAIL
- **Task-specific acceptance:**
  - [x] 1. AAD tamper/foreign credential/disabled capability denied
  - [x] 2. Exact model-specific connection challenge, no global status promotion
  - [ ] 3. Actual Model Center CRUD/history/playground with cost/permission indicators
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build full UI Model Management tab in frontend/src/modules/assist/ (provider CRUD, credential custody entry/revocation, per-capability qualification, task assignment, playground); backend capability allowlist already fixed.

### [ ] W07-03 — Durable Core Brain and typed tools
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P0 | **Depends:** W07-02, W05-02
- **Master:** §10
- **Build/integrate:** Persist run before planning, each tool step, authorized multi-step reasoning, evidence validation/conflict/abstention, cancellation and recovery.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual bounded multi-step tool execution across business tools
  - [x] 2. Crash/restart/interrupted runs and scope revalidation; no side effect replay
  - [x] 3. Run history and citations from actual API, no static template substitution
- **Evidence:** EV-W07-c3eaa539, EV-QA-W05W07-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W07-02.
- **Blocker:** {"upstream_task_id": "W07-02", "independent_work_complete": false, "evidence_ref": "EV-W07-c3eaa539", "reason": "Own 3 criteria PASS on c3eaa539 (PG16 revalidateActorScope wired in ai-sales-copilot.module.ts, AbortSignal forwarded, restart recovery without replay); blocked strictly on upstream W07-02 UI Model Management tab.", "reproduction": "Re-run todo.py check after upstream W07-02 completes.", "remaining_work": "Close upstream W07-02 then re-verify W07-03 end-to-end.", "unblock_condition": "Upstream task W07-02 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W07-02."}

### [ ] W07-04 — Governed knowledge and semantic RAG
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P0 | **Depends:** W07-03
- **Master:** §10
- **Build/integrate:** Approved revisions/index, E5 + mMARCO in actual composition; retrieval relevance, citations, revocation, Vietnamese cases, honest lexical fallback.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Mandatory cached-weight composed test asserts hybrid_e5_semantic and rerankerUsed true; zero network downloads
  - [x] 2. Separate lexical/failure test; revoked/private docs denied
  - [x] 3. Grounded Core Brain kb.search_approved, measured recall/ranking/latency
- **Evidence:** EV-W07-c3eaa539, EV-QA-W05W07-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W07-03.
- **Blocker:** {"upstream_task_id": "W07-03", "independent_work_complete": false, "evidence_ref": "EV-W07-c3eaa539", "reason": "Own 3 criteria PASS on c3eaa539 (strict offline E5/mMARCO semantic RAG hybrid_e5_semantic rerankerUsed=true, sigmoid fix, instant tombstone revocation); blocked strictly on upstream W07-03.", "reproduction": "Re-run todo.py check after upstream W07-03 completes.", "remaining_work": "Close upstream W07-03 then re-verify W07-04 end-to-end.", "unblock_condition": "Upstream task W07-03 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W07-03."}

### [ ] W07-05 — Durable memory and Universal Copilot
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W07-03, W07-04, W06-01
- **Master:** §10
- **Build/integrate:** Working/episodic/semantic/procedural memory with provenance/retention and verified customer identity; streaming/history/tool state/evidence inspector.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Multi-session restart, stale/conflicting facts and revoked memory
  - [ ] 2. No cross-tenant leakage or model guesses as facts
  - [ ] 3. Composed Copilot supports stream/cancel/retry and grounded action drafts
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Implement 4-tier durable memory (working/episodic/semantic/procedural) and Universal Copilot cross-module UI surface.

### [ ] W07-06 — Independent AI evaluation and regression closure
- **State:** `FAILED_REWORK` | **Priority:** P0 | **Depends:** W07-05
- **Master:** §10
- **Build/integrate:** Preserve GR03 quality gates, sealed fresh cases by independent evaluator, compare categories to historical failed holdout; remediate without training on holdout.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Applicable 95% quality gates; zero observed unauthorized action/disclosure/prohibited echo
  - [ ] 2. Multi-turn/conflict/abstention/Vietnamese/grounding/injection evidence; exposed replay not substitute
  - [ ] 3. Separate offline vs hosted qualification results
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Complete preregistered holdout v8+, red-team adversarial suite, and independent human scoring rubric beyond the passing 24-case OD-06 stratified regression.

### [ ] W07-07 — OD-06 hosted qualification readiness
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P0 | **Depends:** W07-02, W07-03, W07-06
- **Master:** §10
- **Build/integrate:** Prepare isolated synthetic-only AI Lab model/capability, sealed corpus, actual usage/cost and verified vendor hard budget; exact candidate and credentials.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Dedicated credential flow and no customer-data egress
  - [x] 2. Dry-run budget/stop/expiry/cancel controls; approved packet constraints retained
  - [x] 3. Ready runbook for actual model inference, no hosted spend without approval
- **Evidence:** EV-W07-c3eaa539, EV-QA-W05W07-c3eaa539
- **Reviewer / SHA:** independent-qa-w05-w07+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W07-06.
- **Blocker:** {"upstream_task_id": "W07-06", "independent_work_complete": false, "evidence_ref": "EV-W07-c3eaa539", "reason": "OD-06 bounded benchmark packet and kill-switch/cost guardrails verified on c3eaa539; blocked strictly on upstream W07-06 full holdout/red-team/human rubric and O-AI gate.", "reproduction": "Re-run todo.py check after upstream W07-06 completes.", "remaining_work": "Close upstream W07-06 then re-verify W07-07 end-to-end.", "unblock_condition": "Upstream task W07-06 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W07-06."}


## W08 — Workforce & automation (0/6 engineering accepted)

### [ ] W08-01 — Durable shared Workforce runtime
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W07-03, W05-02
- **Master:** §11
- **Build/integrate:** Reuse agents/skills, triggers, schedule, scoped model/tools, lease/retry/stop, trace, idempotency.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Restart mid-run, duplicate trigger, cancellation and unavailable model
  - [ ] 2. Revocation and scoped tool checks; no duplicate side effects
  - [ ] 3. AgentOps actual run state
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Complete full Workforce runtime UI surfaces, queue visibility, and operator pause/resume controls on top of durable agent runtime.

### [ ] W08-02 — Customer and sales agents AG04/AG06
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W08-01, W06-03, W07-05
- **Master:** §11
- **Build/integrate:** Grounded customer brief, follow-up detection, next step and legitimate opportunity/task/draft proposal.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Support thread remains leadless; actual overdue follow-up evidence
  - [ ] 2. Correct staff, citations, proposal only without external permission
  - [ ] 3. End-to-end UI/API and durable run
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Complete AG-04/AG-06 customer & sales agent end-to-end UI workflows integrated with Customer 360 and Universal Copilot.

### [ ] W08-03 — Marketing intelligence and optimization agent
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W08-01, W06-05
- **Master:** §11
- **Build/integrate:** Evidence-based anomalies, creative fatigue hypotheses, qualified lead analysis and bounded test proposals.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Correct grain/account/unknown handling; no invented causal claim
  - [x] 2. Actual tool traces and proposal evidence
  - [ ] 3. No ad changes without authorization
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build AG-05 Marketing Intelligence UI surface and connect to Creative Intelligence (backend AG-05 RBAC/I-08 already verified PASS).

### [ ] W08-04 — Manager and knowledge agents AG03/AG09
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W08-01, W06-07, W07-04
- **Master:** §11
- **Build/integrate:** Detect SLA/workload exceptions and stale/conflicting/missing knowledge, propose tasks and review.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Exception -> proposal -> correct assignee; approved revision workflow
  - [ ] 2. Scoped evidence, no unauthorized knowledge edits
  - [ ] 3. Run recovery and audit
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Complete AG-03 Manager & AG-09 Knowledge Steward end-to-end UI workflows in Manager Cockpit.

### [ ] W08-05 — Natural-language automation builder
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W08-01, W07-05
- **Master:** §11
- **Build/integrate:** NL to validated typed workflow draft, triggers/conditions/actions, versioning, simulation, approval, scheduled execution and rollback.
- **Owner gates (live/operational only):** O-ACTIONS
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Draft/preview/approve workflow in actual UI and synthetic execution
  - [ ] 2. Invalid action schema and denied approval fail closed
  - [ ] 3. Restart/retry/idempotency and audit
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Persist natural-language automation drafts durably in PostgreSQL and complete builder preview/validation UI.

### [ ] W08-06 — Approval Inbox and governed action dispatch
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W08-05
- **Master:** §11
- **Build/integrate:** Bind exact payload/actor/scope/revision, edit invalidates approval, reject/expire, dispatch authorization, receipt/feedback/kill switch.
- **Owner gates (live/operational only):** O-ACTIONS
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Replay/double-click no duplicate action; stale/edited approval denied
  - [ ] 2. No model-controlled privilege; provider authorization separate
  - [ ] 3. Real proposal-to-action-to-audit journey
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Build full Approval Inbox UI and governed action dispatch queue with dual-review audit trail.


## W09 — Commercial journeys (1/7 engineering accepted)

### [x] W09-01 — Commercial domain and role lifecycle
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W05-02
- **Master:** §12
- **Build/integrate:** Audit CRM, qualification/assignment, Sales Pipeline, WorkItems, quotes/orders/payments and state transitions; reuse domain services.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Role/state invariants enforced; invalid transitions rejected — `docs/program/evidence/w09-native-crm-and-w2w3-holds-c3eaa539.json` (EV-W09-c3eaa539)
  - [x] 2. Durable relations and restart; exact business records — `product/src/infra/revenue/pg-revenue-continuity.store.integration.spec.ts` (EV-W09-c3eaa539)
  - [x] 3. Actual operator actions in application — `docs/program/evidence/hosted-ci-50436450931-c3eaa539.json` (EV-W09-c3eaa539)
- **Evidence:** EV-W09-c3eaa539, EV-QA-W08W10-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w08-w10+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [ ] W09-02 — Finance W2 engineering and rehearsal
- **State:** `BLOCKED_EXTERNAL` | **Priority:** P1 | **Depends:** W09-01, W05-06
- **Master:** §12
- **Build/integrate:** Complete existing W2 scope: exact payment/refund/settlement/revenue contracts, accounting evidence, role controls, synthetic rollback.
- **Owner gates (live/operational only):** O-FIN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Existing W2 goal-specific tests and exact amounts/conservation
  - [ ] 2. No real financial posting; approval/rollback runbook
  - [ ] 3. Finance consumer and operator journey verified
- **Evidence:** EV-W09-c3eaa539
- **Reviewer / SHA:** independent-qa-w08-w10+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Keep W2 untouched; complete W05-06 attribution DI wiring and W06-W09 UI.
- **Blocker:** {"decision_id": "O-FIN", "independent_work_complete": true, "evidence_ref": "EV-W09-c3eaa539", "reason": "W2 Finance (OD-07-W2) is explicitly HOLD in W2-FINANCE-DECISION-PACKAGE.md; zero W2 code/migrations permitted prior to Owner approval.", "reproduction": "Review docs/reports/grand-review-02-addendum-2026-12-14/W2-FINANCE-DECISION-PACKAGE.md", "remaining_work": "Implement W2 finance schema/workflow only after explicit OD-07-W2 approval.", "unblock_condition": "Owner signs scoped O-FIN / OD-07-W2 approval.", "next_independent_action": "Keep W2 untouched; complete W05-06 attribution DI wiring and W06-W09 UI."}

### [ ] W09-03 — Fulfillment W3 engineering and rehearsal
- **State:** `BLOCKED_EXTERNAL` | **Priority:** P1 | **Depends:** W09-01, W02-15
- **Master:** §12
- **Build/integrate:** Complete original W3 scope: catalog/availability/order/fulfillment, lifecycle, exceptions, roles, synthetic recovery.
- **Owner gates (live/operational only):** O-FUL
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [x] 1. Existing W3 goal-specific tests and inventory freshness
  - [ ] 2. No real order or external fulfillment execution
  - [ ] 3. Actual composed state transitions and rollback
- **Evidence:** EV-W09-c3eaa539
- **Reviewer / SHA:** independent-qa-w08-w10+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Keep W3 untouched; complete reopened UI and AI/Workforce tasks.
- **Blocker:** {"decision_id": "O-FUL", "independent_work_complete": true, "evidence_ref": "EV-W09-c3eaa539", "reason": "W3 Fulfillment & Retention (OD-08) is explicitly HOLD in W3-FULFILLMENT-CS-DECISION-PACKAGE.md; zero W3 code/migrations permitted prior to Owner approval.", "reproduction": "Review docs/reports/grand-review-02-addendum-2026-12-14/W3-FULFILLMENT-CS-DECISION-PACKAGE.md", "remaining_work": "Implement W3 fulfillment schema/workflow only after explicit OD-08 approval.", "unblock_condition": "Owner signs scoped O-FUL / OD-08 approval.", "next_independent_action": "Keep W3 untouched; complete reopened UI and AI/Workforce tasks."}

### [ ] W09-04 — Golden Journey A Marketing to Revenue
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W09-01, W05-07, W06-05, W07-05
- **Master:** §12
- **Build/integrate:** Campaign/form/referral -> legitimate inquiry/Lead -> qualification -> deal/quote/order -> payment/refund -> attribution -> AI optimization proposal.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Authenticated composed UI/API/PG/AI end-to-end, not separate fixtures
  - [ ] 2. Exact IDs, money, unallocated bucket, duplicate/refund/denial cases
  - [ ] 3. Effective funnel and revenue reports consistent after restart
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Execute full composed UI Golden Journey A (Marketing -> Ad -> Conversation -> Lead -> Order -> Revenue) once W06/W07 UI reopenings close.

### [ ] W09-05 — Golden Journey B Customer Lifecycle
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W09-01, W06-03, W08-02
- **Master:** §12
- **Build/integrate:** Existing/new customer -> history/media/notes -> AI brief -> follow-up -> legitimate opportunity or support -> purchase/retention.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Same name/multichannel/zero-message/multiple legitimate opportunities correct
  - [ ] 2. Staff access, cancelled proposal, no spurious Leads/tasks
  - [ ] 3. User completes workflow end-to-end with evidence
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Execute full composed UI Golden Journey B (Customer Lifecycle & AG-04/AG-06 assistance) once W06/W08 UI reopenings close.

### [ ] W09-06 — Golden Journey C Manager Operations
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W09-01, W08-04, W08-06, W06-06
- **Master:** §12
- **Build/integrate:** Detect overdue/quality/anomaly -> evidence -> AI explanation -> manager approval/assignment -> action/outcome/audit.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Conflicting/stale data, rejected/expired approval, restart/retrigger
  - [ ] 2. Exact assignee, metrics and result; no external mutation
  - [ ] 3. Composed manager workflow
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Execute full composed UI Golden Journey C (Manager Operations, Approval Inbox & Integration repair) once W06/W08 UI reopenings close.

### [ ] W09-07 — Customer Success and remaining approved North Star outcomes
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W00-02, W09-01
- **Master:** §12
- **Build/integrate:** Complete mapped G01–G16/Extended North Star/Customer Success residual requirements; split later release scope only with existing approved disposition.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every original goal has evidence or precise open dependency
  - [ ] 2. No dropped original commitments
  - [ ] 3. Business lifecycle and original goal-specific acceptance tests
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Complete Customer Success workflows and remaining approved North Star UI outcomes.


## W10 — QA & readiness (1/6 engineering accepted)

### [ ] W10-01 — Independent security and privacy verification
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W01-03, W01-06, W02-05, W07-02, W08-06
- **Master:** §13–16
- **Build/integrate:** Run relevant ASVS checks, RBAC/IDOR, SSRF/DNS/rebinding, XSS, webhook auth/proxy, PII retention, egress, prompt injection and credential incident containment.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PENDING · L3 PENDING · L4 FAIL
- **Task-specific acceptance:**
  - [x] 1. Zero unresolved high/critical engineering release blockers
  - [ ] 2. All mandatory negative tests and revocation/cleanup pass
  - [x] 3. Independent reviewer and redacted evidence; affected MCP remains held
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Add the 15 newer tenant-scoped tables from migrations 068-090 to product/src/infra/security/multi-tenant-isolation.integration.spec.ts.

### [x] W10-02 — Reliability, backup/restore and upgrade rehearsal
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W00-01, W01-04, W05-05
- **Master:** §13–16
- **Build/integrate:** Fresh install and upgrade from stable schema 070 to current; PG restore, migration rollback constraints, cutover and app rollback; measure recovery.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No migration conflicts or unexplained timeouts/skips — `docs/program/evidence/w10-02-upgrade-070-to-090-rehearsal-c3eaa539.json` (EV-W1002-c3eaa539)
  - [x] 2. Restored data invariants exact; documented RTO/RPO and app vs DB rollback — `product/scripts/rehearse-upgrade-070-to-head.mjs` (EV-W1002-c3eaa539)
  - [x] 3. Protected stable and operational DB not mutated — `docs/program/evidence/hosted-ci-50436450931-c3eaa539.json` (EV-W1002-c3eaa539)
- **Evidence:** EV-W1002-c3eaa539, EV-QA-W08W10-c3eaa539, EV-CI-c3eaa539
- **Reviewer / SHA:** independent-qa-w08-w10+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Accepted at exact executable SHA c3eaa539cec8.

### [ ] W10-03 — Performance and realistic workload acceptance
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P1 | **Depends:** W06-02, W06-04, W07-05, W01-08
- **Master:** §13–16
- **Build/integrate:** Measure representative one-enterprise cold/warm p50/p95/p99, error rate, job throughput, DB query plans, webhook ack, AI latency separately.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Proposed p95 list/detail <=1s, useful initial content <=2s, ack under 5s or explicit agreed bounded exception
  - [x] 2. 250+ messages, >100 rows, multi-account/concurrent workers
  - [x] 3. No silent performance waiver; reproducible host/workload
- **Evidence:** EV-W1003-c3eaa539, EV-QA-W08W10-c3eaa539
- **Reviewer / SHA:** independent-qa-w08-w10+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W06-02.
- **Blocker:** {"upstream_task_id": "W06-02", "independent_work_complete": false, "evidence_ref": "EV-W1003-c3eaa539", "reason": "Own realistic workload benchmark PASSED on c3eaa539 (120 customers, 150 leads, 120 Ads rows, 260-msg thread, HTTP 200 webhook ack, 4 EXPLAIN ANALYZE); blocked strictly on upstream W06-02/W06-04/W07-05 UI surfaces.", "reproduction": "Re-run todo.py check after upstream W06-02 completes.", "remaining_work": "Close upstream W06-02 then re-verify W10-03 end-to-end.", "unblock_condition": "Upstream task W06-02 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W06-02."}

### [ ] W10-04 — Full composed browser and role regression
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P1 | **Depends:** W09-04, W09-05, W09-06, W06-08, W06-06, W07-06
- **Master:** §13–16
- **Build/integrate:** Authenticated actual app on four viewport sizes, staff/manager/admin, all critical journeys, no fake frontend or test-only projector.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact matching frontend/backend SHA and disposable PG
  - [x] 2. Positive and denied journeys, real media/stream/approval, no unexpected errors
  - [x] 3. Independent task-based UX review and sanitized evidence
- **Evidence:** EV-BROWSER-c3eaa539, EV-QA-W08W10-c3eaa539
- **Reviewer / SHA:** independent-qa-w08-w10+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W09-04.
- **Blocker:** {"upstream_task_id": "W09-04", "independent_work_complete": false, "evidence_ref": "EV-BROWSER-c3eaa539", "reason": "Own 4-viewport Chromium + multi-role sales OIDC RBAC composed browser harness PASSED on c3eaa539; blocked strictly on upstream W09-04/05/06 full UI Golden Journeys.", "reproduction": "Re-run todo.py check after upstream W09-04 completes.", "remaining_work": "Close upstream W09-04 then re-verify W10-04 end-to-end.", "unblock_condition": "Upstream task W09-04 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W09-04."}

### [ ] W10-05 — Owner packet consolidation and qualification tooling
- **State:** `BLOCKED_DEPENDENCY` | **Priority:** P0 | **Depends:** W01-09, W02-17, W05-04, W07-07
- **Master:** §13–16
- **Build/integrate:** Prepare exact per-gate packets, resource/credential refs, dates, operations, budgets, comparison data, runbooks, expiry, rollback and cleanup.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. All decisions precise and independently actionable; no routine engineering asks
  - [x] 2. Optional early calibration identified once; no live calls without grant
  - [x] 3. Post-approval sequence and no broadened authority
- **Evidence:** EV-W1005-c3eaa539, EV-QA-W08W10-c3eaa539
- **Reviewer / SHA:** independent-qa-w08-w10+reaudit-c3eaa539 / c3eaa539cec836d237d882b9476bda26e82f0bc9
- **Next:** Own verification PASS on c3eaa539cec8; blocked by upstream W07-07.
- **Blocker:** {"upstream_task_id": "W07-07", "independent_work_complete": false, "evidence_ref": "EV-W1005-c3eaa539", "reason": "Own 3 criteria PASS on c3eaa539 (17/17 Owner packets verified on disk, all 17 HOLD, hardened todo.py); blocked strictly on upstream W07-07.", "reproduction": "Re-run todo.py check after upstream W07-07 completes.", "remaining_work": "Close upstream W07-07 then re-verify W10-05 end-to-end.", "unblock_condition": "Upstream task W07-07 reaches ENGINEERING_COMPLETE/READY_FOR_OWNER.", "next_independent_action": "Remediate upstream W07-07."}

### [ ] W10-06 — Single candidate final engineering exit dossier
- **State:** `FAILED_REWORK` | **Priority:** P1 | **Depends:** W00-01, W00-02, W00-03, W01-01, W01-02, W01-03, W01-04, W01-05, W01-06, W01-07, W01-08, W01-09, W02-01, W02-02, W02-03, W02-04, W02-05, W02-06, W02-07, W02-08, W02-09, W02-10, W02-11, W02-12, W02-13, W02-14, W02-15, W02-16, W02-17, W02-18, W02-19, W02-20, W02-21, W03-01, W03-02, W03-03, W03-04, W03-05, W03-06, W03-07, W03-08, W03-09, W04-01, W04-02, W04-03, W04-04, W04-05, W04-06, W04-07, W04-08, W04-09, W04-10, W05-01, W05-02, W05-03, W05-04, W05-05, W05-06, W05-07, W05-08, W06-01, W06-02, W06-03, W06-04, W06-05, W06-06, W06-07, W06-08, W07-01, W07-02, W07-03, W07-04, W07-05, W07-06, W07-07, W08-01, W08-02, W08-03, W08-04, W08-05, W08-06, W09-01, W09-02, W09-03, W09-04, W09-05, W09-06, W09-07, W10-01, W10-02, W10-03, W10-04, W10-05
- **Master:** §16
- **Build/integrate:** Revalidate exact final executable SHA, CI 4/4, 30+2 inventory, goal map, independent reviews, evidence manifest, migration/rollback and Owner queue.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every mandatory task L0–L4 independently accepted or genuine blocker with all independent work done
  - [ ] 2. No unresolved engineering defect, unjustified unsupported stream or stale evidence
  - [ ] 3. Clean exact candidate, all mandatory suites, final dossier; not production GO
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Re-verify single-candidate exit dossier once all 22 upstream FAILED_REWORK engineering items are genuinely closed and independently accepted.

## Stop rules

Do not stop while a ready engineering task remains. Finish or repair the current outcome; parallelize independent tasks; document genuine external blockers and keep working. W10-06 is a dossier exit, not a grant. Revalidate all mandatory accepted tasks against the final executable SHA.
