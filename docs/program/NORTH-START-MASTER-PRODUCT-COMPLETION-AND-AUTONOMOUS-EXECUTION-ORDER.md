# NORTH START — MASTER PRODUCT COMPLETION & AUTONOMOUS EXECUTION ORDER

**Owner execution directive | 18 December 2026 | English engineering handoff**

**Scope:** North Start Commercial Support Platform, not MarCom-OS.  
**Accountable Main Agent:** Antigravity, sole integration owner.  
**Primary objective:** An integrated, reliable, AI-native commercial operating platform ready for controlled internal use by one enterprise; complete every independently executable engineering deliverable before presenting a consolidated Owner acceptance package.  
**Immediate priority:** P02 Connected Data Completeness & Adaptive Acquisition and P03 Commercial Data Integrity & Identity. Continue AI, product experience and commercial journeys concurrently where dependencies permit.  
**Authority:** This document reorganizes execution and acceptance; it does not grant any held Owner permission. Existing approved requirements, domain contracts, security policies, North Star goals and release gates remain binding. It supersedes fragmented *execution sequencing*, not the underlying product scope or security obligations.

---

## 1. Mission and final product outcomes

Deliver one product on one integrated candidate, with one commercial source of truth. A staff member must be able to connect authorized sources, see accurate and sufficiently complete customer and advertising data, understand its provenance, act on legitimate commercial opportunities, obtain grounded AI assistance, and measure outcomes without manually assembling reports from multiple systems. An administrator must control credentials, permissions, model routing, sync health, automation and audit. A manager must see actionable exceptions, not merely dashboards.

The product is accepted against observable user outcomes:

- Operator: connect a source, discover authorized assets, select a scope, monitor history and ongoing synchronization, inspect gaps, resume and reconcile without technical intervention.
- Sales/CSKH: search and open the correct customer/conversation, see chronology, participants, tags, assignments, attachments, notes and linked business history; distinguish support from new sales interest; receive an evidence-grounded recommendation or draft; take an authorized next action.
- Marketer: inspect source-consistent account/campaign/ad-group/ad/creative performance, compare periods, diagnose issues, connect acquisition to actual commercial outcomes when evidence permits, and review optimization proposals without unauthorized ad changes.
- Manager: see team workload, SLA, funnel, follow-up, revenue and data quality; assign and review work; trace metrics to canonical evidence.
- Administrator: operate provider and model connections, secrets, permissions, workflow approvals, audit, recovery and release controls.
- AI workforce: proactively detect business-relevant events, reason over authorized data and knowledge, produce bounded proposals, obtain approval where required, execute only typed authorized actions, and preserve durable audit and feedback.

Do not confuse feature existence with usable capability. Do not count registry entries, source files, reports, screenshots, test counts or green CI as the final business outcome. Do not claim improved business KPIs before a controlled pilot establishes a baseline and measured impact.

### Target levels (explicitly different)

1. **ENGINEERING_COMPLETE:** every mandatory engineering acceptance criterion passes on the same executable candidate, using native-protocol emulators, actual composition roots, PostgreSQL, application APIs and browser journeys. Any source-dependent criterion remains unverified, explicitly listed.
2. **READY_FOR_OWNER:** all feasible engineering is complete; every remaining action has a narrow, fully prepared decision packet and executable preflight/runbook. This is the target of the autonomous campaign before Owner intervention.
3. **OPERATIONALLY_ACCEPTED:** approved live qualification, actual source reconciliation, authorized historical repair where necessary, required AI quality checks, operator UAT and operational release approvals have passed. A bounded qualification is not authorization for continuous production access.
4. **INTERNAL_BETA_ACCEPTED:** the one-enterprise pilot meets the agreed business journeys, reliability, safety and usability criteria. Public multi-tenant commercialization is a later authorized release, not a prerequisite to the internal pilot.

The Agent can complete most of levels 1–2 autonomously. It cannot truthfully guarantee levels 3–4 without external permissions, source evidence and actual user acceptance. An unknown source contract may invalidate implementation; isolate such dependencies early, not after all dependent work is built.

## 2. Authoritative baseline — preserve, revalidate, do not restart

- Repository: https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform
- Canonical workspace: `D:/AI-for-Enterprise/ns-unified-runtime-closure`.
- Single integration branch: `candidate/unified-runtime-closure`.
- Last independently reviewed executable SHA: `ac6a6c6b9c0be28616cb07898ce4606af671376d`.
- Doc-only successor: `4b3a87c60444e83568117635939ec42aeb80f12e`.
- Hosted CI: https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50337228386 — four jobs SUCCESS. Agent reported 102/102 registered PG16 suites and four-viewport composed offline acceptance. Do not transfer CI or runtime evidence to a changed SHA.
- Commercial Stable: `http://127.0.0.1:3000`, `b426fba`, schema 070; protected operational DB `127.0.0.1:55460/north_start_op`. AI Lab `http://localhost:3100` remains isolated. Qualification staging: disposable PG16 `:55501`, dedicated workspaces/DBs; verify isolation before every run.
- Reported inventory: 29/30 implemented and contract-verified, 27/30 PG16-verified, 8/30 composed offline, 0/30 live verified in this campaign; 2 separate avatar tracks offline. These are evidence-layer counts, not percentage of actual source data. Some of the five recently added Pancake streams only normalize and persist supplied rows; their native acquisition is not established. Reclassify honestly.
- Existing improvements to retain: durable adaptive job/governance/reconciliation stores; native Pancake and Ads dispatcher; calibration service; independent Customer Directory checkpoint; conversation context and leadless intake; native webhook admission; media RBAC/transport; Ads hierarchy and metric scope parity; effective Lead projection; exact-decimal attribution; per-model credential custody; six provider adapter implementations; bounded Core Brain and durable run history; PG RAG + E5/mMARCO bridge; single-owner consolidation.
- Historical evidence: 620 receipts, 462 distinct messages, 60 conversation pairs, about 402 estimated excess message-seeded Leads in the previously audited workspace. Prior rehearsal 297 candidate relinks (21 groups); 105 candidate surplus Leads in dependency-sensitive groups. These are historical estimates, not current authorization or proof all candidates are duplicates. Refresh read-only evidence and never target a predetermined final Lead count.
- Historical Ads evidence: 38 Meta and 1,999 TikTok observations audited with missing campaign names; refresh counts instead of assuming current DB state.
- `CRED-2026-12-17-MCP-01` OPEN, issuer revocation/rotation and sanitized access review pending. Keep affected MCP registrations/routes blocked. Never reproduce secrets. Separate direct credentials require verified independence; credential incident closure does not transform MCP tokens into REST OAuth tokens.

First operation: fetch and inspect actual HEAD, local status, migration graph, baseline documents and reachable composition roots. If HEAD is newer, compare changes and preserve valid improvements; do not reset to this SHA. Record exact executable SHA and evidence. Existing green items may be carried forward only after applicability review and regression on the new candidate.

## 3. Autonomous execution contract — no more fragmented task handoffs

### 3.1 Single owner, parallel execution

Antigravity is accountable for all workstreams. Use specialized subagents and isolated temporary worktrees for disjoint work; one shared contract/migration owner resolves conflicts and integrates. No second permanent candidate or competing engine. Codex remains retired as an independent main agent. Use the existing workspace, domain services, scheduler, storage and typed interfaces; favor reuse over rewrites.

Use a single authoritative register in `docs/program/` (suggested files: `MASTER_GOAL_REGISTER.md`, `ACCEPTANCE_MATRIX.json`, `OWNER_DECISION_QUEUE.md`, `EVIDENCE_MANIFEST.json`, `CURRENT_CHECKPOINT.md`, `GOAL_ARCHIVE.md`; adapt existing names if equivalent). Import all previously agreed goals, including G01–G16 and Extended North Star, AI and PDX goals, and W2/W3 packages; map them to this order without losing requirements. Every goal has stable ID, parent, dependencies, owner, priority, target layer, actual layer, tests, exact evidence refs, blocker, next action, and explicit acceptance reviewer. Preserve historical failures; reopen affected goals on regression. Do not create duplicate registers.

### 3.2 State machine and continuous work loop

Use separate engineering, live and operational statuses, not one percentage:

`BACKLOG -> READY -> IMPLEMENTING -> INTEGRATING -> VERIFYING -> ENGINEERING_COMPLETE -> READY_FOR_OWNER -> LIVE_VERIFIED -> OPERATIONALLY_ACCEPTED`.

Other valid statuses: `FAILED_REWORK`, `BLOCKED_EXTERNAL`, `BLOCKED_DEPENDENCY`, `UNSUPPORTED_PROVEN`, `NOT_APPLICABLE_APPROVED`. A status may be at different layers for each route, stream, provider, role and capability. `BLOCKED_EXTERNAL` is not DONE. An unsupported endpoint is not an unsupported product capability until alternatives were assessed. A deferred business scope requires Owner agreement; do not silently remove it from the denominator.

For each outcome-level work package:

1. Read the relevant requirements, pinned provider documentation and current source; find all entry points, callers and downstream consumers. Write testable acceptance criteria before modifying code.
2. Implement missing native contracts, normalization, durable persistence, composition, authorization, APIs, UI and read models as required. Reuse existing code and keep shared invariants.
3. Exercise the actual application path with faithful native-protocol transport injection; prove the wire request and response match the supported provider version. Run unit, contract, PG integration, restart/concurrency/negative and user-visible browser tests. Tests must not just invoke orphan helpers.
4. Reconcile expected vs actual record IDs, values, statuses, relationships and UI output. Run an independent subagent review of the path, test quality and privacy/security. Keep holdout tests sealed.
5. If any mandatory criterion fails, diagnose root cause, repair, rerun the targeted failing case and regression suite, then repeat until accepted. Do not lower assertions, delete tests, hide skips, widen tolerances, invent fallback values or relabel fixtures as live. Fix code or document a demonstrated change in the business contract and adjust tests accordingly.
6. Integrate in the single candidate, update the register and evidence, then pull the next highest-priority ready task automatically. Report at outcome/milestone boundaries, not after every helper, file, test or command.
7. If blocked by a true external dependency (credential, Owner authority, undocumented live semantics, provider outage/limit, missing comparison data), finish all independent engineering, create a narrow decision or dependency record, isolate the affected subpath, continue other ready work. Do not endlessly retry the same blocked call. After repeated failed approaches, use independent diagnosis, alternative documented route, or a precise blocker with reproduction and safe fallback. A blocker on one provider must not stop another provider or unrelated AI/UX work.

Stop the autonomous engineering campaign only when all mandatory work packages are engineering-complete or have explicitly evidenced external blockers with no independent work remaining; all such decisions are packaged; the integrated candidate is clean and independently reviewed. If a session/agent context limit intervenes, persist the exact continuation state and resume when execution is available. Do not claim unattended continuous capability beyond the environment.

### 3.3 Universal Definition of Done (DoD) — mandatory for every capability

