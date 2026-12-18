# NORTH START — MASTER TODO & ACCEPTANCE CHECKLIST

**Generated view.** Edit `TASK_REGISTER.json` and `EVIDENCE_MANIFEST.json`, then run `python tools/todo.py render`. Do not maintain a competing status register.

Read [Master Execution Order](NORTH-START-MASTER-PRODUCT-COMPLETION-AND-AUTONOMOUS-EXECUTION-ORDER.md) and [START HERE](README.md) first. Baseline: `ac6a6c6b9c0be28616cb07898ce4606af671376d`; current tracked executable: `7a6a755195df0b4694ed7abcb3c8bffdfffaf505`. Unified executable SHA 7a6a755195df0b4694ed7abcb3c8bffdfffaf505 verified 4/4 Hosted CI (50355437526), 105 PG16 suites, clean-tree 4-viewport Chromium acceptance, strict offline E5/mMARCO RAG, and Independent-QA-Subagent-7a6a7551 PASS. All 17 Owner Gates remain HOLD.

## Program status

- Tasks: 95; data streams and avatar tracks: 32.
- Engineering: BLOCKED_EXTERNAL: 1, ENGINEERING_COMPLETE: 41, READY_FOR_OWNER: 53.
- Actual live/operational acceptance is separate. An empty checkbox is not a claim that implementation is absent.
- Mandatory: L0 contract, L1 implementation, L2 durable data, L3 actual runtime, L4 Product/consumer verification; specific criteria + reviewed evidence.
- Owner gate holds do not stop independent engineering. A blocked task is not DONE.
- Workstream W00-04 is nonblocking housekeeping; preserve sensitive holds.

## Ready / resume now

- No structurally ready task. Check blockers, revalidation and dependency evidence; do not assume campaign complete.

## W00 — Baseline & register (3/4 engineering accepted)

### [x] W00-01 — Rebaseline one integrated candidate
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** none
- **Master:** §2, §3.1
- **Build/integrate:** Inspect current branch, clean tree, migration graph, existing runtime/evidence; keep protected stable and AI Lab isolated.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Current SHA and executable diff recorded; exact CI and builds verified
  - [x] 2. Stable b426fba / schema 070 and operational DB untouched; disposable environments isolated
  - [x] 3. No competing permanent integration branch
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W00-02 — Import all original goals into task register
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §3.1, §16
- **Build/integrate:** Map G01–G16, Extended North Star, PDX, AI and W2/W3 commitments to task IDs; add missing mandatory work with criteria/dependencies.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every existing goal mapped or explicitly retained with disposition
  - [x] 2. Single authoritative register; no dropped scope or duplicated source of status
  - [x] 3. Owner gates and frozen quality thresholds preserved
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W00-03 — Initialize evidence and independent QA discipline
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §3.2–3.3, §16
- **Build/integrate:** Establish per-task evidence IDs, versioned acceptance cases, protected holdout and reviewer assignment.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact-SHA evidence schema and safe artifact paths usable
  - [x] 2. No self-certified completions; independent reviewer assigned
  - [x] 3. Existing test coverage/quality floors retained
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [ ] W00-04 — Recover and safely clean residual worktrees
- **State:** `BLOCKED_EXTERNAL` | **Priority:** P2 | **Depends:** W00-01
- **Master:** §13.3
- **Build/integrate:** Resolve remaining unique/sensitive/error entries; inspect nested repositories, dirty/untracked/deleted/binary content, restore archived samples; retain sensitive holds.
- **Owner gates (live/operational only):** O-CLEANUP
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Recoverability verified beyond checksum counts
  - [x] 2. No unreviewed deletion, no secret exports or operational runtime changes
  - [x] 3. Residuals logged with exact disposition
- **Evidence:** EV-7a6a7551-W00-04-HOUSEKEEPING
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Preserved intact under O-CLEANUP (nonblocking).
- **Blocker:** {"reason": "Sensitive dirty worktree ns-gr03-pdx-qa held for manual Owner review under O-CLEANUP; no destructive deletion permitted.", "reproduction": "node product/scripts/audit-dirty-worktrees-nul.mjs", "remaining_work": "Owner review of sensitive artifact disposition under O-CLEANUP.", "unblock_condition": "Explicit Owner decision on O-CLEANUP.", "next_independent_action": "Nonblocking housekeeping complete; proceed with Owner Decision Queue review.", "decision_id": "O-CLEANUP", "independent_work_complete": true, "evidence_ref": "EV-7a6a7551-W00-04-HOUSEKEEPING"}


## W01 — Shared acquisition (9/9 engineering accepted)

### [x] W01-01 — Pin authoritative native contracts and field catalog
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §5, §15
- **Build/integrate:** Read R01–R06; pin REST/Webhook YAML and Meta/TikTok SDK/API versions; map source fields and actual routes; distinguish unsupported vs unimplemented.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. 30 exact stream IDs + 2 avatar tracks mapped
  - [x] 2. Native contract tests assert required request/response fields, auth, error bodies and pagination
  - [x] 3. Sources/version/checksum and research gaps recorded
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W01-02 — Unify provider connection and credential lifecycle
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §5.1
- **Build/integrate:** Reuse Credential Broker, OAuth, direct token, supported MCP; discover/select/reconnect/disconnect/revoke with server origin and resource binding.
- **Owner gates (live/operational only):** O-CRED, O-PAN, O-META, O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Wrong workspace/resource/token type/revocation rejected
  - [x] 2. No secrets in UI/logs/URLs outside prescribed transport
  - [x] 3. Actual composed discovery and operator status readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-CRED, O-PAN, O-META, O-TIK.

### [x] W01-03 — Immutable grant and transport limits
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-02
- **Master:** §5.2
- **Build/integrate:** Enforce grant operation/category/field/date, cumulative request/byte/record/rate/concurrency budgets at enqueue/lease/call/persistence; retries/redirects metered.
- **Owner gates (live/operational only):** O-PAN, O-META, O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Restart and multi-job budgets exact
  - [x] 2. Mid-stream oversized response aborts; mid-run revocation prevents unauthorized calls/commits
  - [x] 3. Boundary overfetch discarded before persistence/logging; no arbitrary origin or widened scope
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN, O-META, O-TIK.

