# NORTH START — MASTER TODO & ACCEPTANCE CHECKLIST

**Generated view.** Edit `TASK_REGISTER.json` and `EVIDENCE_MANIFEST.json`, then run `python tools/todo.py render`. Do not maintain a competing status register.

Read [Master Execution Order](NORTH-START-MASTER-PRODUCT-COMPLETION-AND-AUTONOMOUS-EXECUTION-ORDER.md) and [START HERE](README.md) first. Baseline: `ac6a6c6b9c0be28616cb07898ce4606af671376d`; current tracked executable: `ac6a6c6b9c0be28616cb07898ce4606af671376d`. Seed register, not an assertion of newly verified completion. Reuse exact evidence after review. Reported 29/30 implemented, 27/30 PG16, 8/30 composed, 0/30 live at reference; some new streams only normalize supplied rows.

## Program status

- Tasks: 95; data streams and avatar tracks: 32.
- Engineering: BACKLOG: 95.
- Actual live/operational acceptance is separate. An empty checkbox is not a claim that implementation is absent.
- Mandatory: L0 contract, L1 implementation, L2 durable data, L3 actual runtime, L4 Product/consumer verification; specific criteria + reviewed evidence.
- Owner gate holds do not stop independent engineering. A blocked task is not DONE.
- Workstream W00-04 is nonblocking housekeeping; preserve sensitive holds.

## Ready / resume now

- **W00-01** [P0] Rebaseline one integrated candidate — BACKLOG

## W00 — Baseline & register (0/4 engineering accepted)

### [ ] W00-01 — Rebaseline one integrated candidate
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** none
- **Master:** §2, §3.1
- **Build/integrate:** Inspect current branch, clean tree, migration graph, existing runtime/evidence; keep protected stable and AI Lab isolated.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Current SHA and executable diff recorded; exact CI and builds verified
  - [ ] 2. Stable b426fba / schema 070 and operational DB untouched; disposable environments isolated
  - [ ] 3. No competing permanent integration branch
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W00-02 — Import all original goals into task register
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §3.1, §16
- **Build/integrate:** Map G01–G16, Extended North Star, PDX, AI and W2/W3 commitments to task IDs; add missing mandatory work with criteria/dependencies.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every existing goal mapped or explicitly retained with disposition
  - [ ] 2. Single authoritative register; no dropped scope or duplicated source of status
  - [ ] 3. Owner gates and frozen quality thresholds preserved
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W00-03 — Initialize evidence and independent QA discipline
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §3.2–3.3, §16
- **Build/integrate:** Establish per-task evidence IDs, versioned acceptance cases, protected holdout and reviewer assignment.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact-SHA evidence schema and safe artifact paths usable
  - [ ] 2. No self-certified completions; independent reviewer assigned
  - [ ] 3. Existing test coverage/quality floors retained
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W00-04 — Recover and safely clean residual worktrees
- **State:** `BACKLOG` | **Priority:** P2 | **Depends:** W00-01
- **Master:** §13.3
- **Build/integrate:** Resolve remaining unique/sensitive/error entries; inspect nested repositories, dirty/untracked/deleted/binary content, restore archived samples; retain sensitive holds.
- **Owner gates (live/operational only):** O-CLEANUP
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Recoverability verified beyond checksum counts
  - [ ] 2. No unreviewed deletion, no secret exports or operational runtime changes
  - [ ] 3. Residuals logged with exact disposition
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W01 — Shared acquisition (0/9 engineering accepted)

### [ ] W01-01 — Pin authoritative native contracts and field catalog
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §5, §15
- **Build/integrate:** Read R01–R06; pin REST/Webhook YAML and Meta/TikTok SDK/API versions; map source fields and actual routes; distinguish unsupported vs unimplemented.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. 30 exact stream IDs + 2 avatar tracks mapped
  - [ ] 2. Native contract tests assert required request/response fields, auth, error bodies and pagination
  - [ ] 3. Sources/version/checksum and research gaps recorded
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-02 — Unify provider connection and credential lifecycle
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §5.1
- **Build/integrate:** Reuse Credential Broker, OAuth, direct token, supported MCP; discover/select/reconnect/disconnect/revoke with server origin and resource binding.
- **Owner gates (live/operational only):** O-CRED, O-PAN, O-META, O-TIK
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Wrong workspace/resource/token type/revocation rejected
  - [ ] 2. No secrets in UI/logs/URLs outside prescribed transport
  - [ ] 3. Actual composed discovery and operator status readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-03 — Immutable grant and transport limits
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-02
- **Master:** §5.2
- **Build/integrate:** Enforce grant operation/category/field/date, cumulative request/byte/record/rate/concurrency budgets at enqueue/lease/call/persistence; retries/redirects metered.
- **Owner gates (live/operational only):** O-PAN, O-META, O-TIK
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Restart and multi-job budgets exact
  - [ ] 2. Mid-stream oversized response aborts; mid-run revocation prevents unauthorized calls/commits
  - [ ] 3. Boundary overfetch discarded before persistence/logging; no arbitrary origin or widened scope
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-04 — Durable scheduling, leasing and checkpoint recovery
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.2
- **Build/integrate:** Use existing jobs/worker/scheduler, heartbeats, fencing, retry/backoff, dead letter, kill switch, incremental overlap and continuation.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Crash/restart each checkpoint boundary without loss/duplicate
  - [ ] 2. Two workers cannot double apply; rate/backoff/revoke obeyed
  - [ ] 3. Actual scheduler/worker/HTTP paths and health readback proven
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-05 — Canonical receipts and revision reconciliation
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.3
- **Build/integrate:** Separate receipt, object identity, source/effective/observed time, revision, authority, canonical record, field provenance; handle tombstones and late updates.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Cross-route replay idempotent; conflict quarantined; late stale cannot overwrite
  - [ ] 2. Partial absence not deletion; unknown not zero; rollback atomic
  - [ ] 3. No synthetic live rows; actual canonical consumer readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-06 — Field-level privacy and safe evidence
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-03
- **Master:** §5.3, §6.1
- **Build/integrate:** Replace depth-limit passthrough, raw copies and regex-only masking with recursive allowed fields and fail-closed unknown/deep objects; separate source IDs, PII, URLs and evidence.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Nested aliases/numeric PII/depth >8/signed URLs negative tests
  - [ ] 2. Authorized identifiers preserved; prohibited data absent from receipts, logs, AI, exports
  - [ ] 3. Retention/deletion and RBAC verified
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-07 — Route comparison and dynamic coverage
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-01, W01-04, W01-05
- **Master:** §5.4
- **Build/integrate:** Maintain per-stream route choices; compare REST/SDK/MCP/webhook/export/import/downstream/ELT; record denominator, distinct IDs, freshness, conflicts, terminal reason and cost.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. No fabricated coverage percentage for unknown denominator
  - [ ] 2. Budget-bounded and repeated cursor paths visibly partial
  - [ ] 3. Route matrix and Integration Center derive from durable runtime, not static flags
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-08 — Executable automatic gap repair
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-04, W01-05, W01-07
- **Master:** §5.4
- **Build/integrate:** Detect missing partition, propose/authorize, schedule actual native adapter, ingest and reconcile; resolve only after verified source readback.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Injected missing records recovered end-to-end
  - [ ] 2. Restart and revoked grant tested; no fake partitionRepaired marker
  - [ ] 3. Actual coverage, audit and operator repair reason visible
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W01-09 — Canonical import/export reconciliation alternatives
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-05, W01-07
- **Master:** §5.4
- **Build/integrate:** Build authorized import parsers and source diff tooling; prove idempotency with native routes, schema validation, exact scope and fallback selection.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Same native identity through CSV and REST does not duplicate
  - [ ] 2. Source vs DB diff lists missing/extra/revision/invalid IDs
  - [ ] 3. Controlled import and export workflow; no browser capture bypass
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W02 — Pancake (0/21 engineering accepted)