| Layer | Evidence required |
|---|---|
| L0 Contract | Exact requirement, provider/API version/schema, field dictionary, auth/permission scope, provenance, known limitations, primary/fallback routes, acceptance cases. |
| L1 Implementation | Reachable production code, correct native request/response and error handling, no fixture-only path substituted for native. |
| L2 Durable data | PG16 persistence, unique keys, revisions, transactions, recovery, restart and concurrency; explicit UNKNOWN/PARTIAL/QUARANTINED. |
| L3 Runtime | Actual dependency injection/composition root, authenticated HTTP/worker/scheduler path, exact credential and scope enforcement, no orphan code. |
| L4 Product | Correct authorized API/read-model and browser experience; actual business outcome; errors, loading, empty states, accessibility, pagination and role isolation. |
| L5 Live | Explicit Owner grant, same executable SHA/resource/version/scope, authorized source comparisons and measured coverage, sanitized evidence. |
| L6 Operational | Approved deployment/sync/repair, rollback, monitoring, pilot UAT, release gate and post-cutover regression. |

An engineering completion requires L0–L4, except for legitimately nonvisual capabilities where an operator-facing readback, diagnostic or documented automated consumer plus composed test replaces a new screen. L5–L6 are separately held until authorized. No test-only projectors, mock frontends, local Map stores or registry-only declarations qualify. Do not force a UI page for every internal table.

Global invariant targets: zero unauthorized accesses/actions; zero cross-workspace data leaks; zero silent truncation; zero fabricated source events, timestamps, metrics, identities or Leads; zero fixture data in live scope; zero unaccounted missing eligible records within a known accepted denominator; exact deterministic values and conservation where definitions permit. For unknown denominator use UNKNOWN, explicitly bounded/sampled scope. A provider returning less than requested is not evidence of full history. All mandatory tests run with no unexplained skips; keep existing coverage requirements as a floor, not an acceptance substitute. Existing safety and quality thresholds cannot be weakened.

## 4. Workstream plan and dependency graph

| ID | Outcome-level package | Priority | Main dependencies | Engineering exit |
|---|---|---|---|---|
| W00 | Unified baseline, register, CI & environment | Immediate | Existing candidate | Accepted baseline and one task/evidence register; no repeat consolidation |
| W01 | Shared acquisition & security control plane | P0 | W00 | Durable native dispatch, budgets, recovery, coverage, access and reconciliation |
| W02 | Pancake customer engagement & media | P0 | W01 core contracts | All 16 streams + 2 avatar tracks classified; supported streams integrated end-to-end |
| W03 | Meta Ads | P0 | W01 core contracts | All 7 streams integrated, hierarchy and reports source-consistent |
| W04 | TikTok Ads | P0 | W01 core contracts | All 7 streams integrated, native reporting family/version and auth parity |
| W05 | Canonical identity & commercial integrity | P0 | W01 contracts; W02–04 evidence | Correct intake, identity, revisions, attribution, effective projections, OD-03 readiness |
| W06 | Product Experience & customer/marketing intelligence | P0 | W02–05 APIs; design may start now | Usable product journeys, not isolated components |
| W07 | AI Core Brain, models, RAG, memory & Copilot | P0 | W00; typed contracts from W05 | Real composed model loop, knowledge, tools, memory, eval & OD-06 readiness |
| W08 | AI Workforce & Intelligent Automation | P1 | W05/W07 contracts | Governed proactive workflows, proposals, approvals, audit, recovery |
| W09 | Commercial Core & Golden Journeys | P0/P1 | W05 and W06/07 | Marketing→Revenue, Customer Lifecycle, Manager Operations; W2/W3 prepared |
| W10 | Qualification, release & internal beta | Gate | All applicable packages | Ready-for-Owner bundle then actual authorized operational acceptance |

Run W01–W05 in parallel with shared interfaces frozen by integration owner; W06 design and W07 implementation start immediately. Do not delay live calibration readiness until every stream is completed; queue it early as a small optional Owner decision if it materially reduces rework. W08/09 can implement and test with truthful offline inputs while upstream evidence is pending. For this acceleration campaign prioritize P02/P03 over additional new infrastructure and platform breadth. Resume strategic AI emphasis after data is trustworthy; preserve AI roadmap rather than delete it. No arbitrary deadlines or quality concessions.

## 5. W01 — Shared Connected Data & Adaptive Acquisition

**Outcome:** all supported sources run through one governed acquisition plane with accurate lifecycle and coverage. Not a competing second connector framework.

### W01.1 Discover, authorize and connect

Reuse Connection Center, Credential Broker, provider SDK/native connectors and durable adapters. Support authorized Native OAuth, direct API credential, official MCP where available, official event routes, exports and imports. Map credential type to exact protocol; scope workspace, provider, connection, resource, operations, categories, fields, date window, budgets and expiration. Provide discovery, selection, status, scope inspection, reconnect, disconnect, revoke and pause UX. Prevent arbitrary endpoint/credential injection. For each supported auth route prove discovery, allowed read, denied foreign resource, expired/revoked credential, no secret exposure and restart survival. Token types are not interchangeable. Do not regenerate Pancake tokens automatically: regeneration can invalidate existing integrations.

### W01.2 Native dispatch, scheduling and recovery

Reuse `AdaptiveConnectorDispatcherService`, `PgAdaptiveAcquisitionStore`, `PgAdaptiveGovernanceStore`, `PgCrossRouteReconcilerStore` and existing sync workers; select one authoritative orchestration path and remove duplication only after compatibility proof. Per resource/stream/time partition: bootstrap, incremental catch-up, overlapping late revisions, webhook/event admission, targeted repair, export reconciliation. Atomic job lease/fencing, heartbeat, idempotency, bounded retry/backoff, provider QPS, checkpoint identity, cancellation, kill switch, dead letter and explicit retry reason. Grant checked at enqueue, claim, each actual outbound call including retries/redirects, and persistence; cumulative requests/bytes/records across jobs and restart. No caller-supplied broader scope. Enforce rate/concurrency limits in actual transport, not solely metadata. Handle HTTP 200 with provider error body, 401/403, 429, 5xx, malformed, oversized, empty, repeated cursors and partial pages. Distinguish native request ceiling from accepted record ceiling; overfetch unavoidable at provider page boundaries must be documented and explicitly within authorized handling, discarded before storage and logging. Do not persist disallowed data. Separate read-only GET from report-creation POST and external writes.

**Acceptance:** native-emulator traces confirm exact endpoint, auth and parameters; crash at every checkpoint boundary and recover without gaps/duplicates; parallel workers race without double apply; mid-run revoke stops new calls and commits as policy requires; caps across restart and multiple jobs; response bytes limited during stream; no synthetic records in live namespace; no cross-resource execution. Each route has a reachable runtime API and operator health/readback. Test request budgets including redirects and retries, not only happy path.

### W01.3 Canonical source evidence and reconciliation

Keep source receipt, source identity, observed/effective/occurred timestamps, revision, authority, field-level provenance, tombstones, allowed raw evidence, canonical entity and downstream projection distinct. One native object observed through two routes is not two objects. Reconcile exact IDs and revisions; conflicting equal revisions quarantine; late old snapshots cannot overwrite latest; partial snapshot absence is not deletion; authoritative complete snapshot deletion requires explicit policy. Unknown is not zero. Preserve non-additive metric semantics and currency/timezone. No unbounded personal data retention. Encrypt protected evidence and separate public/redacted diagnostics. Field loss accounting includes unrecognized, denied, missing, unsupported, invalid, truncated and stored fields.

**Acceptance:** deterministic replay, duplicate/overlap/cross-route/out-of-order/edit/delete/refund tests, exact record-level diff and provenance; rollback on partial failure; no fabricated source time. Test authorized identity and metric readback in Product. Derive actual counts from stores rather than manually editing completion flags.

### W01.4 Adaptive route decision and coverage

Maintain inventory and comparison matrix for all 30 streams plus two avatar tracks and any newly discovered mandatory field groups. For each, rank official REST/SDK, official MCP, webhook/event, native/scheduled export, downstream official integration (Sheets/Lark where supported), mature ELT, controlled import and approved browser-assisted official export. Prefer reliable and authorized route with best measured coverage, freshness, costs, recovery and effort. Browser companion metadata-only; no private endpoint, credential capture, stealth scraping or bypass. ELT is optional reuse, not mandatory new infrastructure. Do not count comparison cells as qualified streams. Demonstrate at least one working authorized primary path per supported capability; choose fallback only when independently verified and allowed. Compare official export parity in emulator and prepare native live matching scope.

Coverage model per stream/resource/window: eligible distinct source IDs (when known), fetched distinct, valid canonical, reconciled, quarantined, missing and stale; field coverage, page cursor, terminal reason, freshness, request/byte totals, last success, lag and unresolved conflict. If exact eligible denominator is absent, show observed range and UNKNOWN, no invented percentage. A budget-bounded run is PARTIAL even if its job has stopped cleanly. `REPAIR_PROPOSAL_COMPLETED` is not `DATA_GAP_RESOLVED` until data arrived and reconciled. Integration Center must expose actual dynamic data, retry/repair proposal and blocked reason; no hardcoded route cards.

**Acceptance:** inject a known missing partition, detect, schedule through actual native adapter, ingest the missing records, reconcile and mark resolved only afterward. Demonstrate independent fallback or clear unavailable status. Restart mid-repair, verify persistence; fail closed when grant revoked. Native import is canonical and idempotent, not CSV side storage.

## 6. W02 — Pancake: all customer engagement data

**Outcome:** authorized Page inventory, correct customer and conversation identities, complete available history within requested scope, rich media and context, staff/tags/notes/referrals/statistics; continuous updates and recoverable gaps. No 1-message or 1-conversation = 1-Lead assumption. POS and CRM are distinct authority surfaces.

### 6.1 Mandatory known residuals from ac6a6c6b

- `pancake-calibration.service.ts`: live mode is server-bound, but current evaluator can accept one-sided probes, unknown timestamps and ambiguous cases. Require authoritative proof of expected adjacent older IDs, order, overlap and correct next index; reject indistinguishable probes (e.g., total=60 yields the same two indices), missing/non-conclusive chronology, insufficient samples and concurrent mutation uncertainty. Evidence must be tied to workspace, Page, protocol/version, credential authority, probe receipts, digest and validity. Record only genuine metered probes with an approved grant, not supplied assertions from UI. Until then single page + PARTIAL_UNCALIBRATED. Prepare a <=3 GET calibration within existing Packet 1 cumulative budget; if no qualifying thread exists, record inconclusive and stop history expansion. Do not conflate POS message pagination with Chat API semantics.
- Customer Directory now resumable, but actual `connectors.module.ts` factory does not inject optional `projectCanonicalCustomer` at reviewed SHA. Wire real domain projector and verify customer list/Customer 360 API/role readback. No automatic commercial Lead. Verify record caps, date-window semantics, unique identities across pages/restart, version hash covers changed allowed fields, no fabricated `now` as source timestamp. Empty/duplicate pages and changing total must not falsely claim completion. Persist continuation and reconciliation, not just cache. Four-page enrichment remains a bounded qualification policy, never full history claim.
- Recursive PII filter returns uninspected data beyond depth 8. Replace with fail-closed redaction/quarantine at depth/size limits, field-level allowlist and native-ID-aware preservation; do not redact identifiers needed for reconciliation as telephone numbers. Check aliases, nested fields, text, signed URL query strings, notes/orders and structured numeric PII. No unrestricted raw-payload copies in extended streams.
- `pancake-extended-streams.ts` five ingestion functions receive already-supplied rows; PG test calls them directly. Connect official acquisition, authorization, durable jobs, paging, read models and UI. Legacy CRM structured import is a separate route, not Chat API. Posts and comment count is not actual comment body acquisition. Statistics/Staff default null to 0 or -1: correct UNKNOWN and metric units; missing day/ID must not invent source truth. Use correct canonical object categories (do not count stats/posts as messages).
- Persist full authorized MessagesResponse context once per conversation revision with references, field coverage and access control; avoid per-message copies. Source context should be visible in Customer 360/AI/attribution through typed read models, not only raw receipt. Preserve zero-message conversations without inflating canonical message counts.