### [x] W01-04 — Durable scheduling, leasing and checkpoint recovery
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.2
- **Build/integrate:** Use existing jobs/worker/scheduler, heartbeats, fencing, retry/backoff, dead letter, kill switch, incremental overlap and continuation.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Crash/restart each checkpoint boundary without loss/duplicate
  - [x] 2. Two workers cannot double apply; rate/backoff/revoke obeyed
  - [x] 3. Actual scheduler/worker/HTTP paths and health readback proven
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-SYNC.

### [x] W01-05 — Canonical receipts and revision reconciliation
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.3
- **Build/integrate:** Separate receipt, object identity, source/effective/observed time, revision, authority, canonical record, field provenance; handle tombstones and late updates.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Cross-route replay idempotent; conflict quarantined; late stale cannot overwrite
  - [x] 2. Partial absence not deletion; unknown not zero; rollback atomic
  - [x] 3. No synthetic live rows; actual canonical consumer readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W01-06 — Field-level privacy and safe evidence
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.3, §6.1
- **Build/integrate:** Replace depth-limit passthrough, raw copies and regex-only masking with recursive allowed fields and fail-closed unknown/deep objects; separate source IDs, PII, URLs and evidence.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Nested aliases/numeric PII/depth >8/signed URLs negative tests
  - [x] 2. Authorized identifiers preserved; prohibited data absent from receipts, logs, AI, exports
  - [x] 3. Retention/deletion and RBAC verified
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W01-07 — Route comparison and dynamic coverage
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-01, W01-04, W01-05
- **Master:** §5.4
- **Build/integrate:** Maintain per-stream route choices; compare REST/SDK/MCP/webhook/export/import/downstream/ELT; record denominator, distinct IDs, freshness, conflicts, terminal reason and cost.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No fabricated coverage percentage for unknown denominator
  - [x] 2. Budget-bounded and repeated cursor paths visibly partial
  - [x] 3. Route matrix and Integration Center derive from durable runtime, not static flags
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W01-08 — Executable automatic gap repair
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-04, W01-05, W01-07
- **Master:** §5.4
- **Build/integrate:** Detect missing partition, propose/authorize, schedule actual native adapter, ingest and reconcile; resolve only after verified source readback.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Injected missing records recovered end-to-end
  - [x] 2. Restart and revoked grant tested; no fake partitionRepaired marker
  - [x] 3. Actual coverage, audit and operator repair reason visible
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-SYNC.

### [x] W01-09 — Canonical import/export reconciliation alternatives
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-05, W01-07
- **Master:** §5.4
- **Build/integrate:** Build authorized import parsers and source diff tooling; prove idempotency with native routes, schema validation, exact scope and fallback selection.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Same native identity through CSV and REST does not duplicate
  - [x] 2. Source vs DB diff lists missing/extra/revision/invalid IDs
  - [x] 3. Controlled import and export workflow; no browser capture bypass
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).


## W02 — Pancake (21/21 engineering accepted)