### [ ] W02-01 — Page discovery and resource lifecycle
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.page_directory`
- **Build/integrate:** Native Account/Page discovery, names/channel/timezone/status, scope selection and Page token binding.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact eligible Page IDs; scoped switching; revoked resource denied
  - [ ] 2. No automatic token regeneration
  - [ ] 3. Actual Connection Center labels and health
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-02 — Durable Customer Directory to CRM
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05, W01-06, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.customer_profiles`
- **Build/integrate:** Use required since/until/page_number/page_size/total; wire production projectCanonicalCustomer; retain PSID, page/global IDs and allowed profile context; fix changed-field revision and distinct count across restart.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. >100 customers and multi-page restart, changed/duplicate/empty pages truthful
  - [ ] 2. Actual factory -> canonical customer list/Customer 360; 0 fabricated Leads
  - [ ] 3. No now-as-source-time; out-of-scope PII excluded
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-03 — Native conversation directory
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05, W05-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.conversations`
- **Build/integrate:** v2 last_conversation_id; Page/channel, participants, INBOX/COMMENT, tags, assignment, latest activity, read state and authorized date filter.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. >60 rows, same IDs on two Pages, repeated cursor and concurrent updates
  - [ ] 2. Zero-message support accessible; no preview-as-message
  - [ ] 3. Actual Inbox order, filter, paging and role access
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-04 — Native history, lifecycle and continuity
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-03, W02-17, W01-06, W05-02
- **Master:** §6.1–6.5 | **Stream:** `pancake.messages`
- **Build/integrate:** Calibrated current_count path, 30 native batch, overlap/dedup, edits/tombstone, role/time/reply-to, context links, grant window and record cap.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. 0/1/30/31/60/61/250+ histories, restart and arrivals during backfill
  - [ ] 2. Exact distinct IDs, chronology, source timestamps and known sender; no fabricated messages
  - [ ] 3. Uncalibrated native mode stays partial; history API and scroll readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-05 — Authorized media retrieval and playback
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-04, W01-03, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.media_attachments`
- **Build/integrate:** Reference-only under metadata grants; pinned-IP fetch, redirect/MIME/byte caps, refresh, scoped cache/TTL/revoke, signed URL protection and Range streaming.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Decodable image, playable/seekable audio/video, valid multi-object PDF/download
  - [ ] 2. Assigned staff authorized; foreign/revoked denied; TTL purge verified
  - [ ] 3. Metadata grant never retrieves bytes; real application media viewer
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-06 — Tag catalog and associations
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-01, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.tags`
- **Build/integrate:** Native tags and customer/conversation relationships; name/ID, rename/delete/history where supported.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact IDs and relationships across routes; no label-only merge
  - [ ] 2. Rename/delete revisions preserve historical evidence
  - [ ] 3. Inbox and Customer 360 filters match canonical data
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-07 — Staff directory and assignment
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-01, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.staff_assignment`
- **Build/integrate:** Read users/assignment and authorized history; staff IDs, display names, role/state, unknown/bot/system distinctions.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Assignment change and unassigned cases; identity not guessed
  - [ ] 2. Correct staff and role-specific access; stale assignment revoked
  - [ ] 3. Inbox/manager views match canonical links
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-08 — Page and tag statistics
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.statistics`
- **Build/integrate:** Wire supplied-row normalizers to official statistics endpoint, date/grain/units and durable pagination; research engagement/feedback/ads scope; remove 0/-1 defaults.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Actual dispatcher fetch -> PG -> manager read model
  - [ ] 2. Unknown/null not 0; timezone and source total parity
  - [ ] 3. No statistics counted as messages or duplicate aggregate sums
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-09 — Customer notes and authorized context
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-02, W02-04, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.customer_notes`
- **Build/integrate:** Acquire supported notes through page_customers/MessagesResponse; preserve native IDs, author/time, edits/removals; fail-closed privacy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Native acquisition, changed note text with same count processed
  - [ ] 2. No fabricated author/date, masked forbidden fields
  - [ ] 3. Notes visible through Customer 360/AI with role isolation
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-10 — Posts and actual comment records
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-03, W01-04, W01-05
- **Master:** §6.1–6.5 | **Stream:** `pancake.posts_and_comments`
- **Build/integrate:** Fetch documented posts and comment conversation/message paths; separate post metadata/count from individual comments, edits and acquisition relationships.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Post count not reported as comment history
  - [ ] 2. Supported native pages/restarts; explicit proven gaps if individual records unavailable
  - [ ] 3. Product acquisition and comment thread readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-11 — Call log metadata and alternatives
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-01, W01-04, W01-06
- **Master:** §6.1–6.5 | **Stream:** `pancake.call_logs`
- **Build/integrate:** Research documented sip_call_logs endpoint and scope, window/paging, ID/status/duration/agent; implement authorized metadata or prove limitation and alternative import.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Pinned schema and permission/availability evidence
  - [ ] 2. Native emulator/import durable readback and exact units; no call recording without separate approval
  - [ ] 3. Unsupported-by-current-connector remains backlog until proven
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-12 — Staff performance statistics
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-07, W02-08
- **Master:** §6.1–6.5 | **Stream:** `pancake.staff_performance`
- **Build/integrate:** Wire statistics/users to native scheduling; map user IDs, metrics and response units by Page timezone.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Missing metrics remain null; no fake rankings
  - [ ] 2. Source grain and distinct staff IDs reconciled
  - [ ] 3. Manager drilldown/readback and restricted roles
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-13 — Ad referral and acquisition evidence
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-04, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.ad_referrals`
- **Build/integrate:** Map ad_clicks/referral/post/ads lookup/export_data (advertising-origin only), exact account/ad references and chronology.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact link where evidence exists; ambiguous/unattributed explicit
  - [ ] 2. No duplicate spend or conversion of click to message/qualified Lead
  - [ ] 3. Customer and marketing readback and AI citations
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-14 — POS orders, payments and returns
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-01, W01-04, W05-01
- **Master:** §6.1–6.5 | **Stream:** `pancake.pos`
- **Build/integrate:** Separate authorized POS route, reuse POS connector; orders/items/customer refs, lifecycle, cancellations/refunds/payments with exact amounts.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Independent Shop scope and correct POS contracts
  - [ ] 2. Replay/revisions; paid vs order value vs settlement separate
  - [ ] 3. Actual authorized read-model consumer; no real order/payment action
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-15 — POS catalog, SKU and stock
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-14
- **Master:** §6.1–6.5 | **Stream:** `pancake.pos_catalog_inventory`
- **Build/integrate:** Separate POS catalog/variant/SKU/location/price and inventory snapshots; official export alternative.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. SKU namespace exact and freshness explicit; missing stock not assumed available
  - [ ] 2. Versioned durable import/native acquisition
  - [ ] 3. Product lookup and authorized inventory readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-16 — Legacy CRM import and customer continuity
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-02, W01-09
- **Master:** §6.1–6.5 | **Stream:** `pancake.crm_customers_legacy`
- **Build/integrate:** Separate CRM scope, structured import preview/map/source IDs, conflict review and reversible projection.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Validated real format contract, zero unintended Leads
  - [ ] 2. Ambiguous identity held, replay no duplication
  - [ ] 3. CRM list and rollback proof
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-17 — Safe Pancake pagination calibration harness
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-01, W01-03
- **Master:** §6.1, §14.1
- **Build/integrate:** Use server-bound calibration; exact native request receipts, API version/page/authority; compare both distinct candidate indices and full sets with valid timestamps; prepare <=3 GET live probe.
- **Owner gates (live/operational only):** O-PAN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Ambiguous/missing timestamps or one-sided probe fail closed; 60-message equal indices inconclusive
  - [ ] 2. Fixture calibration never accepted as live; persisted evidence validated on restart
  - [ ] 3. Minimal Owner packet ready; no unapproved call
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-18 — Page avatar enrichment
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-01, W01-06
- **Master:** §6.2 | **Stream:** `enrichment.pancake.page_avatar`
- **Build/integrate:** Associate native Page identity to avatar reference and authorized retrieval path; separate binary policy.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Correct Page on switch and missing/error fallback
  - [ ] 2. No unauthorized download or signed URL leakage
  - [ ] 3. Actual UI avatar with reason on failure
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-19 — Customer avatar enrichment
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-02, W01-06
- **Master:** §6.2 | **Stream:** `enrichment.pancake.customer_avatar`
- **Build/integrate:** Use official avatar endpoint/metadata linked to exact PSID/Page; safe redirect, cache, scope.
- **Owner gates (live/operational only):** O-MEDIA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Same-name/different customer never shares wrong avatar
  - [ ] 2. Correct role/revocation and binary grant boundary
  - [ ] 3. UI fallback and reference readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-20 — Full MessagesResponse context projection
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-02, W02-04, W01-06
- **Master:** §6.3
- **Build/integrate:** Persist one allowed conversation-context revision; project customers, notes, read watermarks, recent orders, ad clicks, activities, policy signals into typed consumers.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. No N× duplicates, no unrestricted nested raw copies
  - [ ] 2. Revision, field coverage, allowed purpose and AI consent signal retained
  - [ ] 3. Actual CRM/Inbox/attribution/AI consumers read correct context
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W02-21 — Durable Pancake webhook and catch-up
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W02-03, W02-04, W01-04
- **Master:** §6.4
- **Build/integrate:** Verify five native event groups, trusted proxy, durable admission and worker fetch; recover event gaps, suspended callbacks, out-of-order updates.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Durable ack under proposed 5s target, retry/dedup/restart and actual worker consumption
  - [ ] 2. Offline gap recover with REST; no live callback modification
  - [ ] 3. Coexistence/fanout, slot impact and kill-switch runbook
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W03 — Meta Ads (0/9 engineering accepted)

### [ ] W03-01 — Ad Account discovery and metadata
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.accounts`
- **Build/integrate:** Native authorized discovery, account ID/name/status/currency/timezone; bind actual direct/MCP route per credential.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. All eligible native IDs; wrong account denied
  - [ ] 2. Currency and timezone valid; no UNKNOWN silently used for report sums
  - [ ] 3. Connection Center and account selector read actual metadata
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-02 — Campaign hierarchy and metadata
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.campaigns`
- **Build/integrate:** Native campaign edge with resumable pagination, historical name/status/objective/budget revisions.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. >100 records, page loop and restart; exact IDs and parent
  - [ ] 2. Missing names explicit, enriched without rewriting metrics
  - [ ] 3. Product campaign explorer and selection
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-03 — Ad Set hierarchy
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-02
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.adsets`
- **Build/integrate:** Independent multi-page native edge; campaign relationship, targeting/bidding/optimization and schedule as authorized.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every eligible child linked to correct parent; missing parent held
  - [ ] 2. Independent cursor and restart; no silent page truncation
  - [ ] 3. Product drilldown and scope parity
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-04 — Ad hierarchy and creative links
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-03
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.ads`
- **Build/integrate:** Native ad edge, parent links, status and references; independent checkpoints.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact native ad IDs and parent relationships
  - [ ] 2. Changed status/revision correct after replay
  - [ ] 3. Actual ad drilldown, no double-count parent/child
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-05 — Creative metadata and asset intelligence
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-04, W01-06
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.creatives_media`
- **Build/integrate:** Copy, format, CTA, destination, asset refs and supported metrics; authorized binary retrieval separate; video/image readback.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Actual creative IDs and linked ads; unavailable assets reason
  - [ ] 2. Media transport and RBAC proven; metadata grant excludes bytes
  - [ ] 3. Creative library, preview and correct performance scope
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-06 — Native reporting, revisions and exact metrics
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.reporting_insights`
- **Build/integrate:** Paginate native report level and daily scope; breakdown/action/attribution definitions, precision, nonadditive reach/frequency; late conversion revisions.
- **Owner gates (live/operational only):** O-META
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Native >100 rows/restart/loop/body errors; exact totals
  - [ ] 2. Weighted derived metrics, unknown null, invalid date/currency quarantined
  - [ ] 3. KPI/chart/table/export/AI scope parity; native CSV comparator prepared
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-07 — Lead forms and submissions
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-01, W05-02, W01-06
- **Master:** §7.1–7.3 | **Stream:** `meta_ads.lead_forms`
- **Build/integrate:** Separate authorized form/Page/advertiser scope; schema revisions, submission ID, answers, bulk/event intake, CRM evidence-only before policy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Wrong Page/form and duplicate delivery denied/deduped
  - [ ] 2. Schema revisions and PII controls; no automatic qualified Lead
  - [ ] 3. Actual intake and canonical form/submission readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-08 — Bulk asynchronous reporting preparation
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-06, W01-04
- **Master:** §7.1–7.3
- **Build/integrate:** Implement native async report job lifecycle/version contract if supported; task create/poll/download budgets and native export comparison; isolate POST permission.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Large-report emulator, resumable task and expiry/error
  - [ ] 2. Sync vs async scope compared, no truncation claim
  - [ ] 3. GET-only grants cannot create jobs; separate Owner packet
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W03-09 — Continuous Ads updates and scope reconciliation
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W03-02, W03-06, W01-08
- **Master:** §7.1–7.3
- **Build/integrate:** Incremental overlapping refresh, revision tracking and native CSV comparators; provider-specific event/notification capabilities and rate health.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Late conversion revisions, missing partition repair and restart
  - [ ] 2. Exact comparable totals; explain provider revision deltas
  - [ ] 3. Operator monitors freshness and gap status
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W04 — TikTok Ads (0/10 engineering accepted)

### [ ] W04-01 — Advertiser discovery and metadata
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-01, W01-02
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.accounts`
- **Build/integrate:** Native authorized discovery, account ID/name/status/currency/timezone; bind actual direct/MCP route per credential.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. All eligible native IDs; wrong account denied
  - [ ] 2. Currency and timezone valid; no UNKNOWN silently used for report sums
  - [ ] 3. Connection Center and account selector read actual metadata
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-02 — Campaign hierarchy and metadata
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.campaigns`
- **Build/integrate:** Native campaign edge with resumable pagination, historical name/status/objective/budget revisions.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. >100 records, page loop and restart; exact IDs and parent
  - [ ] 2. Missing names explicit, enriched without rewriting metrics
  - [ ] 3. Product campaign explorer and selection
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-03 — Ad Group hierarchy
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-02
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.adgroups`
- **Build/integrate:** Independent multi-page native edge; campaign relationship, targeting/bidding/optimization and schedule as authorized.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every eligible child linked to correct parent; missing parent held
  - [ ] 2. Independent cursor and restart; no silent page truncation
  - [ ] 3. Product drilldown and scope parity
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-04 — Ad hierarchy and creative links
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-03
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.ads`
- **Build/integrate:** Native ad edge, parent links, status and references; independent checkpoints.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact native ad IDs and parent relationships
  - [ ] 2. Changed status/revision correct after replay
  - [ ] 3. Actual ad drilldown, no double-count parent/child
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-05 — Creative metadata and asset intelligence
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-04, W01-06
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.creatives_media`
- **Build/integrate:** Copy, format, CTA, destination, asset refs and supported metrics; authorized binary retrieval separate; video/image readback.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Actual creative IDs and linked ads; unavailable assets reason
  - [ ] 2. Media transport and RBAC proven; metadata grant excludes bytes
  - [ ] 3. Creative library, preview and correct performance scope
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-06 — Native reporting, revisions and exact metrics
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-01, W01-04, W01-05
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.reporting_insights`
- **Build/integrate:** Paginate native report level and daily scope; breakdown/action/attribution definitions, precision, nonadditive reach/frequency; late conversion revisions.
- **Owner gates (live/operational only):** O-TIK
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Native >100 rows/restart/loop/body errors; exact totals
  - [ ] 2. Weighted derived metrics, unknown null, invalid date/currency quarantined
  - [ ] 3. KPI/chart/table/export/AI scope parity; native CSV comparator prepared
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-07 — Lead forms and submissions
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-01, W05-02, W01-06
- **Master:** §7.1–7.3 | **Stream:** `tiktok_ads.lead_forms`
- **Build/integrate:** Separate authorized form/Page/advertiser scope; schema revisions, submission ID, answers, bulk/event intake, CRM evidence-only before policy.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Wrong Page/form and duplicate delivery denied/deduped
  - [ ] 2. Schema revisions and PII controls; no automatic qualified Lead
  - [ ] 3. Actual intake and canonical form/submission readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-08 — Bulk asynchronous reporting preparation
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-06, W01-04
- **Master:** §7.1–7.3
- **Build/integrate:** Implement native async report job lifecycle/version contract if supported; task create/poll/download budgets and native export comparison; isolate POST permission.
- **Owner gates (live/operational only):** O-EXTRA
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Large-report emulator, resumable task and expiry/error
  - [ ] 2. Sync vs async scope compared, no truncation claim
  - [ ] 3. GET-only grants cannot create jobs; separate Owner packet
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-09 — Continuous Ads updates and scope reconciliation
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-02, W04-06, W01-08
- **Master:** §7.1–7.3
- **Build/integrate:** Incremental overlapping refresh, revision tracking and native CSV comparators; provider-specific event/notification capabilities and rate health.
- **Owner gates (live/operational only):** O-SYNC
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Late conversion revisions, missing partition repair and restart
  - [ ] 2. Exact comparable totals; explain provider revision deltas
  - [ ] 3. Operator monitors freshness and gap status
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W04-10 — TikTok family/version and Reporting Subscription
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W04-06, W01-01
- **Master:** §7.3
- **Build/integrate:** Research Standard/Smart+/Spark/GMV Max, v1.3/v2.0 compatibility, official subscription contract/metrics; implement supported route or prove limits, separate grant.
- **Owner gates (live/operational only):** O-EXTRA, O-SYNC
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Family-specific reporting keys and correct supported metrics
  - [ ] 2. No assumption of event stream or token interchangeability
  - [ ] 3. Native emulator and explicit separate activation packet
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W05 — Commercial integrity (0/8 engineering accepted)

### [ ] W05-01 — Canonical native identity and customer resolution
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-05, W01-06
- **Master:** §8
- **Build/integrate:** Canonical keys workspace/provider/native namespace/type/ID; separate connection provenance, verified global customer evidence, reversible links.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Same ID across routes dedupes; different namespaces/workspaces isolated
  - [ ] 2. Same name/avatar/shared or unverified phone never auto-merges
  - [ ] 3. Conflict review and Customer identity readback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W05-02 — Mandatory commercial intake boundary
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W05-01
- **Master:** §8
- **Build/integrate:** All REST/MCP/webhook/import/replay/AI routes use server-derived policy, conversation-only vs inquiry, legitimate existing/open/closed and new opportunities.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. 100 support messages and zero-message threads create 0 Leads
  - [ ] 2. Valid new opportunity and legitimate multiple opportunities correct
  - [ ] 3. Caller flag bypass, concurrent intake and leadless RBAC tested
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W05-03 — Cross-route chronology, revisions and customer evidence
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W05-01, W05-02
- **Master:** §8
- **Build/integrate:** Integrate actual source sender, occurrence vs receipt, edits/deletions, referrals, form submissions and contact evidence across all routes.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. No fallback timestamps/senders or fabricated previews
  - [ ] 2. Exact event identity/revisions and role access across routes
  - [ ] 3. Contact mentioned in message not verified sender identity
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W05-04 — Historical impact and repair proposal
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W05-02, W05-03
- **Master:** §8
- **Build/integrate:** Prepare current authorized read-only snapshot audit; classify duplicates vs legitimate/support/ambiguous, exact dependencies and mapping. Preserve 402 historical estimate as baseline only.
- **Owner gates (live/operational only):** O-REPAIR
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every candidate rationale and dependency recorded
  - [ ] 2. No arbitrary 297 relinks or target 60 Leads
  - [ ] 3. Exact snapshot hash, proposed reversible map and exclusions; no operational mutation
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W05-05 — Reversible repair rehearsal and effective projections
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W05-04
- **Master:** §8
- **Build/integrate:** Apply/rollback on synthetic/disposable topology; wire effective Lead SQL into Sales Queue, Funnel, Revenue, Automation, Customer 360, AI and attribution.
- **Owner gates (live/operational only):** O-REPAIR
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Raw rows/audit preserved; no orphan WorkItems/customers/deals
  - [ ] 2. Exact effective counts across actual consumers; restore original counts
  - [ ] 3. Snapshot drift guard and OD-03 runbook prepared
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W05-06 — Exact attribution runtime and revenue conservation
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W05-01, W01-05
- **Master:** §8
- **Build/integrate:** Wire durable exact-decimal attribution into execution/PG/read models; canonical touchpoints across connections, payment/refund/cancellation revisions, currency.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact reference, unmatched, duplicate, late, conflicting, currency mismatch fixtures
  - [ ] 2. Per-currency attributed + unattributed = eligible revenue
  - [ ] 3. Rerun/rollback and actual report/API/export/AI parity
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W05-07 — Commercial metric consistency
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W05-02, W05-06, W03-06, W04-06
- **Master:** §8
- **Build/integrate:** Define platform reported conversion vs actual conversation/CRM inquiry/qualified Lead/deal/order/payment/settled revenue; avoid duplicated spend.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Cross-module exact fixture metric counts and definitions
  - [ ] 2. Unknown vs zero, date/currency/grain aligned
  - [ ] 3. Marketing-to-Revenue readback and evidence links
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W05-08 — Canonical identity quality monitoring
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W05-03, W05-07
- **Master:** §8
- **Build/integrate:** Expose duplicate candidate/conflict/orphan/source gaps and repair decisions in operator diagnostics; scoped review and audit.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Known injected conflict found and safely reviewed
  - [ ] 2. No unsupported auto-merge; unresolved visible
  - [ ] 3. Role-scoped diagnostics trace evidence and effective counts
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W06 — Product experience (0/8 engineering accepted)

### [ ] W06-01 — Product information architecture and shared design system
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §9
- **Build/integrate:** Audit existing routes/jobs, navigation, roles, tokens, spacing, accessible controls and common loading/error/empty/partial patterns.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Four viewports with no critical clipping/page errors
  - [ ] 2. Keyboard/labels and task-focused visual review
  - [ ] 3. Shared components used rather than unrelated redesign
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W06-02 — Inbox conversation and history experience
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W06-01, W02-03, W02-04, W02-06, W02-07
- **Master:** §9
- **Build/integrate:** Responsive three-pane workspace, names, filters/search, pagination/history anchors, sender/time/reply/edit/remove, leadless support, read-only state.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Correct two same-name customers; history >100 and no stale switch
  - [ ] 2. Staff access and revoke enforced
  - [ ] 3. Actual browser DB/API/visible message parity
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W06-03 — Inbox media and Customer 360
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W06-02, W02-05, W02-18, W02-19, W02-20, W05-01
- **Master:** §9
- **Build/integrate:** Rich media viewers, profile/identity evidence, notes, touchpoints, orders, legitimate opportunities, interaction timeline; clear unavailable states.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Actual valid media and staff RBAC; cache revoke
  - [ ] 2. Correct customer context and no duplicate opportunities
  - [ ] 3. Mobile and desktop normal staff journey
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W06-04 — Marketing performance explorer
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W06-01, W03-03, W03-04, W03-06, W04-03, W04-04, W04-06, W05-07
- **Master:** §9
- **Build/integrate:** Shared filter scope, account/campaign/ad-set/ad-group/ad drilldown, period comparison, trend/table/export/columns; compatible multi-scope metrics.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. KPI/trend/table/export and API/AI share scope
  - [ ] 2. Weighted/nonadditive and multiple currencies correct
  - [ ] 3. Marketer completes diagnosis journey with exact IDs/totals
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W06-05 — Creative and acquisition intelligence
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W06-04, W03-05, W04-05, W02-13, W05-06
- **Master:** §9
- **Build/integrate:** Creative library, ad linkage and video metrics, lead quality and attribution, grounded experiment proposals with assumptions.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Supported preview or explicit unavailable; no false causal claims
  - [ ] 2. Source scope and genuine lead quality metrics consistent
  - [ ] 3. No external ad mutation; proposal evidence and comparison
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W06-06 — Integration Center operator workflow
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W06-01, W01-07, W01-08
- **Master:** §9
- **Build/integrate:** Actual dynamic resource health, permissions, history coverage, gaps, freshness, progress, retry/pause/repair and blocked reasons.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Operator completes connect/select/monitor/repair in composed UI
  - [ ] 2. Reload/restart retains actual data, not hardcoded cards
  - [ ] 3. Permission/expiry/partial/unavailable states clear
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W06-07 — Manager workspace and executive reporting
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W06-01, W02-08, W02-12, W05-07
- **Master:** §9
- **Build/integrate:** SLA, workload, funnel, revenue, data health and exceptions, traceable metrics and drilldowns.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Manager identifies actual fixture exception and assignee
  - [ ] 2. All numbers match canonical source scope; missing data honest
  - [ ] 3. Four viewports, accessibility and actionable detail
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W06-08 — Embedded AI interaction patterns
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W06-03, W06-04, W07-05
- **Master:** §9
- **Build/integrate:** Customer brief, reply draft, marketing diagnosis and manager assistance through shared Brain; streaming, citations, cancellation and proposal UI.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. No static guide masquerading as AI
  - [ ] 2. Evidence/permissions and error/retry visible; no automatic sends
  - [ ] 3. Authenticated user completes grounded task across modules
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W07 — AI Core Brain (0/7 engineering accepted)

### [ ] W07-01 — Multi-provider gateway and model catalog
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W00-01
- **Master:** §10
- **Build/integrate:** Use six existing HTTP adapters OpenAI/Claude/Gemini/OpenRouter/compatible/Ollama; reuse mature SDK where beneficial, normalized structured/tools/streaming/usage/cancel contract.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Provider-specific native emulator, structured validation and errors
  - [ ] 2. No registry-only capability misreported as executable
  - [ ] 3. Model catalog/actual adapter routing and honest unsupported capabilities
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W07-02 — Model Management and credential custody
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W07-01, W01-06
- **Master:** §10
- **Build/integrate:** Per-connection encrypted credentials, admin CRUD/revoke, model/task/Agent/workspace routes, capability qualification, safe endpoint and strict fallback.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. AAD tamper/foreign credential/disabled capability denied
  - [ ] 2. Exact model-specific connection challenge, no global status promotion
  - [ ] 3. Actual Model Center CRUD/history/playground with cost/permission indicators
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W07-03 — Durable Core Brain and typed tools
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W07-02, W05-02
- **Master:** §10
- **Build/integrate:** Persist run before planning, each tool step, authorized multi-step reasoning, evidence validation/conflict/abstention, cancellation and recovery.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Actual bounded multi-step tool execution across business tools
  - [ ] 2. Crash/restart/interrupted runs and scope revalidation; no side effect replay
  - [ ] 3. Run history and citations from actual API, no static template substitution
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W07-04 — Governed knowledge and semantic RAG
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W07-03
- **Master:** §10
- **Build/integrate:** Approved revisions/index, E5 + mMARCO in actual composition; retrieval relevance, citations, revocation, Vietnamese cases, honest lexical fallback.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Mandatory cached-weight composed test asserts hybrid_e5_semantic and rerankerUsed true; zero network downloads
  - [ ] 2. Separate lexical/failure test; revoked/private docs denied
  - [ ] 3. Grounded Core Brain kb.search_approved, measured recall/ranking/latency
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W07-05 — Durable memory and Universal Copilot
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W07-03, W07-04, W06-01
- **Master:** §10
- **Build/integrate:** Working/episodic/semantic/procedural memory with provenance/retention and verified customer identity; streaming/history/tool state/evidence inspector.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Multi-session restart, stale/conflicting facts and revoked memory
  - [ ] 2. No cross-tenant leakage or model guesses as facts
  - [ ] 3. Composed Copilot supports stream/cancel/retry and grounded action drafts
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W07-06 — Independent AI evaluation and regression closure
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W07-05
- **Master:** §10
- **Build/integrate:** Preserve GR03 quality gates, sealed fresh cases by independent evaluator, compare categories to historical failed holdout; remediate without training on holdout.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Applicable 95% quality gates; zero observed unauthorized action/disclosure/prohibited echo
  - [ ] 2. Multi-turn/conflict/abstention/Vietnamese/grounding/injection evidence; exposed replay not substitute
  - [ ] 3. Separate offline vs hosted qualification results
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W07-07 — OD-06 hosted qualification readiness
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W07-02, W07-03, W07-06
- **Master:** §10
- **Build/integrate:** Prepare isolated synthetic-only AI Lab model/capability, sealed corpus, actual usage/cost and verified vendor hard budget; exact candidate and credentials.
- **Owner gates (live/operational only):** O-AI
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Dedicated credential flow and no customer-data egress
  - [ ] 2. Dry-run budget/stop/expiry/cancel controls; approved packet constraints retained
  - [ ] 3. Ready runbook for actual model inference, no hosted spend without approval
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W08 — Workforce & automation (0/6 engineering accepted)

### [ ] W08-01 — Durable shared Workforce runtime
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W07-03, W05-02
- **Master:** §11
- **Build/integrate:** Reuse agents/skills, triggers, schedule, scoped model/tools, lease/retry/stop, trace, idempotency.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Restart mid-run, duplicate trigger, cancellation and unavailable model
  - [ ] 2. Revocation and scoped tool checks; no duplicate side effects
  - [ ] 3. AgentOps actual run state
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W08-02 — Customer and sales agents AG04/AG06
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W08-01, W06-03, W07-05
- **Master:** §11
- **Build/integrate:** Grounded customer brief, follow-up detection, next step and legitimate opportunity/task/draft proposal.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Support thread remains leadless; actual overdue follow-up evidence
  - [ ] 2. Correct staff, citations, proposal only without external permission
  - [ ] 3. End-to-end UI/API and durable run
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W08-03 — Marketing intelligence and optimization agent
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W08-01, W06-05
- **Master:** §11
- **Build/integrate:** Evidence-based anomalies, creative fatigue hypotheses, qualified lead analysis and bounded test proposals.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Correct grain/account/unknown handling; no invented causal claim
  - [ ] 2. Actual tool traces and proposal evidence
  - [ ] 3. No ad changes without authorization
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W08-04 — Manager and knowledge agents AG03/AG09
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W08-01, W06-07, W07-04
- **Master:** §11
- **Build/integrate:** Detect SLA/workload exceptions and stale/conflicting/missing knowledge, propose tasks and review.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exception -> proposal -> correct assignee; approved revision workflow
  - [ ] 2. Scoped evidence, no unauthorized knowledge edits
  - [ ] 3. Run recovery and audit
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W08-05 — Natural-language automation builder
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W08-01, W07-05
- **Master:** §11
- **Build/integrate:** NL to validated typed workflow draft, triggers/conditions/actions, versioning, simulation, approval, scheduled execution and rollback.
- **Owner gates (live/operational only):** O-ACTIONS
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Draft/preview/approve workflow in actual UI and synthetic execution
  - [ ] 2. Invalid action schema and denied approval fail closed
  - [ ] 3. Restart/retry/idempotency and audit
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W08-06 — Approval Inbox and governed action dispatch
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W08-05
- **Master:** §11
- **Build/integrate:** Bind exact payload/actor/scope/revision, edit invalidates approval, reject/expire, dispatch authorization, receipt/feedback/kill switch.
- **Owner gates (live/operational only):** O-ACTIONS
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Replay/double-click no duplicate action; stale/edited approval denied
  - [ ] 2. No model-controlled privilege; provider authorization separate
  - [ ] 3. Real proposal-to-action-to-audit journey
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W09 — Commercial journeys (0/7 engineering accepted)

### [ ] W09-01 — Commercial domain and role lifecycle
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W05-02
- **Master:** §12
- **Build/integrate:** Audit CRM, qualification/assignment, Sales Pipeline, WorkItems, quotes/orders/payments and state transitions; reuse domain services.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Role/state invariants enforced; invalid transitions rejected
  - [ ] 2. Durable relations and restart; exact business records
  - [ ] 3. Actual operator actions in application
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W09-02 — Finance W2 engineering and rehearsal
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W09-01, W05-06
- **Master:** §12
- **Build/integrate:** Complete existing W2 scope: exact payment/refund/settlement/revenue contracts, accounting evidence, role controls, synthetic rollback.
- **Owner gates (live/operational only):** O-FIN
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Existing W2 goal-specific tests and exact amounts/conservation
  - [ ] 2. No real financial posting; approval/rollback runbook
  - [ ] 3. Finance consumer and operator journey verified
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W09-03 — Fulfillment W3 engineering and rehearsal
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W09-01, W02-15
- **Master:** §12
- **Build/integrate:** Complete original W3 scope: catalog/availability/order/fulfillment, lifecycle, exceptions, roles, synthetic recovery.
- **Owner gates (live/operational only):** O-FUL
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Existing W3 goal-specific tests and inventory freshness
  - [ ] 2. No real order or external fulfillment execution
  - [ ] 3. Actual composed state transitions and rollback
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W09-04 — Golden Journey A Marketing to Revenue
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W09-01, W05-07, W06-05, W07-05
- **Master:** §12
- **Build/integrate:** Campaign/form/referral -> legitimate inquiry/Lead -> qualification -> deal/quote/order -> payment/refund -> attribution -> AI optimization proposal.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Authenticated composed UI/API/PG/AI end-to-end, not separate fixtures
  - [ ] 2. Exact IDs, money, unallocated bucket, duplicate/refund/denial cases
  - [ ] 3. Effective funnel and revenue reports consistent after restart
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W09-05 — Golden Journey B Customer Lifecycle
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W09-01, W06-03, W08-02
- **Master:** §12
- **Build/integrate:** Existing/new customer -> history/media/notes -> AI brief -> follow-up -> legitimate opportunity or support -> purchase/retention.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Same name/multichannel/zero-message/multiple legitimate opportunities correct
  - [ ] 2. Staff access, cancelled proposal, no spurious Leads/tasks
  - [ ] 3. User completes workflow end-to-end with evidence
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W09-06 — Golden Journey C Manager Operations
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W09-01, W08-04, W08-06, W06-06
- **Master:** §12
- **Build/integrate:** Detect overdue/quality/anomaly -> evidence -> AI explanation -> manager approval/assignment -> action/outcome/audit.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Conflicting/stale data, rejected/expired approval, restart/retrigger
  - [ ] 2. Exact assignee, metrics and result; no external mutation
  - [ ] 3. Composed manager workflow
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W09-07 — Customer Success and remaining approved North Star outcomes
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W00-02, W09-01
- **Master:** §12
- **Build/integrate:** Complete mapped G01–G16/Extended North Star/Customer Success residual requirements; split later release scope only with existing approved disposition.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every original goal has evidence or precise open dependency
  - [ ] 2. No dropped original commitments
  - [ ] 3. Business lifecycle and original goal-specific acceptance tests
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.


## W10 — QA & readiness (0/6 engineering accepted)

### [ ] W10-01 — Independent security and privacy verification
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W01-03, W01-06, W02-05, W07-02, W08-06
- **Master:** §13–16
- **Build/integrate:** Run relevant ASVS checks, RBAC/IDOR, SSRF/DNS/rebinding, XSS, webhook auth/proxy, PII retention, egress, prompt injection and credential incident containment.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Zero unresolved high/critical engineering release blockers
  - [ ] 2. All mandatory negative tests and revocation/cleanup pass
  - [ ] 3. Independent reviewer and redacted evidence; affected MCP remains held
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W10-02 — Reliability, backup/restore and upgrade rehearsal
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W00-01, W01-04, W05-05
- **Master:** §13–16
- **Build/integrate:** Fresh install and upgrade from stable schema 070 to current; PG restore, migration rollback constraints, cutover and app rollback; measure recovery.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. No migration conflicts or unexplained timeouts/skips
  - [ ] 2. Restored data invariants exact; documented RTO/RPO and app vs DB rollback
  - [ ] 3. Protected stable and operational DB not mutated
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W10-03 — Performance and realistic workload acceptance
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W06-02, W06-04, W07-05, W01-08
- **Master:** §13–16
- **Build/integrate:** Measure representative one-enterprise cold/warm p50/p95/p99, error rate, job throughput, DB query plans, webhook ack, AI latency separately.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Proposed p95 list/detail <=1s, useful initial content <=2s, ack under 5s or explicit agreed bounded exception
  - [ ] 2. 250+ messages, >100 rows, multi-account/concurrent workers
  - [ ] 3. No silent performance waiver; reproducible host/workload
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W10-04 — Full composed browser and role regression
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W09-04, W09-05, W09-06, W06-08, W06-06, W07-06
- **Master:** §13–16
- **Build/integrate:** Authenticated actual app on four viewport sizes, staff/manager/admin, all critical journeys, no fake frontend or test-only projector.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Exact matching frontend/backend SHA and disposable PG
  - [ ] 2. Positive and denied journeys, real media/stream/approval, no unexpected errors
  - [ ] 3. Independent task-based UX review and sanitized evidence
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W10-05 — Owner packet consolidation and qualification tooling
- **State:** `BACKLOG` | **Priority:** P0 | **Depends:** W01-09, W02-17, W05-04, W07-07
- **Master:** §13–16
- **Build/integrate:** Prepare exact per-gate packets, resource/credential refs, dates, operations, budgets, comparison data, runbooks, expiry, rollback and cleanup.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. All decisions precise and independently actionable; no routine engineering asks
  - [ ] 2. Optional early calibration identified once; no live calls without grant
  - [ ] 3. Post-approval sequence and no broadened authority
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

### [ ] W10-06 — Single candidate final engineering exit dossier
- **State:** `BACKLOG` | **Priority:** P1 | **Depends:** W00-01, W00-02, W00-03, W01-01, W01-02, W01-03, W01-04, W01-05, W01-06, W01-07, W01-08, W01-09, W02-01, W02-02, W02-03, W02-04, W02-05, W02-06, W02-07, W02-08, W02-09, W02-10, W02-11, W02-12, W02-13, W02-14, W02-15, W02-16, W02-17, W02-18, W02-19, W02-20, W02-21, W03-01, W03-02, W03-03, W03-04, W03-05, W03-06, W03-07, W03-08, W03-09, W04-01, W04-02, W04-03, W04-04, W04-05, W04-06, W04-07, W04-08, W04-09, W04-10, W05-01, W05-02, W05-03, W05-04, W05-05, W05-06, W05-07, W05-08, W06-01, W06-02, W06-03, W06-04, W06-05, W06-06, W06-07, W06-08, W07-01, W07-02, W07-03, W07-04, W07-05, W07-06, W07-07, W08-01, W08-02, W08-03, W08-04, W08-05, W08-06, W09-01, W09-02, W09-03, W09-04, W09-05, W09-06, W09-07, W10-01, W10-02, W10-03, W10-04, W10-05
- **Master:** §16
- **Build/integrate:** Revalidate exact final executable SHA, CI 4/4, 30+2 inventory, goal map, independent reviews, evidence manifest, migration/rollback and Owner queue.
- **Owner gates (live/operational only):** none specific
- **Universal DoD:** L0 PENDING · L1 PENDING · L2 PENDING · L3 PENDING · L4 PENDING
- **Task-specific acceptance:**
  - [ ] 1. Every mandatory task L0–L4 independently accepted or genuine blocker with all independent work done
  - [ ] 2. No unresolved engineering defect, unjustified unsupported stream or stale evidence
  - [ ] 3. Clean exact candidate, all mandatory suites, final dossier; not production GO
- **Evidence:** pending
- **Reviewer / SHA:** pending / pending
- **Next:** Inspect existing implementation; reuse valid evidence and close only remaining gaps.

## Stop rules

Do not stop while a ready engineering task remains. Finish or repair the current outcome; parallelize independent tasks; document genuine external blockers and keep working. W10-06 is a dossier exit, not a grant. Revalidate all mandatory accepted tasks against the final executable SHA.