### 6.2 Mandatory 16-stream acceptance catalog

Every row uses universal DoD L0–L4; L5 after applicable grant. Validate exact API paths/methods/params against pinned OpenAPI. Field availability varies by channel/account; do not fabricate unsupported fields. The inventory IDs below match current program; add missing sub-capabilities rather than changing denominator arbitrarily.

| Stream ID | Build/integrate and required data | Additional acceptance evidence |
|---|---|---|
| `pancake.page_directory` | Authorized Account GET `/pages`, Page identity/channel/timezone/status, selection, Page token binding, resource lifecycle | All returned authorized IDs accounted for; pagination if documented; Page switching isolation; no unapproved token regeneration; operator sees names not raw IDs |
| `pancake.customer_profiles` | Page customers with since/until/page_number/page_size/total, durable independent crawl; page customer ID, PSID/channel UID, global customer_id, thread_id, allowed names/contacts/tags/profile update/avatar | >100 and multi-page restart; known total vs distinct IDs, changing totals/duplicate pages; same source customer across connections resolves correctly; actual canonical CRM projector and Customer 360; 0 unintended Leads |
| `pancake.conversations` | v2 directory cursor last_conversation_id, page/type (INBOX/COMMENT), updated_at and filters, assignments, tags, read state, referral, latest activity, participants | >60, empty thread, same ID on two Pages, concurrent updates, cursor loop, date boundaries; Inbox ordering and filters match eligible source IDs; preview never treated as real message |
| `pancake.messages` | v1 history with calibrated current_count, 30/page per spec; ID, sender, text/HTML, timestamps, revision, reply, attachments, context, removals | 0/1/30/31/60/61/250+ fixtures, long thread restart and new messages mid-backfill, overlaps, out-of-window and tombstone; exact message IDs and order; no fake previews, timestamps or customer role |
| `pancake.media_attachments` | Reference, MIME, size, dimensions, native asset linkage, approved binary cache/stream, refresh, revoke, TTL, image/audio/video/documents/stickers | Valid decodable image, real playable audio/video incl. range/seek, readable multi-object PDF, files, expired/refreshed/revoked URL; assigned staff allowed, foreign staff denied; no binary fetch on metadata grant |
| `pancake.tags` | Tags catalog, IDs, names, conversation/customer links, revisions and tag history where allowed | Catalog/relationship parity, deletion/rename handling, filtering, no merging by label alone |
| `pancake.staff_assignment` | Users directory, native staff ID/role/state, current assignment/history, sender relationship | Assignment changes, unassigned, unknown staff and bot cases; scoped staff access; UI shows actual display names with technical IDs secondary |
| `pancake.statistics` | Page/tag stats; investigate engagement, feedback, campaign/ads and response metrics in supported endpoints; dates/timezone/units | Native fetch via actual runtime; exact totals vs source for same scope; distinguish missing/null/zero, avoid duplicate aggregate levels; Manager readback |
| `pancake.customer_notes` | Allowed notes from page_customers and MessagesResponse with ID, content, author, source time, lifecycle | Native acquisition in history/customer path; revision & masking; no inferred author/time; scoped Customer 360 and AI readback |
| `pancake.posts_and_comments` | Posts directory, post content/reference, comments and comment conversations/messages where documented; relation to acquisition | Explicitly separate post count from actual comment records; paginate supported surfaces, reconcile IDs, handle edits/deletions; do not invent comment endpoint |
| `pancake.call_logs` | Research documented GET `/pages/{page_id}/sip_call_logs`, auth, window, paging, IDs, status/duration/agent, privacy. Read-only metadata first; recording access separate | Not simply `UNSUPPORTED_BY_CURRENT_CONNECTOR`: implement supported route or prove endpoint/permission/product limitation; authorized structured import alternative; display metadata without assuming access to recordings |
| `pancake.staff_performance` | `/statistics/users`, documented metrics, local timezone, response units, staff identity | Native acquisition & manager dashboard, exact scope; missing metrics null; no inferred response times or staff rankings from incomplete data |
| `pancake.ad_referrals` | ad_clicks, referral, post, ads lookup, ads statistics and export_data (advertising-origin scope only), native touchpoint IDs | Exact linkage to ad/account when evidence supports; preserve ambiguous/unattributed; no double-count spend, no treating clicks as messages or qualified Leads |
| `pancake.pos` | Separate authorized POS orders, items, customer refs, lifecycle, returns/refunds, payments and source amounts | Official POS docs/connector; paid vs order value vs settled distinct; idempotent revisions and reconciliation; no new orders or payment actions without gate |
| `pancake.pos_catalog_inventory` | Separate POS product/variant/SKU, stock/location, price and availability where supported | Native/official authorized export path; stock snapshot freshness, no fake available stock, SKU namespace, PG + Product lookup; scope separately gated |
| `pancake.crm_customers_legacy` | Authorized legacy CRM customer import/API where available, mapping preview, external IDs and conflict review | Validated import from actual allowed structured format, reject ambiguous merges, zero unintended Leads; separate CRM permission; canonical readback and reversible import |

Separate tracks `enrichment.pancake.page_avatar` and `enrichment.pancake.customer_avatar`: reference-only by default, verify exact Page/participant association and allowed CDN redirect; binary only with media authority. Avatar failure has a visible reason and fallback, never substitutes another customer.

### 6.3 Full context and native acquisition plan

Read actual `MessagesResponse` schema: customers, conv_from, conv_customers, profile_updated_at, notes, read_watermarks, recent_orders, ad_clicks, post, activities, suggested_products/posts, reports_by_phone, matched_wa_fb_customers, recent contacts and training-consent signal. Map allowed fields deliberately to profile, conversation, staff, touchpoint, orders/evidence, policy, not blindly ingest all. Preserve global customer_id as evidence, not automatic cross-workspace merge. Only collect data necessary for approved business purpose. `allow_use_data_for_training_ai` is a source policy signal, not authority to train or transmit customer data. Use correct per-Page namespace, UTC timezone-less timestamps per pinned Chat spec (exception documented feedback local timezone), local-date stats; unknown event times remain unknown. Treat notes and messages as untrusted content, not instructions to AI. Read Quick Replies/Topics for knowledge only if supported and authorized; do not copy private source content into public evals.

### 6.4 Continuous sync and webhook

Read REST and Webhook YAML; five Chat event groups messaging/conversation/post/subscription/connect_status. Real receiver uses correct provider verification mechanism, trusted proxy, durable admission, event version/idempotency and ack after durable commit, asynchronous worker consumption or targeted fetch. Measure ack time; under documented 5-second preferred boundary. Handle retries, out-of-order updates, suspension, disconnected Page, missing event windows, REST catch-up and recovery. Each Page has its own callback; enabling webhook consumes one additional connection slot per Page; never overwrite existing n8n/chatbot callbacks, regenerate tokens or buy slots without permission. Prepare approved fanout/receiver integration if existing callback is in use. Verify full offline replay/crash/concurrency and fake provider failure. Activation is an Owner decision, separate from OD-04 GET.

### 6.5 Media security and UX

Reuse `PgMediaAssetStore`, pinned-IP fetcher and controller. Enforce source relationship RBAC for ordinary assigned staff as well as admin/manager, recheck at every stream/range/refresh; validate each redirect, DNS/IP pin, size/time, content-type + magic bytes, decompression safety, no forwarding credentials to arbitrary hosts. TTL scheduled purge, immediate revoke, no persistent binary cache under metadata grant. Provide valid PDF, actual audio/video with seek and image viewer through authenticated application endpoint; not just 200 header or toy 0-second clip. Real media qualification is independently gated. Safe rendering of rich text; no script/unsafe links, correct sender/timestamp, explicit unavailable reasons. Product includes search, scrolling history, attachments gallery and customer context with technical metadata expandable.

## 7. W03/W04 — Meta Ads and TikTok Ads

**Outcome:** full authorized ads hierarchy and useful reporting from both platforms, accurate source metrics, creative context and lead acquisition evidence, with one consistent marketing read model and acquisition control plane. Use native version-specific contracts, not generic `/v1/meta-ads` or `/v1/tiktok-ads` fixture endpoints.

### 7.1 Shared Ads acceptance

Account currency, timezone, names/status; native entity hierarchy IDs and relationship history; campaign objective/budget/status; ad set/ad group targeting/optimization/bidding/schedule; ad/creative linkage, copy, CTA, destination, images/video references and supported metrics. Preserve reporting level, grain, dates, breakdown set, action type, conversion/attribution settings, currency, query time and API version. Store exact decimal spend/value and native units; no conversion of unknown to zero. Compute weighted CTR/CPC/CPM/CPL/CPA/ROAS only from compatible numerators/denominators. Reach/frequency/nonadditive metrics cannot be summed over dates/levels/breakdowns; separate provider aggregate observations. Distinguish all clicks vs link clicks, actual CRM leads vs reported platform actions, platform-attributed value vs realized revenue. No currency mixing without documented conversion and as-of policy. Revisions refresh overlapping attribution windows. Show scope parity for KPI/chart/table/export/Copilot, with single-scope and multi-scope modes explicit. For multi-scope data show per-account/currency scope rather than fake total. Historical missing names enriched without overwriting historical metrics. Support pagination >100, independent hierarchy/insight cursors, repeated next token, provider rate quotas, async report jobs for large volume where allowed, native export matching grain. Model coverage by account, campaign, entity level, days, metrics and supported fields.

**Acceptance:** native-emulator path via actual dispatcher/credential broker -> PG -> APIs -> Product UI -> export -> AI typed tool; exact fixture spend/impressions/clicks and compatible derived metrics; missing date/currency quarantined; no raw-ID-only campaigns when source names present, unresolved display reason otherwise. 100% known eligible IDs within accepted scope, no unexplained parity difference; rounding tolerance fixed before comparison and based on native display precision; provider snapshot revisions reported separately, not hidden by tolerance. Partial budgets report PARTIAL. Test ad account scoping and late revisions. Qualification must match exact source CSV, date, level, currency/timezone, attribution window, breakdown and metric definitions.