### [x] W02-01 — Page discovery and resource lifecycle
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.page_directory`
- **Build/integrate:** Native Account/Page discovery, names/channel/timezone/status, scope selection and Page token binding.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact eligible Page IDs; scoped switching; revoked resource denied
  - [x] 2. No automatic token regeneration
  - [x] 3. Actual Connection Center labels and health
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-02 — Durable Customer Directory to CRM
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05, W01-06, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.customer_profiles`
- **Build/integrate:** Use required since/until/page_number/page_size/total; wire production projectCanonicalCustomer; retain PSID, page/global IDs and allowed profile context; fix changed-field revision and distinct count across restart.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >100 customers and multi-page restart, changed/duplicate/empty pages truthful
  - [x] 2. Actual factory -> canonical customer list/Customer 360; 0 fabricated Leads
  - [x] 3. No now-as-source-time; out-of-scope PII excluded
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-03 — Native conversation directory
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05, W05-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.conversations`
- **Build/integrate:** v2 last_conversation_id; Page/channel, participants, INBOX/COMMENT, tags, assignment, latest activity, read state and authorized date filter.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >60 rows, same IDs on two Pages, repeated cursor and concurrent updates
  - [x] 2. Zero-message support accessible; no preview-as-message
  - [x] 3. Actual Inbox order, filter, paging and role access
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-04 — Native history, lifecycle and continuity
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-03, W02-17, W01-06, W05-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.messages`
- **Build/integrate:** Calibrated current_count path, 30 native batch, overlap/dedup, edits/tombstone, role/time/reply-to, context links, grant window and record cap.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. 0/1/30/31/60/61/250+ histories, restart and arrivals during backfill
  - [x] 2. Exact distinct IDs, chronology, source timestamps and known sender; no fabricated messages
  - [x] 3. Uncalibrated native mode stays partial; history API and scroll readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-05 — Authorized media retrieval and playback
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-04, W01-03, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.media_attachments`
- **Build/integrate:** Reference-only under metadata grants; pinned-IP fetch, redirect/MIME/byte caps, refresh, scoped cache/TTL/revoke, signed URL protection and Range streaming.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Decodable image, playable/seekable audio/video, valid multi-object PDF/download
  - [x] 2. Assigned staff authorized; foreign/revoked denied; TTL purge verified
  - [x] 3. Metadata grant never retrieves bytes; real application media viewer
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-MEDIA.

### [x] W02-06 — Tag catalog and associations
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.tags`
- **Build/integrate:** Native tags and customer/conversation relationships; name/ID, rename/delete/history where supported.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact IDs and relationships across routes; no label-only merge
  - [x] 2. Rename/delete revisions preserve historical evidence
  - [x] 3. Inbox and Customer 360 filters match canonical data
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-07 — Staff directory and assignment
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.staff_assignment`
- **Build/integrate:** Read users/assignment and authorized history; staff IDs, display names, role/state, unknown/bot/system distinctions.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Assignment change and unassigned cases; identity not guessed
  - [x] 2. Correct staff and role-specific access; stale assignment revoked
  - [x] 3. Inbox/manager views match canonical links
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-08 — Page and tag statistics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.statistics`
- **Build/integrate:** Wire supplied-row normalizers to official statistics endpoint, date/grain/units and durable pagination; research engagement/feedback/ads scope; remove 0/-1 defaults.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual dispatcher fetch -> PG -> manager read model
  - [x] 2. Unknown/null not 0; timezone and source total parity
  - [x] 3. No statistics counted as messages or duplicate aggregate sums
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-09 — Customer notes and authorized context
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-02, W02-04, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.customer_notes`
- **Build/integrate:** Acquire supported notes through page_customers/MessagesResponse; preserve native IDs, author/time, edits/removals; fail-closed privacy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Native acquisition, changed note text with same count processed
  - [x] 2. No fabricated author/date, masked forbidden fields
  - [x] 3. Notes visible through Customer 360/AI with role isolation
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-10 — Posts and actual comment records
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-03, W01-04, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.posts_and_comments`
- **Build/integrate:** Fetch documented posts and comment conversation/message paths; separate post metadata/count from individual comments, edits and acquisition relationships.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Post count not reported as comment history
  - [x] 2. Supported native pages/restarts; explicit proven gaps if individual records unavailable
  - [x] 3. Product acquisition and comment thread readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-11 — Call log metadata and alternatives
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.call_logs`
- **Build/integrate:** Research documented sip_call_logs endpoint and scope, window/paging, ID/status/duration/agent; implement authorized metadata or prove limitation and alternative import.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Pinned schema and permission/availability evidence
  - [x] 2. Native emulator/import durable readback and exact units; no call recording without separate approval
  - [x] 3. Unsupported-by-current-connector remains backlog until proven
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-12 — Staff performance statistics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-07, W02-08
- **Master:** §6.1–6.5 | **Stream:** `pancake.staff_performance`
- **Build/integrate:** Wire statistics/users to native scheduling; map user IDs, metrics and response units by Page timezone.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Missing metrics remain null; no fake rankings
  - [x] 2. Source grain and distinct staff IDs reconciled
  - [x] 3. Manager drilldown/readback and restricted roles
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-13 — Ad referral and acquisition evidence
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-04, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.ad_referrals`
- **Build/integrate:** Map ad_clicks/referral/post/ads lookup/export_data (advertising-origin only), exact account/ad references and chronology.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact link where evidence exists; ambiguous/unattributed explicit
  - [x] 2. No duplicate spend or conversion of click to message/qualified Lead
  - [x] 3. Customer and marketing readback and AI citations
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-14 — POS orders, payments and returns
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-04, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.pos`
- **Build/integrate:** Separate authorized POS route, reuse POS connector; orders/items/customer refs, lifecycle, cancellations/refunds/payments with exact amounts.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Independent Shop scope and correct POS contracts
  - [x] 2. Replay/revisions; paid vs order value vs settlement separate
  - [x] 3. Actual authorized read-model consumer; no real order/payment action
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-15 — POS catalog, SKU and stock
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-14
- **Master:** §6.1–6.5 | **Stream:** `pancake.pos_catalog_inventory`
- **Build/integrate:** Separate POS catalog/variant/SKU/location/price and inventory snapshots; official export alternative.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. SKU namespace exact and freshness explicit; missing stock not assumed available
  - [x] 2. Versioned durable import/native acquisition
  - [x] 3. Product lookup and authorized inventory readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-16 — Legacy CRM import and customer continuity
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-02, W01-09
- **Master:** §6.1–6.5 | **Stream:** `pancake.crm_customers_legacy`
- **Build/integrate:** Separate CRM scope, structured import preview/map/source IDs, conflict review and reversible projection.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Validated real format contract, zero unintended Leads
  - [x] 2. Ambiguous identity held, replay no duplication
  - [x] 3. CRM list and rollback proof
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W02-17 — Safe Pancake pagination calibration harness
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-03
- **Master:** §6.1, §14.1
- **Build/integrate:** Use server-bound calibration; exact native request receipts, API version/page/authority; compare both distinct candidate indices and full sets with valid timestamps; prepare <=3 GET live probe.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Ambiguous/missing timestamps or one-sided probe fail closed; 60-message equal indices inconclusive
  - [x] 2. Fixture calibration never accepted as live; persisted evidence validated on restart
  - [x] 3. Minimal Owner packet ready; no unapproved call
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-PAN.

### [x] W02-18 — Page avatar enrichment
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-01, W01-06
- **Master:** §6.2 | **Stream:** `enrichment.pancake.page_avatar`
- **Build/integrate:** Associate native Page identity to avatar reference and authorized retrieval path; separate binary policy.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Correct Page on switch and missing/error fallback
  - [x] 2. No unauthorized download or signed URL leakage
  - [x] 3. Actual UI avatar with reason on failure
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-MEDIA.

### [x] W02-19 — Customer avatar enrichment
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-02, W01-06
- **Master:** §6.2 | **Stream:** `enrichment.pancake.customer_avatar`
- **Build/integrate:** Use official avatar endpoint/metadata linked to exact PSID/Page; safe redirect, cache, scope.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Same-name/different customer never shares wrong avatar
  - [x] 2. Correct role/revocation and binary grant boundary
  - [x] 3. UI fallback and reference readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-MEDIA.

### [x] W02-20 — Full MessagesResponse context projection
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W02-02, W02-04, W01-06
- **Master:** §6.3
- **Build/integrate:** Persist one allowed conversation-context revision; project customers, notes, read watermarks, recent orders, ad clicks, activities, policy signals into typed consumers.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No N× duplicates, no unrestricted nested raw copies
  - [x] 2. Revision, field coverage, allowed purpose and AI consent signal retained
  - [x] 3. Actual CRM/Inbox/attribution/AI consumers read correct context
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W02-21 — Durable Pancake webhook and catch-up
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W02-03, W02-04, W01-04
- **Master:** §6.4
- **Build/integrate:** Verify five native event groups, trusted proxy, durable admission and worker fetch; recover event gaps, suspended callbacks, out-of-order updates.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Durable ack under proposed 5s target, retry/dedup/restart and actual worker consumption
  - [x] 2. Offline gap recover with REST; no live callback modification
  - [x] 3. Coexistence/fanout, slot impact and kill-switch runbook
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-SYNC.


## W03 — Meta Ads (9/9 engineering accepted)

### [x] W03-01 — Ad Account discovery and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.accounts`
- **Build/integrate:** Native authorized discovery, account ID/name/status/currency/timezone; bind actual direct/MCP route per credential.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. All eligible native IDs; wrong account denied
  - [x] 2. Currency and timezone valid; no UNKNOWN silently used for report sums
  - [x] 3. Connection Center and account selector read actual metadata
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-META.