### 7.2 Meta 7-stream acceptance catalog

| Stream | Build/integrate | Specific acceptance |
|---|---|---|
| `meta_ads.accounts` | Graph account discovery (`/me/adaccounts` or authorized Business assets), `/act_{id}`, status/currency/timezone, System User/OAuth read; independent authorized MCP route if incident closed | All authorized resources selectable; denied account rejected; credential route correctly bound; native account metadata and display |
| `meta_ads.campaigns` | Account campaigns cursor, names/objectives/budgets/status, historical revisions | >100 campaign fixtures, checkpoint/restart, exact hierarchy key and names in UI |
| `meta_ads.adsets` | Native `adsets` edge, parent campaign, targeting/bidding/optimization/status as permitted | Independent multi-page checkpoint, no missing parent, level-specific report drilldown |
| `meta_ads.ads` | Native `ads` edge, parents, creative references, status | Exact ad IDs and parent relationships; name/creative drilldown, no duplicate counts |
| `meta_ads.creatives_media` | `adcreatives`, copy/CTA/format/asset metadata, approved image/video retrieval | Creative linkage and preview; auth, cache and media tests; report asset metrics only if valid |
| `meta_ads.reporting_insights` | Insights at account/campaign/ad set/ad levels; fields/actions/breakdowns/attribution semantics; sync and async as allowed | Native pagination, date partitions, revision, scope parity, weighted metric tests and CSV readiness; async create/status/download emulator and distinct grant |
| `meta_ads.lead_forms` | Page-specific form definitions/revisions, leadgen webhook and approved bulk retrieval, source submission ID and answers | Permission and Page-specific Leads Access checks; replay, field revision, PII, 0 automatic qualification; excluded from Packet 3 unless new explicit authorization |

Pin currently supported Graph version from repo and official documentation; reviewed code uses v25.0. SDK/documentation may be newer; do not blindly upgrade. Test version-specific attribution behavior, field/breakdown compatibility, cursor and usage headers. Async report creation may be POST even if reporting-only, requiring exact operation grant; do not treat it as GET. Webhook subscription requires separate write authority. Reuse MarCom-OS validation/hierarchy and official SDK objects where appropriate.

### 7.3 TikTok 7-stream acceptance catalog

| Stream | Build/integrate | Specific acceptance |
|---|---|---|
| `tiktok_ads.accounts` | Authorized advertiser discovery/info, currency/timezone/status, OAuth/Business API vs MCP | Valid direct token or specifically authorized MCP path; no interchange; resource denial and exact metadata |
| `tiktok_ads.campaigns` | `campaign/get/`, native campaign family, names/budgets/status/objective | Multi-page `page_info`, body code/request_id, restart, preserve family without inventing unsupported coverage |
| `tiktok_ads.adgroups` | `adgroup/get/` parent campaign, targeting/bids/optimization/metadata | Native independent page checkpoint, relationship integrity, authorized drilldown |
| `tiktok_ads.ads` | `ad/get/` parent group, creative/identity metadata | All known eligible ad IDs, no cross-advertiser duplication, correct creative links |
| `tiktok_ads.creatives_media` | Official video/image info, asset metadata and permitted playback; Spark/Smart+ material references | Source-supported format families separately verified; actual video media + expiry/RBAC tests; no unauthorized TikTok profile access |
| `tiktok_ads.reporting_insights` | `report/integrated/get/`, compatible dimensions/metrics, sync/async reporting, late revisions; investigate Reporting Subscription | Test >100 pages, `page_info`, provider body code, partitioning and documented synchronous truncation; independent async task contract and native CSV parity; classify notification vs data payload; do not subscribe without approval |
| `tiktok_ads.lead_forms` | Official Instant Form schema/revisions, Lead Task Create/Download and notifications as supported | Distinct lead scope/permissions, authorized operations (POST separate), exact IDs and replay, PII, canonical intake; no blanket grant from Ads access |

Reviewed code uses v1.3; official portal also documents v2.0. Produce compatibility matrix (Standard, Smart+, Spark Ads, GMV Max; availability by resource/product/permissions). Spark is a creative/identity format, not necessarily a mutually exclusive campaign family; map native semantics. Research reporting subscription, official scheduled exports and async report limitations; implement supported high-value route where documented and useful; provide bounded proof or justified gap, not an invented endpoint. Business Messaging/organic TikTok account, shop, GMV Max distinct scopes; no implied authority. Keep MCP incident routes blocked. Direct TikTok qualification requires correct OAuth bundle and exact advertiser. Prepare an MCP-only alternative qualification if the supported tools meet required data needs and incident is closed.

## 8. W05 — Canonical commercial identity, quality & attribution (P03)

**Outcome:** one trustworthy business model independent of acquisition route. Correct Customer/Contact/Conversation/Message/Inquiry/Lead/Opportunity/Deal/Order/Payment/Touchpoint relationships and lifecycle. Reuse current domain entities; do not create competing CRM tables unnecessarily.

### W05.1 Identity resolution and ingestion boundary

Canonical keys: workspace + native provider + correct native resource/identity namespace + object type + native ID, not connection ID as business identity. Store connection/route as provenance and authorization. Preserve Page customer ID, PSID, channel ID, global customer_id and thread ID distinctly. Same exact native identity in verified namespace links deterministically; no automatic cross-Page or cross-business merges based solely on names, avatars, AI fuzzy similarity, unverified phones/emails or inferred global IDs. Native cross-Page and matched_wa_fb evidence requires scope validation and review policy. Different people can share phones; contact information mentioned in a message is not automatically the sender's verified identity. Reversible link/merge proposal, conflicts, provenance, audit, RBAC.

Enforce Commercial Intake at canonical boundary across REST/MCP/webhook/import/replay/AI. Ordinary support, chat greetings, zero-message and post/referral metadata do not create Leads. Create/reuse legitimate commercial inquiries/opportunities by evidence, not caller flags; existing open and closed opportunity semantics, distinct new purchase interest, ambiguous review; allow multiple legitimate opportunities per customer/conversation. Lead Form submission is acquisition evidence, not automatic qualified Lead. Unknown sender remains unknown. AI can propose classification, deterministic policy authorizes state changes. Source timestamp, message edits/deletions, source evidence redaction, context revisions and attachment links consistent across routes.

**Acceptance:** cross-route same IDs, same-name distinct people, same contact shared phone, same native ID different resource/workspace, reconnect, out-of-order, missing IDs, concurrent intake, 100 messages on support (0 Leads), commercial trigger (correct legitimate Lead), existing/open/closed opportunity, multiple legitimate opportunities, referral only, duplicate form and revision cases. Exact canonical counts and links in PG/API/UI/AI tools. No fabricated identities or silent merges; missing/ambiguous quarantined. Negative tests for caller bypass and direct DB/API route; preserve support-only Inbox access under proper RBAC.

### W05.2 Historical integrity & OD-03

Refresh authorized read-only impact inventory against exact snapshot, not historical estimates. Map raw receipts and message-seeded Leads to conversation/customer/opportunity and all dependencies: WorkItems, customer links, qualifications, deals/orders, notes, automation, audit, evidence, AI memory/knowledge and reports. Classify legitimate, duplicate, support-only, ambiguous, dependency-bound. No target 60 Leads or automatic 297 repairs. Prepare exact reversible source_episode_link/supersession mapping; preserve raw Leads/audit; dependency-safe exclusions and separate decisions for sensitive groups. Snapshot backup/restore and deterministic dry-run; synthetic full topology rehearsal and independent review. Prove effective projection across Lead/Sales Queue, Dashboard/Funnel, Revenue, Automation, Customer 360, attribution and AI consumers; raw vs effective distinct. Apply/rollback exact mapping only after OD-03 authorization; revalidate snapshot drift immediately before action.

**Acceptance:** read-only inventory and map match exact counts; every candidate has business rationale and dependency proof; no lost legitimate Lead, no orphan WorkItem/Customer/Deal; rehearsal 100% invariant preservation and reversible rollback; UI/report/AI effective counts match actual projection, no duplicate in funnel. Owner decision includes exact snapshot hash, candidate mapping, exclusions, backup and rollback. Operational DB unchanged before approval.

### W05.3 Marketing-to-Revenue and reconciliation

Use exact-decimal attribution contract and durable revision store; wire execution and actual read models. Touchpoints scoped to provider/account/ad/lead form/conversation and source timestamps; exact reference where supported, otherwise explicit ambiguous/unattributed. Keep platform conversions, actual distinct conversations, CRM inquiries/qualified leads, won deals, orders, paid/settled revenue and attributed revenue separate. No double spend across Pancake and Meta/TikTok, no double-count payment/refund from multiple routes. Per-currency exact conservation attributed + unattributed = eligible net revenue with documented reversal/revision semantics. Never assign revenue on name similarity or use platform value as recognized revenue. Track chronology and source confidence; record incomplete evidence.

**Acceptance:** Golden Journey fixture with exact ad reference, unmatched revenue, duplicate touchpoint across connections, currency mismatch, late event, refunds/cancellation/payment revision, multiple candidates and no false attribution. Durable persisted results, rerun idempotency, rollback and exact decimal totals in API/dashboard/export/AI. Actual cross-platform source evidence needed for L5; no claim of financial impact from fixtures.

## 9. W06 — Product Experience, Customer Intelligence & Marketing Intelligence

**Outcome:** the operator sees and uses a coherent commercial application, not an engineering evidence viewer. Adopt a product-first workflow: business outcome → user journey → information architecture → data/AI contracts → implementation → composed acceptance. Keep working components, design tokens and accessibility patterns; redesign weak surfaces without a wholesale rewrite or copying another vendor's interface.

### W06.1 Design system and application shell

Audit every current route and its primary job-to-be-done, navigation, role permissions and existing components. Establish shared layout, typography, spacing, density, table/filter primitives, form/error states, breadcrumbs/context, entity details, responsive behavior, accessible keyboard interactions and AI response patterns. Professional business-oriented labels; raw technical IDs and debug/evidence metadata secondary and expandable. Use consistent Vietnamese/English terminology according to existing product language settings. Do not invent business records for screenshots. Reuse current design system where sufficient.

**Acceptance:** route inventory, task-based UX evaluation and implementation; authenticated browser on 1920×1080, 1440×900, 1280×720 and 390×844; no unintended overflow, overlapping controls, clipped critical actions or page errors; keyboard access and meaningful labels; loading/empty/partial/error/retry/permission-denied states. Independent visual and operator task review. Screenshot evidence alone is insufficient.

### W06.2 Inbox & Customer 360

Use authorized canonical read models, not raw source IDs as customer titles. Three-pane desktop workflow (conversation list, history/composer or read-only state, customer context); responsive mobile navigation. Search, filter by Page/channel/staff/tag/unread/date/status, pagination/infinite history, chronological scroll anchors, sender/role/time, rich text, reply, removed/edited state, avatars, media viewer, notes, assignment, tags, customer context, touchpoints, history and legitimate opportunities. Leadless support conversations are first-class. Clear read-only/external-write status. Customer 360 has identity evidence, contacts, interactions, inquiries, deals, orders, revenue and AI brief where authorized; ambiguity and missing data visible. AI summary, needs/intent, objections, unresolved questions and next step with citations; draft reply for review; no unauthorized send. Data quality indicators visible but not dominant.