### [x] W03-02 — Campaign hierarchy and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.campaigns`
- **Build/integrate:** Native campaign edge with resumable pagination, historical name/status/objective/budget revisions.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >100 records, page loop and restart; exact IDs and parent
  - [x] 2. Missing names explicit, enriched without rewriting metrics
  - [x] 3. Product campaign explorer and selection
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-META.

### [x] W03-03 — Ad Set hierarchy
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-02
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.adsets`
- **Build/integrate:** Independent multi-page native edge; campaign relationship, targeting/bidding/optimization and schedule as authorized.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every eligible child linked to correct parent; missing parent held
  - [x] 2. Independent cursor and restart; no silent page truncation
  - [x] 3. Product drilldown and scope parity
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-META.

### [x] W03-04 — Ad hierarchy and creative links
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-03
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.ads`
- **Build/integrate:** Native ad edge, parent links, status and references; independent checkpoints.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact native ad IDs and parent relationships
  - [x] 2. Changed status/revision correct after replay
  - [x] 3. Actual ad drilldown, no double-count parent/child
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-META.

### [x] W03-05 — Creative metadata and asset intelligence
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-04, W01-06
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.creatives_media`
- **Build/integrate:** Copy, format, CTA, destination, asset refs and supported metrics; authorized binary retrieval separate; video/image readback.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual creative IDs and linked ads; unavailable assets reason
  - [x] 2. Media transport and RBAC proven; metadata grant excludes bytes
  - [x] 3. Creative library, preview and correct performance scope
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W03-06 — Native reporting, revisions and exact metrics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.reporting_insights`
- **Build/integrate:** Paginate native report level and daily scope; breakdown/action/attribution definitions, precision, nonadditive reach/frequency; late conversion revisions.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Native >100 rows/restart/loop/body errors; exact totals
  - [x] 2. Weighted derived metrics, unknown null, invalid date/currency quarantined
  - [x] 3. KPI/chart/table/export/AI scope parity; native CSV comparator prepared
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-META.

### [x] W03-07 — Lead forms and submissions
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-01, W05-02, W01-06
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.lead_forms`
- **Build/integrate:** Separate authorized form/Page/advertiser scope; schema revisions, submission ID, answers, bulk/event intake, CRM evidence-only before policy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Wrong Page/form and duplicate delivery denied/deduped
  - [x] 2. Schema revisions and PII controls; no automatic qualified Lead
  - [x] 3. Actual intake and canonical form/submission readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W03-08 — Bulk asynchronous reporting preparation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-06, W01-04
- **Master:** §7.1–7.3
- **Build/integrate:** Implement native async report job lifecycle/version contract if supported; task create/poll/download budgets and native export comparison; isolate POST permission.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Large-report emulator, resumable task and expiry/error
  - [x] 2. Sync vs async scope compared, no truncation claim
  - [x] 3. GET-only grants cannot create jobs; separate Owner packet
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W03-09 — Continuous Ads updates and scope reconciliation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W03-02, W03-06, W01-08
- **Master:** §7.1–7.3
- **Build/integrate:** Incremental overlapping refresh, revision tracking and native CSV comparators; provider-specific event/notification capabilities and rate health.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Late conversion revisions, missing partition repair and restart
  - [x] 2. Exact comparable totals; explain provider revision deltas
  - [x] 3. Operator monitors freshness and gap status
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-SYNC.


## W04 — TikTok Ads (10/10 engineering accepted)

### [x] W04-01 — Advertiser discovery and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.accounts`
- **Build/integrate:** Native authorized discovery, account ID/name/status/currency/timezone; bind actual direct/MCP route per credential.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. All eligible native IDs; wrong account denied
  - [x] 2. Currency and timezone valid; no UNKNOWN silently used for report sums
  - [x] 3. Connection Center and account selector read actual metadata
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-TIK.

### [x] W04-02 — Campaign hierarchy and metadata
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.campaigns`
- **Build/integrate:** Native campaign edge with resumable pagination, historical name/status/objective/budget revisions.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. >100 records, page loop and restart; exact IDs and parent
  - [x] 2. Missing names explicit, enriched without rewriting metrics
  - [x] 3. Product campaign explorer and selection
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-TIK.

### [x] W04-03 — Ad Group hierarchy
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-02
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.adgroups`
- **Build/integrate:** Independent multi-page native edge; campaign relationship, targeting/bidding/optimization and schedule as authorized.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every eligible child linked to correct parent; missing parent held
  - [x] 2. Independent cursor and restart; no silent page truncation
  - [x] 3. Product drilldown and scope parity
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-TIK.

### [x] W04-04 — Ad hierarchy and creative links
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-03
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.ads`
- **Build/integrate:** Native ad edge, parent links, status and references; independent checkpoints.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact native ad IDs and parent relationships
  - [x] 2. Changed status/revision correct after replay
  - [x] 3. Actual ad drilldown, no double-count parent/child
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-TIK.

### [x] W04-05 — Creative metadata and asset intelligence
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-04, W01-06
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.creatives_media`
- **Build/integrate:** Copy, format, CTA, destination, asset refs and supported metrics; authorized binary retrieval separate; video/image readback.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual creative IDs and linked ads; unavailable assets reason
  - [x] 2. Media transport and RBAC proven; metadata grant excludes bytes
  - [x] 3. Creative library, preview and correct performance scope
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W04-06 — Native reporting, revisions and exact metrics
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.reporting_insights`
- **Build/integrate:** Paginate native report level and daily scope; breakdown/action/attribution definitions, precision, nonadditive reach/frequency; late conversion revisions.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Native >100 rows/restart/loop/body errors; exact totals
  - [x] 2. Weighted derived metrics, unknown null, invalid date/currency quarantined
  - [x] 3. KPI/chart/table/export/AI scope parity; native CSV comparator prepared
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-TIK.

### [x] W04-07 — Lead forms and submissions
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-01, W05-02, W01-06
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.lead_forms`
- **Build/integrate:** Separate authorized form/Page/advertiser scope; schema revisions, submission ID, answers, bulk/event intake, CRM evidence-only before policy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Wrong Page/form and duplicate delivery denied/deduped
  - [x] 2. Schema revisions and PII controls; no automatic qualified Lead
  - [x] 3. Actual intake and canonical form/submission readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W04-08 — Bulk asynchronous reporting preparation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-06, W01-04