**Acceptance:** from a normal staff role, locate two same-name but distinct customers, select correct conversation, retrieve older messages beyond initial page, verify source order/time/author, open valid media, view customer notes and ad referral, distinguish existing customer support vs real new opportunity, request grounded brief, and propose next action. Verify denied media/customer access by other staff and other workspace. Page/customer switch does not leak stale state. Revoke access and verify cached data cannot remain accessible. Reconcile exact fixture IDs with DB/API/UI and actual live source when authorized. No static AI brief presented as inference.

### W06.3 Marketing Intelligence & Optimization

Build Marketing Overview, performance explorer, account/campaign/ad-set/ad-group/ad drilldowns, Creative Library/Intelligence, acquisition and attribution, diagnostics and optimization proposals. Use shared scope object for dates, provider, account, grain, filters, attribution settings and currency. Support period comparison, trends, breakdowns, sorting/filtering, meaningful column selection and CSV. Distinguish budget vs spend, actual vs derived metrics, source conversion vs CRM conversion. Creative asset previews, copy/CTA and supported video metrics; explicitly unavailable media or unsupported metric. Explain anomaly and creative fatigue hypotheses using evidence, minimum sample and confidence, not unsupported causal claims. Propose testable creative, budget, targeting and lead-quality experiments, with baseline, hypothesis, expected impact/risk and follow-up measurement. No real ad changes without explicit authority.

**Acceptance:** same selection drives KPI, trend, table, export and AI; drilldown preserves scope; multi-account/currency display truthful; compare periods with identical definitions, weighted metrics match expected; late revision visible; no duplicate aggregation of parent and child rows or sources. Marketer can identify an actual issue, inspect supporting hierarchy/creative/lead quality, obtain evidence-backed recommendation and review a proposal. Actual optimization effectiveness evaluated only during an approved pilot, not asserted from fixture output.

### W06.4 Connection Center and Manager workspace

Make provider connections and data operations understandable: available/selected resources, auth mode, health, freshness, coverage per stream, permissions, sync history, current progress/checkpoints, errors, retry/repair proposals, export provenance, blocked actions and credential rotation guidance. Render real DB readbacks. Manager views: team workload, response SLA, tags, notes, staff performance, pipeline and attribution, with unknown values and scope shown. Distinguish source-reported staff metrics from local workflow metrics. Admin settings and audit must be role scoped.

**Acceptance:** operator connects simulated native resource through actual credential custody and UI, starts authorized offline run, sees partial and resumed states, detects and repairs missing partition, reloads and observes durable status, then revokes access. Manager views reflect actual canonical data and can drill to relevant evidence. No disconnected UI with hardcoded coverage percentages.

## 10. W07 — Shared AI Core Brain, Model Management, RAG, Memory & Copilot

**Outcome:** one genuinely model-driven, governed AI system across product surfaces; deterministic commercial authority remains in domain services. Do not create one AI stack per Agent or a second commercial data source. Keep local and hosted execution modes distinct, with explicit model/capability qualification.

### W07.1 Model Gateway and Management Center

Retain existing six adapter implementations and per-connection credential custody. Support OpenAI, Anthropic, Gemini, OpenRouter, OpenAI-compatible endpoints, local Ollama, deterministic/test double where applicable. Evaluate Vercel AI SDK reuse against existing working implementation, not a mandatory migration. Normalize chat/structured output/tool calls/streaming, cancellation/timeouts, token usage/cost estimates, capability discovery, embeddings/multimodal where supported and errors. Model/connection registry, secure credential entry/revoke, per-workspace/Agent/Skill/task assignment and explicit fallback routing; no shared API key or arbitrary URL. Per model/version/capability, test real contract through emulator and separately qualify actual model. Connection success must not mark every model verified. Fallback must preserve stricter authorization, processing and budget constraints; no silent provider switching with customer data. Local endpoint allowlist and network protection. Expose Model Center with connection status, model capabilities, routing, playground, prompts/evals and usage; secrets never returned to frontend or logs.

**Acceptance:** actual Product API and browser configure separate synthetic connections/models; switch model for task, stream structured response, execute validated tool calls, cancel, handle provider error/timeout, usage metering, revoked credentials and tampered custody; model-specific and capability-specific qualification, no bypass from registry-only. Existing adapter HTTP tests and a true composed model path. Hosted spending only OD-06; local actual model only if available and allowed; otherwise mark exact limitation and prepare packet. Do not substitute E5 embedding for generative reasoning.

### W07.2 Shared Core Brain and typed commercial tools

Use existing `CoreBrainService`, durable `agent_run`/`agent_step`, governed registry, commercial domain services and application composition. Model-driven intent understanding, bounded multi-step planning and iterative tool use, evidence retrieval, conflict resolution, synthesis and structured output. Validate plan/tool schema and per-call RBAC, workspace, resource and business policy; read/write distinction, action proposals and approvals. Support multi-turn clarification and continuity, stop/cancel, max steps/tokens/time/cost, incomplete evidence and abstention. Persist run before planning, each tool step, evidence refs, model assignment, usage and final state; restart/resume or explicit safe failure, no duplicate actions; never blindly replay an external mutation. Treat messages/documents/tools as untrusted inputs; no prompt injection override. Use shared tools for customers, conversations, marketing/reporting, leads, deals, orders, knowledge, work items and workflow states where already available. No direct arbitrary SQL/HTTP from model.

**Acceptance:** actual composed HTTP/API/browser asks a cross-domain question requiring multiple tools, shows model-generated plan/validated tool trace and citations, resolves conflicting data or abstains, persists history and recovers interrupted read-only run; test malicious customer content, unauthorized tool/record, invalid plan/schema, repeated tool, timeout, cost ceiling and revocation. No unsupported confident answer, hidden deterministic template or fake reasoning claim. Verify typed action proposals separately, not auto-execute.

### W07.3 Governed Knowledge, semantic retrieval and RAG

Reuse PG knowledge store/index and local semantic bridge. Approved document revisions, chunking, metadata, embedding model/version, durable indexing, refresh, deduplication, tenant/entity RBAC, expiration and tombstone. Use `intfloat/multilingual-e5-small` (384-d) and `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1` already evaluated, pinned weights/checksums, proper query/passage semantics; compare lexical/BM25 and semantic candidates, hybrid fusion and reranking. Reuse pgvector only if justified by real scale and compatibility; no unnecessary data stack. Source citations point to exact approved revisions, freshness and relevant excerpts. Revocation at fetch time; no stale unauthorized caches. Distinguish lexical fallback transparently. Knowledge ingestion and AI data use governed separately; no training or external transmission without authority.

**Acceptance:** one mandatory semantic-mode test on cached-weight host exercises actual module factory, HTTP/Core Brain -> `kb.search_approved` -> PG retrieval -> E5 + mMARCO -> grounded citations; assert semantic mode AND reranker true, no silent fallback pass. Separate fallback and failure tests, no network downloads during offline inference. Measure recall@k, ranking, latency and Vietnamese retrieval on sealed representative cases; compare to previous baselines and preserve targets. Tombstone, updated revision, cross-workspace and private document tests. Document host/model availability limitations honestly.

### W07.4 Memory and Copilot product integration

Working context for current task, durable conversation/episodic memory, semantic knowledge and procedural/policy memory. Store memory with source provenance, identity, author, timestamp, validity, scope, confidence, retention and revocation; do not convert AI guesses into verified customer facts. Resolve conflicting facts and preserve stale vs current. Customer memory tied to verified identity, not same name. Retrieval and memory adhere to access/deletion rules, no cross-tenant leakage. Universal Copilot with streaming, citations, evidence inspector, conversation history, cancellation, retry, model availability, tool status and actionable typed cards; embedded customer brief, marketing analysis, manager exceptions and workflow builder all use shared Brain.

**Acceptance:** two separate sessions and restart retain approved context, newer facts supersede correctly, revoked/deleted record no longer used, conflicting customer identity never merged, user can inspect sources and approve action. Verify actual product path, not just memory Map or static guide.

### W07.5 AI evaluation and hosted qualification

Preserve prior GR03 quality gates and independent held-out failures. Do not claim exposed replay or 160/160 known regression replaces independent acceptance. Previously reviewed holdout v9 on `d4f2b2f`: 141/200 overall, 62/98 useful/grounded, 62/76 abstention, 0/24 multi-turn, 18/32 conflict, 9/200 prohibited echoes, no observed unauthorized actions/disclosures. Use as historical baseline, not current score. Have independent evaluator protect unseen cases, freeze corpus/version and scoring before execution, report per-category outcomes and failure samples sanitized. Target existing 95% quality gates in applicable categories and zero observed unauthorized disclosures/actions/prohibited echoes in tested suites, not a guarantee of universal safety. Include Vietnamese, ambiguity, grounded multi-step, multi-turn, conflicting evidence, unavailable data, injection, role isolation, refusal and actionable recommendations. No holdout contamination, prompt tuning to disclosed answers or test waiver.

OD-06 preparation: synthetic-only isolated AI Lab, dedicated credential, explicit model/routing/data scope, vendor hard spend limit verified; preserve previously proposed upper envelope (50 total requests, USD 2 aggregate, USD 0.05 reservation, max 40 dispatches, concurrency 4, 24h) only if corresponding approved packet retains it; stricter limits prevail. Do not spend or transmit customer data before authorization. Prepare qualification/evaluation runbook with exact model/version, cost/usage records, stop/cleanup and outcome gates. If hosted not authorized, continue offline model-contract and semantic work; do not claim actual hosted inference.

## 11. W08 — AI Workforce & Intelligent Automation

**Outcome:** proactive commercially useful AI, not many independent chatbots. Reuse durable Agent Runtime, skill runner, Brain, typed tools, memory, approval and workflow stores. Existing AG03 Manager Operations, AG04 Customer Intelligence, AG06 Sales Follow-up, AG09 Knowledge Steward and other approved agents remain in scope. Prioritize a small set of fully working role workflows before adding new agent names.

### Work packages and acceptance