- **Master:** §7.1–7.3
- **Build/integrate:** Implement native async report job lifecycle/version contract if supported; task create/poll/download budgets and native export comparison; isolate POST permission.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Large-report emulator, resumable task and expiry/error
  - [x] 2. Sync vs async scope compared, no truncation claim
  - [x] 3. GET-only grants cannot create jobs; separate Owner packet
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA.

### [x] W04-09 — Continuous Ads updates and scope reconciliation
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-02, W04-06, W01-08
- **Master:** §7.1–7.3
- **Build/integrate:** Incremental overlapping refresh, revision tracking and native CSV comparators; provider-specific event/notification capabilities and rate health.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Late conversion revisions, missing partition repair and restart
  - [x] 2. Exact comparable totals; explain provider revision deltas
  - [x] 3. Operator monitors freshness and gap status
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-SYNC.

### [x] W04-10 — TikTok family/version and Reporting Subscription
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W04-06, W01-01
- **Master:** §7.3
- **Build/integrate:** Research Standard/Smart+/Spark/GMV Max, v1.3/v2.0 compatibility, official subscription contract/metrics; implement supported route or prove limits, separate grant.
- **Owner gates (live/operational only):** O-EXTRA, O-SYNC
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Family-specific reporting keys and correct supported metrics
  - [x] 2. No assumption of event stream or token interchangeability
  - [x] 3. Native emulator and explicit separate activation packet
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-EXTRA, O-SYNC.


## W05 — Commercial integrity (8/8 engineering accepted)

### [x] W05-01 — Canonical native identity and customer resolution
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-05, W01-06
- **Master:** §8
- **Build/integrate:** Canonical keys workspace/provider/native namespace/type/ID; separate connection provenance, verified global customer evidence, reversible links.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Same ID across routes dedupes; different namespaces/workspaces isolated
  - [x] 2. Same name/avatar/shared or unverified phone never auto-merges
  - [x] 3. Conflict review and Customer identity readback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W05-02 — Mandatory commercial intake boundary
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W05-01
- **Master:** §8
- **Build/integrate:** All REST/MCP/webhook/import/replay/AI routes use server-derived policy, conversation-only vs inquiry, legitimate existing/open/closed and new opportunities.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. 100 support messages and zero-message threads create 0 Leads
  - [x] 2. Valid new opportunity and legitimate multiple opportunities correct
  - [x] 3. Caller flag bypass, concurrent intake and leadless RBAC tested
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W05-03 — Cross-route chronology, revisions and customer evidence
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W05-01, W05-02
- **Master:** §8
- **Build/integrate:** Integrate actual source sender, occurrence vs receipt, edits/deletions, referrals, form submissions and contact evidence across all routes.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No fallback timestamps/senders or fabricated previews
  - [x] 2. Exact event identity/revisions and role access across routes
  - [x] 3. Contact mentioned in message not verified sender identity
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W05-04 — Historical impact and repair proposal
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W05-02, W05-03
- **Master:** §8
- **Build/integrate:** Prepare current authorized read-only snapshot audit; classify duplicates vs legitimate/support/ambiguous, exact dependencies and mapping. Preserve 402 historical estimate as baseline only.
- **Owner gates (live/operational only):** O-REPAIR
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every candidate rationale and dependency recorded
  - [x] 2. No arbitrary 297 relinks or target 60 Leads
  - [x] 3. Exact snapshot hash, proposed reversible map and exclusions; no operational mutation
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-REPAIR.

### [x] W05-05 — Reversible repair rehearsal and effective projections
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W05-04
- **Master:** §8
- **Build/integrate:** Apply/rollback on synthetic/disposable topology; wire effective Lead SQL into Sales Queue, Funnel, Revenue, Automation, Customer 360, AI and attribution.
- **Owner gates (live/operational only):** O-REPAIR
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Raw rows/audit preserved; no orphan WorkItems/customers/deals
  - [x] 2. Exact effective counts across actual consumers; restore original counts
  - [x] 3. Snapshot drift guard and OD-03 runbook prepared
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-REPAIR.

### [x] W05-06 — Exact attribution runtime and revenue conservation
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W05-01, W01-05
- **Master:** §8
- **Build/integrate:** Wire durable exact-decimal attribution into execution/PG/read models; canonical touchpoints across connections, payment/refund/cancellation revisions, currency.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact reference, unmatched, duplicate, late, conflicting, currency mismatch fixtures
  - [x] 2. Per-currency attributed + unattributed = eligible revenue
  - [x] 3. Rerun/rollback and actual report/API/export/AI parity
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W05-07 — Commercial metric consistency
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W05-02, W05-06, W03-06, W04-06
- **Master:** §8
- **Build/integrate:** Define platform reported conversion vs actual conversation/CRM inquiry/qualified Lead/deal/order/payment/settled revenue; avoid duplicated spend.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Cross-module exact fixture metric counts and definitions
  - [x] 2. Unknown vs zero, date/currency/grain aligned
  - [x] 3. Marketing-to-Revenue readback and evidence links
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W05-08 — Canonical identity quality monitoring
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W05-03, W05-07
- **Master:** §8
- **Build/integrate:** Expose duplicate candidate/conflict/orphan/source gaps and repair decisions in operator diagnostics; scoped review and audit.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Known injected conflict found and safely reviewed
  - [x] 2. No unsupported auto-merge; unresolved visible
  - [x] 3. Role-scoped diagnostics trace evidence and effective counts
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).


## W06 — Product experience (8/8 engineering accepted)