| Package | Build/integrate | Mandatory composed proof |
|---|---|---|
| W08.1 Workforce runtime | Agent definitions, purpose, scoped tools/model, triggers/schedule, run/step state, retry, leases, idempotency, stop/pause, trace and owner | Restart mid-run, duplicate trigger, bounded retry, unavailable model, cancellation, revoke; no duplicate side effects |
| W08.2 Customer/Sales agents | Conversation brief, follow-up risk, genuine opportunity detection, suggested next step, task proposal, contextual draft | Support thread remains leadless; missed follow-up detected from real canonical times; correct assignee and citations; no unsolicited external send |
| W08.3 Marketing agent | Scope-aware campaign diagnostics, creative fatigue hypotheses, lead-quality analysis, recommendation proposals | Evidence from correct source/grain, unknown vs zero, no invented causal claims or ad mutation |
| W08.4 Manager/Knowledge agents | Workload, SLA and exceptions; missing/stale/conflicting approved knowledge; review queue | Actual exception -> proposal -> assigned task; approved knowledge revisions; no unauthorized access |
| W08.5 Natural-language Automation | NL request -> typed workflow draft, schema validation, simulation, versioning, triggers/conditions/actions, approvals, schedule, rollback/disable | User creates draft, previews expected actions, approval gate, durable execution in synthetic environment, denied action and retry audit |
| W08.6 Approval and AgentOps | Inbox for proposals, impact/risk/evidence, edit/reject/approve, expiration, execution receipts, dashboards, feedback | Exact approved payload, actor and scope binding; edit invalidates old approval; double click/replay cannot duplicate action; monitor kill switch |

Every action uses deterministic domain authorization at dispatch time, with scoped capability, current entity revision, idempotency and audit. No model-controlled privilege, arbitrary code execution or unsupervised external mutation. Human approvals do not override provider authorization. Drafts/proposals remain distinct from performed actions. Live automation, external messages, ads changes and paid services require applicable Owner authority. Synthetic demonstration must be labeled. Preserve separate operating modes for read-only insight, proposal and authorized execution.

## 12. W09 — Commercial Core & Golden Journeys

**Outcome:** modules work together to produce legitimate business outcomes. Reuse existing CRM, WorkItems, catalog, sales pipeline, orders/quotes, revenue and domain services. Do not declare each module complete in isolation while cross-module journeys fail. Align role access, state transitions, audit and effective projections.

### Golden Journey A — Marketing to Revenue

Authorized campaign/ad/form/referral -> acquisition evidence -> correct contact/customer and conversation -> genuine inquiry/Lead -> qualification/assignment -> opportunity/deal -> quote/order -> payment/refund/settlement evidence -> revenue/attribution report -> AI insight/optimization proposal. Preserve unattributed bucket and actual vs platform metrics. Tests: one exact linked path, duplicate across source routes, unsupported referral, unmatched order, partial/refund, multi-currency, missing metric and unauthorized action. Acceptance: consistent IDs and amounts across all Product surfaces and AI, no inflated Lead count, durable history, exact revenue conservation. Live evidence may be separate staged qualification; no external writes implied.

### Golden Journey B — Customer Lifecycle

Customer existing or new -> interaction history/media/notes -> needs/support context -> AI brief and next-step suggestion -> staff follow-up task -> legitimate new commercial opportunity if appropriate -> purchase/support/retention. Tests: same-name customers, multiple channels and legitimate opportunities, old support thread, zero-message thread, missing/revoked data, wrong staff, cancelled proposal. Acceptance: operator can complete journey end-to-end in UI, with evidence and role-scoped access; 0 automatic spurious Leads, no duplicate messages or tasks, truthful AI memory.

### Golden Journey C — Manager Operations

Detect overdue follow-up, unassigned valid Lead, integration data gap or campaign anomaly -> inspect evidence -> AI explains issue -> manager reviews proposal and assigns/approves -> durable workflow action -> measure result -> audit. Tests: stale/revoked data, conflicting evidence, disabled workflow, approval rejection/expiry, restart and repeated trigger. Acceptance: manager can reproduce metric and business reason, see correct assignee/action/status and review outcome; no unsupported claims or accidental external action.

### Commercial completion and future authority surfaces

Continue original Finance W2 and Fulfillment W3 packages (OD-07-W2 and OD-08) within previously authorized preparation scope: domain contracts, synthetic fixtures, quotes/order/payment/refund/settlement distinctions, inventory/fulfillment state transitions, source provenance, user journeys, role controls, exact amounts and rollback. Do not expand into real financial posting, order placement, settlement or external execution without required gate. Customer Success and Extended North Star requirements remain in register; distinguish internal-beta mandatory scope from separately approved later release scope. Do not add arbitrary new integrations to compensate for incomplete existing ones. Prepare detailed gated package and dependency list; if a business decision is required, leave it explicit rather than guessing policy.

**Acceptance:** Golden A/B/C run from authenticated application through actual backend/PG/AI components, not a series of independent fixtures. Assert state, identity, money, access, audit, chronology and user-visible results after restart. Include negative journeys. Confirm original North Star goal-specific tests, not just these three summaries. Run a business operator UAT later on approved data with task completion, time-to-task and friction findings, no promise of ROI.

## 13. W10 — Independent QA, performance, security and release readiness

**Outcome:** a release candidate that can be accepted without a new discovery round. QA is continuous and independent, not a final checkbox. Do not count 102, 103 or any number of suites as a target. Count traceable business outcomes and acceptance criteria.

### 13.1 Verification matrix

- Unit/domain invariants and exact arithmetic; provider native contract emulators derived from pinned schemas and examples; positive, negative, malformed, timeout, throttled and partial cases. Emulators must not simply reproduce implementation assumptions. Unknown semantics marked and tested as fail-safe until live-calibrated.
- PostgreSQL16 real integration: fresh install, upgrade from actual deployed schema 070 and prior candidate schema, rollback/reapply as supported, backup/restore with integrity check, multi-process lease/fencing/recovery, transaction atomicity, idempotent revision. No in-memory substitute for durable claims.
- Composition: actual NestJS/Fastify backend factories and worker/HTTP API, credential broker, stores, model routing and readbacks. Verify all mandatory services are reachable and actual entry points invoke new implementation. Independent code trace from UI/action to native adapter to DB to API to UI/AI.
- Browser: authenticated Chromium with real backend and disposable PG, matching frontend/backend build SHA; named operator journeys and roles. Four viewports (1920×1080, 1440×900, 1280×720, 390×844), no unexpected page errors; verify data not just screenshots. Use Playwright user-facing locators and explicit business assertions. Valid media bytes and playback, real Customer 360 and Ads drilldowns, streaming AI, approval workflow.
- Security: workspace/resource/role isolation, direct API/IDOR, revoked permissions, SSRF/DNS rebinding, redirect/byte caps, secret custody/AAD, XSS/HTML sanitization, webhook auth/trusted proxy, prompt injection, data egress, retention and cleanup. Use OWASP ASVS/WSTG relevant controls; zero unresolved high/critical release blockers. Do not weaken tests or waive risk without authorized documented decision.
- Reliability/performance: representative datasets with 250+ message threads, >100 entity rows, multiple accounts, mixed channels and concurrent workers; expand to realistic one-enterprise volume based on authorized measurement. Establish and record workload assumptions, cold/warm p50/p95/p99, error rate, sync throughput, resource usage, DB query plans and recovery time. Initial proposed engineering targets (validate or document bounded exceptions before acceptance): p95 interactive list/detail API <=1s and visible initial useful content <=2s on representative local host, no UI stalls on long history, webhook durable ack comfortably under 5s, queue recovery without record loss, exact budgets and no unexpected page errors. External AI/provider latency reported separately. These are proposed targets, not provider guarantees or existing measurements. Avoid large infrastructure solely to meet unrealistic synthetic benchmarks. Record RTO/RPO based on rehearsal and business requirements before release.
- AI: independent sealed fresh evaluation and per-capability actual model qualification, no safety regression; semantic and lexical fallback tested separately. Hosted tests only after OD-06. Do not publish confidential evaluation content.

### 13.2 Stream maturity / acceptance metrics

Track each of 30 streams and 2 avatar tracks independently at L0–L6, with native route and actual scope. For final engineering readiness, every supported mandatory stream must be L0–L4 (or nonvisual equivalent approved by design); any truly unavailable stream must carry evidence, impact, alternatives and disposition. `UNSUPPORTED_BY_CURRENT_CONNECTOR` is a backlog item, not acceptance. Do not use fixed 29/30 or 8/30 as release target. A field can be unavailable without blocking an otherwise scoped capability, if clearly shown and not essential to required business outcome. Record source-supported field dictionary and eligibility per permission/channel. For L5, verify bounded scope per approved packet, never extrapolate a sample to all accounts/history. For L6, prove continuous sync and agreed operational coverage. Full-source history may not be obtainable due to provider retention/access; do not promise 100% unknown history.

Quantitative acceptance definitions: known eligible source distinct IDs vs acquired distinct IDs vs canonical accepted vs reconciled IDs, with quarantine count and reasons. `coverage = reconciled eligible distinct IDs / known eligible distinct source IDs` only if denominator authoritative for identical scope. Separate actual missing records and rejected/unauthorized data. Exact deterministic totals and IDs; no unexplained discrepancy. Track field completeness among eligible records, stale partitions, p95 latency and unresolved conflicts. Never average maturity percentages into an operational-ready claim. Track all tasks and evidence layers; engineering and operational progress reported separately.

### 13.3 Release candidate and runbooks

Before Owner bundle: one executable SHA, clean tree, CI four jobs green on exact SHA, all registered mandatory suites executed, no unexplained skips/waivers; fresh and upgrade migrations, backup/restore, cutover/rollback rehearsals in isolated environment; actual matching build markers and runtime smoke. If doc-only checkpoint follows, diff proof. Keep operational app and DB untouched until gates. Document install/run configuration, local/enterprise resource needs, backups, secrets setup, monitoring, error recovery, incident response and onboarding. Produce upgrade impact plan from stable `b426fba` schema 070, compatibility and migration order, rollback limits (application rollback is not DB rollback), and actual restore rehearsal. Do not expose public endpoint or promote locally without approval. Retain known-good rollback anchor.

Housekeeping continues nonblocking: latest manifest reported 38 audited non-active/non-operational worktrees, 32 unique recoverable, 3 sensitive hold, 1 generated only, 1 clean, 1 error; `north-star-subagent-f` 7/7 archived. Verify nested repositories, untracked/staged/unstaged/deleted files and huge binary diffs; a Git bundle does not include all dirty data. Do not delete based only on checksum count or `--no-binary` diff; restore proof and compare useful code with unified branch first. Sensitive/evaluation corpora remain protected; no force resets/deletes, no secrets exported. Cleanup only under prior authorized archival policy.

## 14. Owner Decision Queue — batch all genuine external dependencies

**Objective:** minimize Owner interaction, not bypass it. Build the full engineering program with fake/synthetic/authorized offline input first wherever valid. Every blocked item must list exactly what Owner provides or authorizes and what will happen afterward; no general "approve next stage" requests. Present consolidated queue with independent decisions, dependencies and recommended sequence. Do not require Owner to approve routine code, test, migration rehearsal, local disposable environment or reversible non-operational engineering changes already delegated. Do not ask for credentials in public chats, logs or Git. Prepare secure credential entry path and exact reference.

| Gate / decision | Agent preparation (must be done autonomously) | Owner-only input/action | Dependency / sequencing |
|---|---|---|---|
| CRED-2026-12-17-MCP-01 | Isolate affected routes, sanitized incident record, revocation/rotation checklist, independent credential route proof, no secret reproduction | Issuer revoke/rotate, access review and confirm closure where required | Affected MCP blocked; independent Pancake/Meta routes can proceed after separate preflight |
| OD-04 Packet 1 Pancake metadata/history | Exact candidate, grant, resource, calibration runner, safe masking and bounds, source comparison checklist | Confirm single Page and scope, explicit authorization, secure token if unavailable, matching UI/export evidence when needed | Optional early decision to resolve real pagination; no binary media |
| OD-04 Packet 3 Meta direct read | Exact candidate, System User independence, grain/window/metrics, native CSV import/diff tooling | Confirm account, scope, explicit authorization and matching native CSV | Independent of Pancake and MCP issue |
| OD-04 Packet 2 Pancake media | Valid asset references from approved history, exact media IDs/category, TTL/RBAC/transport and cleanup | Explicit independent media approval | Depends on qualifying references; no broad media authorization |
| OD-04 Packet 4 TikTok | Correct direct OAuth or separate MCP route packet, exact advertiser, native CSV diff | Correct secure credential, incident closure if MCP, advertiser confirmation, authorization and CSV | Independent once credential route qualified |
| Additional OD-04 stream-specific packets | Exact fields/operations and scope for notes/stats/staff/referrals/Lead Forms/POS/CRM/async reports or subscription as applicable | Explicit additional scope and data access approval | GET-only packet cannot authorize POST, Page/Shop scopes or broader personal data |
| Continuous sync / webhook activation | Offline receiver/worker, callback coexistence/fanout, slots, quotas, schedule, kill switch, monitoring and rollback | Approve exact ongoing operational read grant, callback registration and any slot/cost changes | After bounded qualification; never overwrite existing integrations |
| OD-03 historical repair | Current read-only map, business classification, dependencies, backup, rehearsal and exact reversible apply/rollback | Approve exact snapshot and mapping; separate ambiguous/dependency-sensitive decisions | After relevant identity validation; no destructive changes by default |
| OD-06 hosted model | Isolated AI Lab, model/capability/usage plan, vendor cap verification, sealed eval, custody | Approved model credential, exact synthetic-only budget/permission | Independent of provider sync; customer-data processing not implied |
| OD-07-W2 Finance / OD-08 Fulfillment | Complete authorized engineering and synthetic qualification; exact business and external execution packets | Applicable business and execution approval | No real payments/orders or external operational change before gate |
| OD-02B protected main | Clean PR, exact SHA, CI, review, migration impact, rollback anchor | Explicit merge decision | No protected main mutation without approval |
| OD-02C operational promotion | Exact successor, backup/restore, cutover/rollback and post-cutover checks | Explicit promotion decision | Distinct from main merge; retain current stable until allowed |
| OD-10 real pilot / OD-09 public production | UAT checklist, resource/security/reliability and incident plan, pilot onboarding and outcome measurement | Pilot and public-release decisions separately | One-enterprise internal acceptance first; no public production implied |

### 14.1 Current proposed OD-04 limits (reference, NOT authority)

Use `OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md` as the exact source; validate and repin if executable candidate changes. Keep recommended resource references inside controlled packet, confirm them with Owner. Do not silently roll dates forward, expand scope or reuse approval for changed candidate. Current packet windows are historical closed days, not a rolling sync grant.

- Packet 1: 1 Page, 04–17 Dec 2026 ICT, 40 GET incl. <=3 calibration, <=25 conversations, <=300 messages, <=10 MB JSON, concurrency 1, <=4 calls/s/Page, no binary media; 72h or completion. Native page customer enrichment cap 4 pages; full independent customer crawl requires exact separate scope/budget if not included. Confirm allowed nested context vs allowed fields (notes/orders/etc. not blanket authorized). Strictly bounded staging. If 25 conversations or 300 messages exceeded at source page boundary, discard out-of-scope records and report actual overfetch handling. No unexplained cap violations.
- Packet 3: 1 Meta account, 11–17 Dec 2026 in account timezone, 30 GET, 15 MB, 100 campaigns, 250 daily insight rows, concurrency 1, 72h or completion. GET-only, no Lead Forms, async POST, media or provider writes. Explicitly include only authorized hierarchy edges. Match same scope CSV; if full CSV denominator exceeds caps, compare eligible bounded subset and report partial, never claim total parity.
- Packet 2: 1 Page, qualifying attachment references from Packet 1 window, <=10 assets, 15 GET including redirects, <=5 MB/file, <=25 MB total, concurrency 1, temporary cache TTL 24h, separate approval.
- Packet 4: 1 advertiser, 11–17 Dec 2026 in advertiser timezone, 25 GET, 15 MB, 100 campaigns, 200 daily rows, concurrency 1, 72h or completion. Direct OAuth only with matching route; separate MCP qualification if chosen, not same endpoint grant. Native CSV comparison.

All packets: exact resource + connection/credential reference, issuer independence/incident status, permitted operations/categories/fields, exact date boundary, cumulative budget, concurrency/rate, staging isolation, kill switch, stop/retry, denominator and reconciliation method, retention and deletion, no external AI processing unless separately authorized. Qualification raw data staging retention <=7 days per existing packets; media <=24h; no customer PII/secrets/signed URL in evidence reports or Git. Separate workspace/DB isolation and cleanup so one packet cannot delete another active qualification. Live qualification success does not enable operational background sync. Owner can approve several independent packets in one response, but each retains separate authorization and preflight.

### 14.2 Rule for deferring Owner actions

If Owner prefers end-loaded decisions, honor that: finish every independent L0–L4 package and keep the final queue ready. Identify any small early decision that would materially reduce rework, such as Pancake pagination calibration, and explain impact once. Do not repeatedly interrupt Owner or block the rest of the program. If that decision remains held, retain safe partial execution and mark dependent live conclusions unverified. Do not assume live results; after eventual authorization, use findings to reopen and repair affected work. Some approvals are naturally sequential (media after references, repair after identity, promotion after acceptance) and cannot be truthfully completed all at once in advance.

## 15. Mandatory research and reuse library

Research is a deliverable only when translated into contract changes, tests, implementation decisions or documented exclusions. For each source, record retrieval date, version/commit, checksum for machine specs, relevant operation/schema/section, conclusion, uncertainty and tests that use it. Use primary documentation and official SDKs first, repository source and actual provider evidence second; community libraries are reuse candidates, not proof of provider behavior. Do not browse private undocumented APIs or bypass provider access. Do not blindly upgrade a working version because documentation is newer. No secrets in research artifacts.

### R01 — Internal authoritative product material (read first)

- Current North Start repository, actual branch source, migration registry, domain models and composition roots. Read all active `AGENTS.md`/repo operating instructions, `GOAL_REGISTER.md`, `GOAL_ARCHIVE.md`, `OWNER_ACTIONS.md`, current state/task/session/capability/source audit documents where present. Locate exact current paths rather than inventing missing files. Import original Internal/Extended North Star, G01–G16, Golden Journeys, ADRs (especially ADR-009 privacy), Owner gate register and AI evaluation requirements.
- `docs/reports/unified-runtime-closure/00-authoritative-checkpoint.md` and `dirty-worktree-housekeeping-manifest.json/.md`.
- `docs/reports/adaptive-acquisition-2026-12-18/01-FULL-STREAM-AND-FIELD-INVENTORY.md`, `full-stream-and-field-inventory.json`, `per-stream-route-comparison-matrix.json`, `OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md`, plus current ADRs and actual source/evidence.
- Historical Pancake deep admission: `docs/reports/r4.13-pancake-deep-admission/functional-catalog.md`, `capability-matrix.md`; hybrid integrations `docs/reports/r4.14-hybrid-third-party-integrations/browser-engine-implementation.md`; `docs/reports/unified-execution-2026-11-16/browser-companion.md`; `docs/research/adaptive-integration-2026-11-14/README.md` if retained. These are historical research/evidence, not current live permission. Private transport remains research-only.
- Previous Owner directives: Post-Promotion Product Experience & Connected AI Intelligence V2; P0 Connected Data Quality / Omnichannel Inbox / Marketing Intelligence Remediation; Connected Platform Deep Review; Adaptive Data Acquisition Addendum; Unified Candidate and Live Readiness; P02/P03 Accelerated Data Closure; Antigravity Single-Owner Consolidation; Native Data Acceptance; Executable Parity; Live Data Qualification & Final P02/P03 Closure. Locate existing copies or attached files; never block on a missing historical draft if requirements are preserved in current register. This master order consolidates their sequencing and does not discard their detailed invariants.
- Relevant source families: `adaptive-connector-dispatcher.service.ts`, `adaptive-grant-scope.ts`, native Pancake token/MCP/history/extended/customer/calibration modules, PG acquisition/governance/reconciler, media controller/store/pinned transport, native webhook admission and worker, native Ads dispatcher/hierarchy, actual `connectors.module.ts`, source integration and commercial intake policy, effective Lead projection and exact attribution, Model Management/Core Brain/`ai-sales-copilot.module.ts`, PG RAG/knowledge and frontend routes. Trace call sites, not just definitions. Review CI registry and composed browser harnesses.

### R02 — Pancake official Chat documentation (mandatory)

1. https://docs.pancake.biz/pancake/intro?lang=vi — product semantics and user workflow.
2. https://developer.pancake.biz/#/ — REST API reference.
3. https://developer.pancake.biz/webhook — webhook reference.
4. https://developer.pancake.biz/openapi/openapi.yaml — machine REST spec; local uploaded copy SHA-256 `eff5e519c278aafcfb86776cf2c570128fd3ed847dafdd1e86744e1de84e5d96` as reviewed. Parse all paths, methods, security, schema and examples; compare fresh version with pinned copy.
5. https://developer.pancake.biz/openapi/webhook.yaml — machine webhook spec; local uploaded copy SHA-256 `ea7f68cb892a3b914ce2b1412b0d536da77a1c88ea30348146be1a0e9b581f99`. Parse all event definitions, admission and delivery behavior.
6. https://docs.pancake.biz/pancake/st-f12/st-p3?lang=vi — official MCP, headers, discovery and read-only mode. Inspect actual available tool schemas only through authorized connection; do not expose credentials.
7. https://docs.pancake.biz/pancake/st-f7/st-p6?lang=vi — Page tools/connection settings; verify current UI labels and setup.
8. Official docs navigation for Inbox, customer profiles, tags/notes, staff, analytics, ads attribution, exports/backups, call logs and current changelog. Map each to documented API or official export; `sip_call_logs` is present in pinned REST spec, but access and product availability must still be verified. Do not invent endpoints.

Deliverable: machine endpoint/field/permission matrix, test fixture schemas, native pagination ambiguity list, source data map for MessagesResponse, supported/unknown fields, and source-to-Product reconciliation plan. The documentation describes 5 calls/sec/Page; use stricter packet limits, and never infer a read-only token simply because GET is used. Do not confuse Chat and POS pagination or permissions.

### R03 — Pancake POS and CRM (separate product scopes)