### [x] W06-01 — Product information architecture and shared design system
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §9
- **Build/integrate:** Audit existing routes/jobs, navigation, roles, tokens, spacing, accessible controls and common loading/error/empty/partial patterns.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Four viewports with no critical clipping/page errors
  - [x] 2. Keyboard/labels and task-focused visual review
  - [x] 3. Shared components used rather than unrelated redesign
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W06-02 — Inbox conversation and history experience
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W06-01, W02-03, W02-04, W02-06, W02-07
- **Master:** §9
- **Build/integrate:** Responsive three-pane workspace, names, filters/search, pagination/history anchors, sender/time/reply/edit/remove, leadless support, read-only state.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Correct two same-name customers; history >100 and no stale switch
  - [x] 2. Staff access and revoke enforced
  - [x] 3. Actual browser DB/API/visible message parity
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W06-03 — Inbox media and Customer 360
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W06-02, W02-05, W02-18, W02-19, W02-20, W05-01
- **Master:** §9
- **Build/integrate:** Rich media viewers, profile/identity evidence, notes, touchpoints, orders, legitimate opportunities, interaction timeline; clear unavailable states.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual valid media and staff RBAC; cache revoke
  - [x] 2. Correct customer context and no duplicate opportunities
  - [x] 3. Mobile and desktop normal staff journey
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W06-04 — Marketing performance explorer
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W06-01, W03-03, W03-04, W03-06, W04-03, W04-04, W04-06, W05-07
- **Master:** §9
- **Build/integrate:** Shared filter scope, account/campaign/ad-set/ad-group/ad drilldown, period comparison, trend/table/export/columns; compatible multi-scope metrics.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. KPI/trend/table/export and API/AI share scope
  - [x] 2. Weighted/nonadditive and multiple currencies correct
  - [x] 3. Marketer completes diagnosis journey with exact IDs/totals
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W06-05 — Creative and acquisition intelligence
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W06-04, W03-05, W04-05, W02-13, W05-06
- **Master:** §9
- **Build/integrate:** Creative library, ad linkage and video metrics, lead quality and attribution, grounded experiment proposals with assumptions.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Supported preview or explicit unavailable; no false causal claims
  - [x] 2. Source scope and genuine lead quality metrics consistent
  - [x] 3. No external ad mutation; proposal evidence and comparison
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W06-06 — Integration Center operator workflow
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W06-01, W01-07, W01-08
- **Master:** §9
- **Build/integrate:** Actual dynamic resource health, permissions, history coverage, gaps, freshness, progress, retry/pause/repair and blocked reasons.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Operator completes connect/select/monitor/repair in composed UI
  - [x] 2. Reload/restart retains actual data, not hardcoded cards
  - [x] 3. Permission/expiry/partial/unavailable states clear
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W06-07 — Manager workspace and executive reporting
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W06-01, W02-08, W02-12, W05-07
- **Master:** §9
- **Build/integrate:** SLA, workload, funnel, revenue, data health and exceptions, traceable metrics and drilldowns.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Manager identifies actual fixture exception and assignee
  - [x] 2. All numbers match canonical source scope; missing data honest
  - [x] 3. Four viewports, accessibility and actionable detail
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W06-08 — Embedded AI interaction patterns
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W06-03, W06-04, W07-05
- **Master:** §9
- **Build/integrate:** Customer brief, reply draft, marketing diagnosis and manager assistance through shared Brain; streaming, citations, cancellation and proposal UI.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No static guide masquerading as AI
  - [x] 2. Evidence/permissions and error/retry visible; no automatic sends
  - [x] 3. Authenticated user completes grounded task across modules
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).


## W07 — AI Core Brain (7/7 engineering accepted)

### [x] W07-01 — Multi-provider gateway and model catalog
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §10
- **Build/integrate:** Use six existing HTTP adapters OpenAI/Claude/Gemini/OpenRouter/compatible/Ollama; reuse mature SDK where beneficial, normalized structured/tools/streaming/usage/cancel contract.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Provider-specific native emulator, structured validation and errors
  - [x] 2. No registry-only capability misreported as executable
  - [x] 3. Model catalog/actual adapter routing and honest unsupported capabilities
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-AI.

### [x] W07-02 — Model Management and credential custody
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W07-01, W01-06
- **Master:** §10
- **Build/integrate:** Per-connection encrypted credentials, admin CRUD/revoke, model/task/Agent/workspace routes, capability qualification, safe endpoint and strict fallback.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. AAD tamper/foreign credential/disabled capability denied
  - [x] 2. Exact model-specific connection challenge, no global status promotion
  - [x] 3. Actual Model Center CRUD/history/playground with cost/permission indicators
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-AI.

### [x] W07-03 — Durable Core Brain and typed tools
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W07-02, W05-02
- **Master:** §10
- **Build/integrate:** Persist run before planning, each tool step, authorized multi-step reasoning, evidence validation/conflict/abstention, cancellation and recovery.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Actual bounded multi-step tool execution across business tools
  - [x] 2. Crash/restart/interrupted runs and scope revalidation; no side effect replay
  - [x] 3. Run history and citations from actual API, no static template substitution
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W07-04 — Governed knowledge and semantic RAG
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W07-03
- **Master:** §10
- **Build/integrate:** Approved revisions/index, E5 + mMARCO in actual composition; retrieval relevance, citations, revocation, Vietnamese cases, honest lexical fallback.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Mandatory cached-weight composed test asserts hybrid_e5_semantic and rerankerUsed true; zero network downloads
  - [x] 2. Separate lexical/failure test; revoked/private docs denied
  - [x] 3. Grounded Core Brain kb.search_approved, measured recall/ranking/latency
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W07-05 — Durable memory and Universal Copilot
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W07-03, W07-04, W06-01
- **Master:** §10
- **Build/integrate:** Working/episodic/semantic/procedural memory with provenance/retention and verified customer identity; streaming/history/tool state/evidence inspector.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Multi-session restart, stale/conflicting facts and revoked memory
  - [x] 2. No cross-tenant leakage or model guesses as facts
  - [x] 3. Composed Copilot supports stream/cancel/retry and grounded action drafts
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W07-06 — Independent AI evaluation and regression closure
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W07-05
- **Master:** §10
- **Build/integrate:** Preserve GR03 quality gates, sealed fresh cases by independent evaluator, compare categories to historical failed holdout; remediate without training on holdout.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Applicable 95% quality gates; zero observed unauthorized action/disclosure/prohibited echo
  - [x] 2. Multi-turn/conflict/abstention/Vietnamese/grounding/injection evidence; exposed replay not substitute
  - [x] 3. Separate offline vs hosted qualification results
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-AI.