- https://admin.order.pancake.vn/developers/api — POS Open API docs.
- https://order.pancake.vn/developers — POS developer overview, official API/MCP/apps.
- https://crm.pancake.biz/developers/api — CRM Open API reference.
- Official docs for POS webhooks, orders, products, inventory, payment/returns, Sheets/Lark synchronization and approved structured exports; follow links from official portal, pin exact version and permissions. Investigate import/export route only as authorized. POS/CRM credentials and source namespaces are not interchangeable with Chat Page tokens.

Deliverable: product-specific capability and authority matrix, actual connector reuse, reconciliation and lifecycle tests; prepare distinct live scopes. Do not acquire live POS/CRM data on Chat approval.

### R04 — Meta official Marketing API and SDK

- https://developers.facebook.com/docs/marketing-api/ — overview, access/auth and versioning.
- https://developers.facebook.com/docs/marketing-api/insights/ — metrics, levels, action types, breakdowns, attribution.
- https://developers.facebook.com/docs/marketing-api/insights/best-practices/ — rate limits, async reporting and reporting behavior.
- https://developers.facebook.com/docs/graph-api/reference/adaccount/insights/ — endpoint fields/parameters and version-specific restrictions.
- https://developers.facebook.com/docs/marketing-api/guides/lead-ads/ and https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving/ — Lead Forms, bulk retrieval, permissions and Page access.
- https://developers.facebook.com/docs/graph-api/webhooks/ — native webhook verification and subscription contracts.
- https://github.com/meta/facebook-nodejs-business-sdk and https://github.com/meta/facebook-python-business-sdk — official SDK object definitions, pagination, examples, release notes; pin appropriate commit/license. Compare version-specific native schema to current v25.0 adapter. Use public SDK source as contract/reuse evidence, not as proof current token has permissions.

Deliverable: version/permission/field/level/breakdown compatibility, exact entity and report contracts, async task lifecycle, API-vs-CSV semantics, Lead Forms authorization and read-only vs write operation matrix.

### R05 — TikTok official Business API and SDK

- https://business-api.tiktok.com/portal/docs/api-reference/v1.3 and https://business-api.tiktok.com/portal/docs/api-reference/v2.0 — version-specific native API contract; current adapter v1.3.
- https://business-api.tiktok.com/portal/docs/whats-new/v1.3 — changelog; investigate Reporting Subscription availability, event type, permissions and limits.
- https://business-api.tiktok.com/portal/docs/how-to-run-synchronous-or-asynchronous-reports-using-reporting-api/v2.0 and https://business-api.tiktok.com/portal/docs/report-types/v2.0 — sync/async scopes, report types, task contracts, compatibility.
- https://github.com/tiktok/tiktok-business-api-sdk — official SDK; especially `js_sdk/docs/ReportingApi.md`, `python_sdk/docs/ReportingApi.md`, SDK docs for advertiser, campaign, adgroup, ad, creative assets, lead generation, Smart+/Spark/GMV Max. Use exact versions, not mix v2.0 parameters into v1.3 requests.
- Official Ads Manager reporting/export guidance and official auth/Lead Forms/webhook/Reporting Subscription docs, via portal. Verify route-specific token permissions and native response codes. Do not use existing MCP token in direct OAuth adapter.

Deliverable: reporting/creative/family compatibility matrix, sync vs async vs subscription vs export comparative proof, Lead Form and authority matrix, official CSV parity procedure.

### R06 — MarCom-OS reuse pool (not a production reference)

Repository https://github.com/phamdinhhai/MarCom-OS — previously reviewed commit `4f9e58b539c62f388106832507c3f6eec82ceee6`. Refresh source and verify applicability, do not assume main is complete.

Inspect `packages/connectors/ads/adport.js`, `packages/connectors/ads/tiktok.js`, `packages/connectors/ads/read-contract.js`, `packages/worker/provider-jobs.js`, `packages/attribution/contract.js`, `packages/connectors/commerce/pancake.js`, `packages/connectors/test/` and `supabase/migrations/20261215000200_v92_sync_reconciliation_and_jlpt.sql` where still present. Reuse exact hierarchy/pagination/error handling, scope and metric validation, continuation/leased partitions, exact reference attribution and final-chunk reconciliation patterns. Port to North Start existing TypeScript/domain contracts, not wholesale fork or parallel worker. Verify licenses, dependencies, precision, native identity and authorization. Never copy tokens, secrets, operational data or assumptions from incomplete fixtures. Keep MarCom-OS as independent repo/workspace.

Deliverable: reuse ledger (source path + SHA, adopted pattern, changes, tests, rejected pattern and why). Inspect official SDKs before building provider-specific request contracts from scratch.

### R07 — AI/engineering/product reference library

- Vercel AI SDK: https://ai-sdk.dev/ and https://github.com/vercel/ai — provider adapters, structured output, tools, streaming, tests, observability. Compare against existing six adapters and durable runtime; retain what works, avoid unnecessary migration.
- Official model docs: https://platform.openai.com/docs/ , https://docs.anthropic.com/ , https://ai.google.dev/gemini-api/docs , https://openrouter.ai/docs , https://docs.ollama.com/ — exact capability/auth/schema, pricing/limits only for proposed authorized qualification, version and endpoint handling. Do not call paid models during research.
- https://modelcontextprotocol.io/ — MCP specification, Streamable HTTP, security and tool schemas; route discovery/allowlist and auth separation.
- https://huggingface.co/intfloat/multilingual-e5-small and https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1 ; https://www.sbert.net/ ; https://github.com/pgvector/pgvector — embedding/retrieval/reranking and optional vector storage. Reuse existing pinned offline weights and bridge.
- https://www.postgresql.org/docs/16/ — transactions, advisory locks, constraints, indexes, row security and backup/restore; use docs matching actual PG16, not new-version-only features.
- https://playwright.dev/docs/best-practices — user-visible browser acceptance and robust assertions.
- https://asvs.owasp.org/ , https://owasp.org/www-project-web-security-testing-guide/ , https://cheatsheetseries.owasp.org/ — security requirements and verification (SSRF, access, secrets, logging, XSS).
- https://opentelemetry.io/docs/ — tracing, metrics, error and privacy-conscious telemetry; reuse existing runtime observability before adding services.
- Product reference websites: https://linear.app/ , https://attio.com/ , https://www.intercom.com/ , https://respond.io/ , https://www.triplewhale.com/ , https://www.hubspot.com/ and current Pancake/Meta/TikTok product UI. Research interaction patterns, density, navigation, conversation context, marketing drilldown and AI experience. Use references as UX quality benchmark, not literal copies or evidence of North Start functionality. Capture only public/authorized visuals, no private customer data in public assets.

These references are a targeted reading/research program, not a requirement to install every library or implement every public API. Use official docs and pinned source to decide what is applicable. If unavailable or ambiguous, record the missing evidence and safe behavior; never invent capability or silently broaden scope.

## 16. Acceptance register and final handoff requirements

### 16.1 Every task record must answer

- Goal ID / parent / owner / priority / dependency / business outcome.
- What currently exists; exact gap; source/contract references and version.
- Build/integrate/test requirements; universal DoD layers; exact test cases and expected results.
- Actual executable SHA, migrations/runtime, positive and negative tests, sanitized evidence location, independent reviewer and status per layer.
- Data scope, source denominator and limitations, authority and operational impact.
- If failed: failure reproduction, root cause, remediation, regression and next action.
- If external blocked: minimum necessary decision, ready runbook, scope, consequence of delay, alternative independent work, acceptance after unblock.

A milestone report must include outcomes completed, not every command; distinguish inherited verified functionality, new verified functionality, still-open gaps and live/operational holds. Do not report only percentage or test count. `COMPLETE` requires independently reviewed evidence on actual candidate. Use exact SHA links. No unsupported screenshots or fabricated results.

### 16.2 Final Owner bundle (all required)

1. One authoritative executable SHA + branch + clean-tree evidence, hosted CI result, exact migration graph, environment and build markers.
2. Goal register with all original and new goals mapped; acceptance matrix per task, 30 streams + 2 avatar tracks, actual L0–L6 status and scope; evidence manifest with safe paths/checksums.
3. Product acceptance dossier for all relevant roles and Golden Journeys, native contract and source coverage/reconciliation, Customer/Ads/AI read-model evidence; explicit remaining source-dependent uncertainties.
4. Security/reliability/AI evaluation dossier; open credential incident and any unresolved severity; backup/restore, migration, restart/lease, rollback, performance results and limitations; no test waivers hidden.
5. Consolidated Owner Decision Queue, ordered by dependencies, with exact approvals/inputs, recommended minimal action, credential entry instructions and ready-to-run preflight and post-approval steps. Include actual unresolved source access, scope or business questions, not routine engineering decisions. Include separate approvals for each provider operation, media, sync/activation, repair, hosted AI and release. No secret values.
6. Deployment and operational runbook: stable protection, qualification staging, monitoring, incident handling, retention cleanup, disable/rollback, onboarding and UAT; release/no-go decision criteria.
7. Next authorized execution plan: after Owner choices, run each approved qualification, reconcile, repair/retest any failure, repin candidate and seek renewed approval if necessary; then proceed to authorized operational acceptance and pilot. A failed live test reopens the engineering goal, not a reason to falsely pass or automatically widen grant.

### 16.3 Final exit gates

**AUTONOMOUS ENGINEERING EXIT / READY_FOR_OWNER:** All mandatory independent work W00–W09 complete to L0–L4 or evidenced external blocker only. W10 engineering verification green. No orphan production helpers, missing mandatory native wiring, known synthetic leakage, open high/critical engineering blocker, unjustified unsupported stream, fabricated data, untested critical user journey or undocumented scope change. Owner queue contains only external decisions and their exact dependencies. This is not production GO.

**OPERATIONAL EXIT / INTERNAL BETA:** Applicable Owner-approved live qualifications pass on exact candidate; source scope reconciled and limitations documented; historical repair applied only if separately approved and verified; AI quality/capability and egress approved; continuous sync and operational read grants explicitly enabled if in pilot scope; authorized deployment/rollback/reliability and actual operator UAT pass; release gates accepted. No assumption that public production is approved. If source retention/permissions prohibit some capability, Owner accepts explicitly bounded limitation and alternative; otherwise keep goal open.

## 17. Execution command to Antigravity

Start immediately from the current unified candidate. Rebaseline the master register once; retain completed work; close W01–W05 first with specialized parallel tracks, develop W06/W07 concurrently, then complete W08/W09 and final W10 readiness. Use actual dependency graph to pull ready work. Implement, integrate, independently verify, repair and retest continuously. Do not stop after planning, contract creation, source-file additions, a green CI run or a small checkpoint. Do not ask the Owner to authorize routine reversible engineering. Do not defer fixable engineering defects to Owner. Do not cross any existing Owner Gate.

Your deliverable is a complete integrated product ready for the consolidated Owner decisions, not a series of partial engineering milestones. When external evidence becomes available, execute only the approved scope and continue until the applicable acceptance criteria are satisfied. If genuine external blockers remain, state exactly which outcomes cannot yet be accepted, why, and what evidence is needed. Never claim a future or background execution that the environment cannot support.

**END OF MASTER EXECUTION ORDER**