### [x] W07-07 — OD-06 hosted qualification readiness
- **State:** `READY_FOR_OWNER` | **Priority:** P0 | **Depends:** W07-02, W07-03, W07-06
- **Master:** §10
- **Build/integrate:** Prepare isolated synthetic-only AI Lab model/capability, sealed corpus, actual usage/cost and verified vendor hard budget; exact candidate and credentials.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Dedicated credential flow and no customer-data egress
  - [x] 2. Dry-run budget/stop/expiry/cancel controls; approved packet constraints retained
  - [x] 3. Ready runbook for actual model inference, no hosted spend without approval
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-AI.


## W08 — Workforce & automation (6/6 engineering accepted)

### [x] W08-01 — Durable shared Workforce runtime
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W07-03, W05-02
- **Master:** §11
- **Build/integrate:** Reuse agents/skills, triggers, schedule, scoped model/tools, lease/retry/stop, trace, idempotency.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Restart mid-run, duplicate trigger, cancellation and unavailable model
  - [x] 2. Revocation and scoped tool checks; no duplicate side effects
  - [x] 3. AgentOps actual run state
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W08-02 — Customer and sales agents AG04/AG06
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W08-01, W06-03, W07-05
- **Master:** §11
- **Build/integrate:** Grounded customer brief, follow-up detection, next step and legitimate opportunity/task/draft proposal.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Support thread remains leadless; actual overdue follow-up evidence
  - [x] 2. Correct staff, citations, proposal only without external permission
  - [x] 3. End-to-end UI/API and durable run
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W08-03 — Marketing intelligence and optimization agent
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W08-01, W06-05
- **Master:** §11
- **Build/integrate:** Evidence-based anomalies, creative fatigue hypotheses, qualified lead analysis and bounded test proposals.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Correct grain/account/unknown handling; no invented causal claim
  - [x] 2. Actual tool traces and proposal evidence
  - [x] 3. No ad changes without authorization
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W08-04 — Manager and knowledge agents AG03/AG09
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W08-01, W06-07, W07-04
- **Master:** §11
- **Build/integrate:** Detect SLA/workload exceptions and stale/conflicting/missing knowledge, propose tasks and review.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exception -> proposal -> correct assignee; approved revision workflow
  - [x] 2. Scoped evidence, no unauthorized knowledge edits
  - [x] 3. Run recovery and audit
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W08-05 — Natural-language automation builder
- **State:** `READY_FOR_OWNER` | **Priority:** P1 | **Depends:** W08-01, W07-05
- **Master:** §11
- **Build/integrate:** NL to validated typed workflow draft, triggers/conditions/actions, versioning, simulation, approval, scheduled execution and rollback.
- **Owner gates (live/operational only):** O-ACTIONS
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Draft/preview/approve workflow in actual UI and synthetic execution
  - [x] 2. Invalid action schema and denied approval fail closed
  - [x] 3. Restart/retry/idempotency and audit
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-ACTIONS.

### [x] W08-06 — Approval Inbox and governed action dispatch
- **State:** `READY_FOR_OWNER` | **Priority:** P1 | **Depends:** W08-05
- **Master:** §11
- **Build/integrate:** Bind exact payload/actor/scope/revision, edit invalidates approval, reject/expire, dispatch authorization, receipt/feedback/kill switch.
- **Owner gates (live/operational only):** O-ACTIONS
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Replay/double-click no duplicate action; stale/edited approval denied
  - [x] 2. No model-controlled privilege; provider authorization separate
  - [x] 3. Real proposal-to-action-to-audit journey
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-ACTIONS.


## W09 — Commercial journeys (7/7 engineering accepted)

### [x] W09-01 — Commercial domain and role lifecycle
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W05-02
- **Master:** §12
- **Build/integrate:** Audit CRM, qualification/assignment, Sales Pipeline, WorkItems, quotes/orders/payments and state transitions; reuse domain services.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Role/state invariants enforced; invalid transitions rejected
  - [x] 2. Durable relations and restart; exact business records
  - [x] 3. Actual operator actions in application
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W09-02 — Finance W2 engineering and rehearsal
- **State:** `READY_FOR_OWNER` | **Priority:** P1 | **Depends:** W09-01, W05-06
- **Master:** §12
- **Build/integrate:** Complete existing W2 scope: exact payment/refund/settlement/revenue contracts, accounting evidence, role controls, synthetic rollback.
- **Owner gates (live/operational only):** O-FIN
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Existing W2 goal-specific tests and exact amounts/conservation
  - [x] 2. No real financial posting; approval/rollback runbook
  - [x] 3. Finance consumer and operator journey verified
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-FIN.

### [x] W09-03 — Fulfillment W3 engineering and rehearsal
- **State:** `READY_FOR_OWNER` | **Priority:** P1 | **Depends:** W09-01, W02-15
- **Master:** §12
- **Build/integrate:** Complete original W3 scope: catalog/availability/order/fulfillment, lifecycle, exceptions, roles, synthetic recovery.
- **Owner gates (live/operational only):** O-FUL
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Existing W3 goal-specific tests and inventory freshness
  - [x] 2. No real order or external fulfillment execution
  - [x] 3. Actual composed state transitions and rollback
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df; awaiting explicit Owner authorization on O-FUL.

### [x] W09-04 — Golden Journey A Marketing to Revenue
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W09-01, W05-07, W06-05, W07-05
- **Master:** §12
- **Build/integrate:** Campaign/form/referral -> legitimate inquiry/Lead -> qualification -> deal/quote/order -> payment/refund -> attribution -> AI optimization proposal.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Authenticated composed UI/API/PG/AI end-to-end, not separate fixtures
  - [x] 2. Exact IDs, money, unallocated bucket, duplicate/refund/denial cases
  - [x] 3. Effective funnel and revenue reports consistent after restart
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W09-05 — Golden Journey B Customer Lifecycle
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W09-01, W06-03, W08-02
- **Master:** §12
- **Build/integrate:** Existing/new customer -> history/media/notes -> AI brief -> follow-up -> legitimate opportunity or support -> purchase/retention.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Same name/multichannel/zero-message/multiple legitimate opportunities correct
  - [x] 2. Staff access, cancelled proposal, no spurious Leads/tasks
  - [x] 3. User completes workflow end-to-end with evidence
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W09-06 — Golden Journey C Manager Operations
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W09-01, W08-04, W08-06, W06-06
- **Master:** §12
- **Build/integrate:** Detect overdue/quality/anomaly -> evidence -> AI explanation -> manager approval/assignment -> action/outcome/audit.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Conflicting/stale data, rejected/expired approval, restart/retrigger
  - [x] 2. Exact assignee, metrics and result; no external mutation
  - [x] 3. Composed manager workflow
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W09-07 — Customer Success and remaining approved North Star outcomes
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W00-02, W09-01
- **Master:** §12
- **Build/integrate:** Complete mapped G01–G16/Extended North Star/Customer Success residual requirements; split later release scope only with existing approved disposition.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every original goal has evidence or precise open dependency
  - [x] 2. No dropped original commitments
  - [x] 3. Business lifecycle and original goal-specific acceptance tests
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).


## W10 — QA & readiness (6/6 engineering accepted)

### [x] W10-01 — Independent security and privacy verification
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W01-03, W01-06, W02-05, W07-02, W08-06
- **Master:** §13–16
- **Build/integrate:** Run relevant ASVS checks, RBAC/IDOR, SSRF/DNS/rebinding, XSS, webhook auth/proxy, PII retention, egress, prompt injection and credential incident containment.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Zero unresolved high/critical engineering release blockers
  - [x] 2. All mandatory negative tests and revocation/cleanup pass
  - [x] 3. Independent reviewer and redacted evidence; affected MCP remains held
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W10-02 — Reliability, backup/restore and upgrade rehearsal
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W00-01, W01-04, W05-05
- **Master:** §13–16
- **Build/integrate:** Fresh install and upgrade from stable schema 070 to current; PG restore, migration rollback constraints, cutover and app rollback; measure recovery.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. No migration conflicts or unexplained timeouts/skips
  - [x] 2. Restored data invariants exact; documented RTO/RPO and app vs DB rollback
  - [x] 3. Protected stable and operational DB not mutated
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W10-03 — Performance and realistic workload acceptance
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W06-02, W06-04, W07-05, W01-08
- **Master:** §13–16
- **Build/integrate:** Measure representative one-enterprise cold/warm p50/p95/p99, error rate, job throughput, DB query plans, webhook ack, AI latency separately.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Proposed p95 list/detail <=1s, useful initial content <=2s, ack under 5s or explicit agreed bounded exception
  - [x] 2. 250+ messages, >100 rows, multi-account/concurrent workers
  - [x] 3. No silent performance waiver; reproducible host/workload
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W10-04 — Full composed browser and role regression
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W09-04, W09-05, W09-06, W06-08, W06-06, W07-06
- **Master:** §13–16
- **Build/integrate:** Authenticated actual app on four viewport sizes, staff/manager/admin, all critical journeys, no fake frontend or test-only projector.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Exact matching frontend/backend SHA and disposable PG
  - [x] 2. Positive and denied journeys, real media/stream/approval, no unexpected errors
  - [x] 3. Independent task-based UX review and sanitized evidence
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W10-05 — Owner packet consolidation and qualification tooling
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P0 | **Depends:** W01-09, W02-17, W05-04, W07-07
- **Master:** §13–16
- **Build/integrate:** Prepare exact per-gate packets, resource/credential refs, dates, operations, budgets, comparison data, runbooks, expiry, rollback and cleanup.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. All decisions precise and independently actionable; no routine engineering asks
  - [x] 2. Optional early calibration identified once; no live calls without grant
  - [x] 3. Post-approval sequence and no broadened authority
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

### [x] W10-06 — Single candidate final engineering exit dossier
- **State:** `ENGINEERING_COMPLETE` | **Priority:** P1 | **Depends:** W00-01, W00-02, W00-03, W01-01, W01-02, W01-03, W01-04, W01-05, W01-06, W01-07, W01-08, W01-09, W02-01, W02-02, W02-03, W02-04, W02-05, W02-06, W02-07, W02-08, W02-09, W02-10, W02-11, W02-12, W02-13, W02-14, W02-15, W02-16, W02-17, W02-18, W02-19, W02-20, W02-21, W03-01, W03-02, W03-03, W03-04, W03-05, W03-06, W03-07, W03-08, W03-09, W04-01, W04-02, W04-03, W04-04, W04-05, W04-06, W04-07, W04-08, W04-09, W04-10, W05-01, W05-02, W05-03, W05-04, W05-05, W05-06, W05-07, W05-08, W06-01, W06-02, W06-03, W06-04, W06-05, W06-06, W06-07, W06-08, W07-01, W07-02, W07-03, W07-04, W07-05, W07-06, W07-07, W08-01, W08-02, W08-03, W08-04, W08-05, W08-06, W09-01, W09-02, W09-03, W09-04, W09-05, W09-06, W09-07, W10-01, W10-02, W10-03, W10-04, W10-05
- **Master:** §16
- **Build/integrate:** Revalidate exact final executable SHA, CI 4/4, 30+2 inventory, goal map, independent reviews, evidence manifest, migration/rollback and Owner queue.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PASS · L1 PASS · L2 PASS · L3 PASS · L4 PASS
- **Task-specific acceptance:**
  - [x] 1. Every mandatory task L0–L4 independently accepted or genuine blocker with all independent work done
  - [x] 2. No unresolved engineering defect, unjustified unsupported stream or stale evidence
  - [x] 3. Clean exact candidate, all mandatory suites, final dossier; not production GO
- **Evidence:** EV-7a6a7551-HOSTED-CI-50355437526, EV-7a6a7551-PG16-CORE-AND-OFFLINE-RAG, EV-7a6a7551-COMPOSED-4VP-BROWSER, EV-7a6a7551-INDEPENDENT-QA-AUDIT
- **Reviewer / SHA:** Independent-QA-Subagent-7a6a7551 / 7a6a755195df0b4694ed7abcb3c8bffdfffaf505
- **Next:** Engineering accepted on 7a6a755195df (Hosted CI 50355437526 + Independent QA PASS).

## Stop rules

Do not stop while a ready engineering task remains. Finish or repair the current outcome; parallelize independent tasks; document genuine external blockers and keep working. W10-06 is a dossier exit, not a grant. Revalidate all mandatory accepted tasks against the final executable SHA.
