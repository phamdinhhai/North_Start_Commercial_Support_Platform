# North Start — OD-04 Bounded Read-Only Live Qualification Decision Packets

- **Date:** 2026-12-18 ICT (Asia/Ho_Chi_Minh, UTC+07:00)
- **Decision Gate:** `OD-04` (Authorized Bounded Live Provider Read-Only Qualification)
- **Current Status:** **HOLD — PENDING EXPLICIT OWNER APPROVAL** (`0/30` streams live-verified; zero live provider API calls executed)
- **Reference Engineering Candidate:** To be pinned to the exact unified green executable SHA (post-integration 4/4 Hosted CI `SUCCESS`) before execution; never executes against moving branch HEAD.
- **Operational Guardrail:** Commercial Stable `:3000` (`b426fba`, schema `070`) and operational database `north_start_op` (`127.0.0.1:55460`) are **NOT mutated** by any packet below. Every qualification run executes strictly in an **isolated qualification workspace & isolated qualification PostgreSQL database** (`north_start_qual_od04` on disposable PG16 `127.0.0.1:55501`).
- **Mandatory Prerequisites & Separation Rules:**
  1. **Metadata vs Media separation:** `OD-04-ADAPTIVE-PAN-META` (Packet 1) and `OD-04-ADAPTIVE-PAN-MEDIA` (Packet 2) are **independent Owner decisions**. Approving Packet 1 does **NOT** authorize downloading binary attachments. Page avatar and customer avatar enrichment are tracked separately (`reference_only` unless media download is explicitly approved).
  2. **Zero webhook write mutations:** Registering or modifying webhooks on Pancake, Meta, or TikTok is a **WRITE** mutation and is **explicitly excluded** from all four read-only packets.
  3. **Separate qualification vs operational grants & Credential-Route-Resource Binding (§8):** Each approved packet issues one time-bounded `adaptive_acquisition_grant` (`grant_kind = 'bounded_live_qualification'`). Passing qualification does **NOT** automatically enable operational background sync (`grant_kind = 'operational_read'`). Every outbound call enforces server-side **credential-route-resource binding** (`CONNECTION_RESOURCE_MISMATCH` / `CREDENTIAL_RESOURCE_MISMATCH`), server-derived `dataCategory` (`GRANT_DATA_CATEGORY_MISMATCH` if overridden), and **mid-stream remaining grant byte cap** (`GRANT_BYTE_BUDGET_EXHAUSTED` during `ReadableStream` chunk reading before buffering).
  4. **Boundary overfetch filtering (§3 / §8):** When a provider returns page rows outside the authorized `[since, until]` / `[dateWindowStart, dateWindowEnd]` window (for example Pancake `v2/conversations` or `v1/messages` boundary drift), out-of-window rows are deterministically filtered (`filteredOutOfWindowCount`), never admitted as in-window commercial records, and cumulative request/byte/record caps terminate cleanly as `PARTIAL_BUDGET_BOUNDED` (never falsely marked `COMPLETED`).
  5. **Execution priority & Security prerequisite (`CRED-2026-12-17-MCP-01`):** Prioritize **Packet 1 (`OD-04-ADAPTIVE-PAN-META`, non-MCP `pancake-page-token-api`)** and **Packet 3 (`OD-04-ADAPTIVE-META`, non-MCP `meta-system-user-token`)** first because both use non-MCP credentials unaffected by the incident. Incident `CRED-2026-12-17-MCP-01` remains **OPEN (`OWNER_REVOCATION_PENDING`)** — `meta-ads-mcp` and `tiktok-ads-mcp` (Packet 4 via MCP) remain **HARD-BLOCKED** until issuer revocation/rotation and sanitized access review are completed (or Packet 4 uses an explicit fresh non-MCP direct TikTok OAuth read-only token).
  6. **Commercial intake invariant (NO 1-Lead-per-conversation assumption):** Ordinary support/non-commercial conversations MUST create **0 Leads**. Denominator of upstream historical records remains explicitly `UNKNOWN` unless returned authoritatively by the provider.

---

## Verified Existing Active Resource Inventory (Read-Only from `north_start_op`, Zero Secrets / Zero PII)

Workspace `owner-demo-education-telesales` currently holds these active connections (Owner selects **1 exact resource** per approved packet):

| Provider | Connector ID / Auth Strategy | Active Connection ID (`source_connection.id`) | External Resource ID | Notes / Security Prerequisite |
|---|---|---|---|---|
| `pancake` | `pancake-page-token-api` / `page-access-token` | `069509d3-ecab-4f97-8889-aa016ba55783` | `ttm_-000QI_XpG1_EacQm4Z69rgQ6dRt4Q2_-xkH` | Recommended Packet 1/2 candidate (non-MCP) |
| `pancake` | `pancake-page-token-api` / `page-access-token` | `9ced549c-04cc-45b2-a6af-dc3da75414d0` | `ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp` | Alternative candidate (previously hit HTTP 429) |
| `pancake` | `pancake-page-token-api` / `page-access-token` | `c10ac7f9-b2b1-4722-b1b0-0fa99d288321` | `ttm_-000lRbbO38CuZaO4iTVSIUmQn_5kwzqOjXf` | Alternative candidate (previously hit HTTP 429) |
| `meta-ads` | `meta-system-user-token` / `system-user-token` | `d29e5f7e-092f-41a5-80a0-c2ef8647de40` | `act_1495026762143307` | Recommended Packet 3 candidate (direct Graph API, non-MCP) |
| `meta-ads` | `meta-system-user-token` / `system-user-token` | `d17b93dd-6d42-455c-a20e-476d6a04c619` | `act_1596053861656033` | Alternative System User candidate |
| `meta-ads` | `meta-system-user-token` / `system-user-token` | `4ff884bc-04c9-4d96-bdfe-50c37b3b6339` | `act_797839443363250` | Alternative System User candidate |
| `meta-ads` | `meta-system-user-token` / `system-user-token` | `b1296665-b9fb-4ebf-8e24-5fa786e8d673` | `act_1270379804457280` | Alternative System User candidate |
| `meta-ads` | `meta-system-user-token` / `system-user-token` | `88f97b6f-1d17-487f-bdd8-6038ef7280ea` | `act_1606503820588574` | Alternative System User candidate |
| `meta-ads` | `meta-ads-mcp` / `mcp-token` | `cc1f48d9-0a9e-4dae-af6e-5a7d4855fc14` | `act_1495026762143307` | **GATED on `CRED-2026-12-17-MCP-01` closure** |
| `tiktok-ads` | `tiktok-ads-mcp` / `mcp-token` | `7263614a-e5f0-4b80-b0fa-e3451814f597` | `7589997734459916304` | **GATED on `CRED-2026-12-17-MCP-01` closure** (or use direct TikTok OAuth read-only token; 7 additional active advertiser IDs available: `7534988096904282129`, `7533443349383151633`, `7541323488670695440`, `7558663003218952199`, `7522817457938612231`, `6766555977174024198`, `7557192699280097281`) |

---

## Packet 1 — `OD-04-ADAPTIVE-PAN-META` (Pancake Read-Only Metadata & Resumable History)

| # | Mandatory 14-Point Field | Exact Bounded Specification |
|---|---|---|
| 1 | **Exact Packet ID & Grant Kind** | `OD-04-ADAPTIVE-PAN-META` · `grant_kind = bounded_live_qualification` (does NOT enable operational sync) |
| 2 | **Candidate SHA, Workspace & Staging Isolation** | Exact unified green candidate SHA (pinned at execution) · isolated qualification workspace `qual-od04-pancake-meta` on disposable PG16 `127.0.0.1:55501/north_start_qual_od04`; zero writes to `north_start_op` (`:55460`) or `:3000` |
| 3 | **Allowed Target Resource ID** | **1 single Owner-selected Pancake Page ID** (recommended: `ttm_-000QI_XpG1_EacQm4Z69rgQ6dRt4Q2_-xkH`, connection ref `069509d3-ecab-4f97-8889-aa016ba55783`) |
| 4 | **Connector Credential Ref & Security Gate** | `pancake-page-token-api` (`page-access-token`, v1, read-only); copied/entered into isolated `north_start_qual_od04` via encrypted custody; never written to git/env/logs |
| 5 | **Provider Route, Endpoints & Operations** | Official Pancake Page API read-only (`GET` only, pinned `openapi.yaml` SHA-256 `eff5e519...` / `webhook.yaml` `ea7f68cb...`): `GET https://pages.fm/api/public_api/v2/pages/{page_id}/conversations` (`last_conversation_id`, fixed 60/call, `since`/`until` preserved across every checkpoint), `GET https://pages.fm/api/public_api/v1/pages/{page_id}/conversations/{conversation_id}/messages` (`current_count` omitted on first call, fixed 30/call newest-to-oldest with overlap dedup & boundary overfetch filtering), `GET https://pages.fm/api/public_api/v1/pages/{page_id}/page_customers` (`since`/`until`/`page_number`/`page_size<=100`/`total`), `GET https://pages.fm/api/public_api/v1/pages/{page_id}/tags`, `/users`, `/posts`, and optional read-only `/statistics/*`. Rate-limited `<= 5 calls/sec/page`; auth via `page_access_token` injected server-side (redacted from all logs/errors); inspects HTTP 200 `{ success: false }`. **ZERO `POST`/`PUT`/`DELETE`, ZERO webhook subscription writes, ZERO outbound replies.** |
| 6 | **Allowed Data Categories** | Conversation directory metadata, message text/timestamps/speaker/reply-to/tags/assignees/ad-referrals, customer display name/channel/avatar URL reference (`reference_only`). **Binary media download EXPLICITLY EXCLUDED** (`mediaRetrievalAuthorized = false`). |
| 7 | **Concrete Date Window & Inclusion Boundaries** | Closed 14-day window: **`2026-12-04T00:00:00+07:00` through `2026-12-17T23:59:59+07:00` inclusive** (14 full closed calendar days in `Asia/Ho_Chi_Minh` UTC+07:00; `2026-12-18` partial day excluded so comparison window is deterministic) |
| 8 | **Grant Deadline** | Expires **72 hours** after Owner approval timestamp (or immediately upon run completion, whichever comes first) |
| 9 | **Cumulative Request, Byte & Concurrency Ceilings** | Max **40 HTTP GET requests**, max **10 MB** cumulative JSON response bytes, **concurrency = 1**, max **25 conversations**, max **300 messages** (resumable across 3 batches × 100 messages). Every HTTP request & response byte metered atomically against `adaptive_acquisition_grant`. |
| 10 | **Stop, Retry & Abort Rules** | Exponential backoff on HTTP `429` (`5s -> 15s -> 45s`, max 3 retries); immediate hard abort + kill-switch trip on HTTP `401`/`403`, >3 consecutive `429`, foreign `page_id`, unexpected non-GET call, or any secret/PII log leak. No silent fallback widening. |
| 11 | **Comparison Denominator & Parity Checks** | Compare against Pancake Web UI for the same 1 page & exact `2026-12-04..2026-12-17 ICT` window: (a) sampled conversation ordering matches latest source activity, (b) customer display name & channel match, (c) multi-batch resume beyond 100 messages verified on ≥1 long thread with 0 duplicates, (d) 0 raw HTML tags in UI projection, (e) **0 Leads auto-created for ordinary support conversations** (no 1-Lead-per-conversation assumption), (f) unknown total historical denominator remains `UNKNOWN`. |
| 12 | **Data Handling, PII & ADR-009 Rules** | Raw receipts stored only in isolated `north_start_qual_od04`; reports redact customer names, phones, emails, and signed query strings (`?[REDACTED]`); ADR-009 enforced; no external AI processing. |
| 13 | **Retention, Cleanup & Rollback Plan** | Drop `north_start_qual_od04` within **7 days** (or immediately after Owner review); retain only redacted field-coverage & parity summary. Single-call `adaptive_kill_switch` stops leasing instantly; strictly read-only so zero external state changed. |
| 14 | **Signed Owner Decision Required** | Owner replies: `APPROVE OD-04-ADAPTIVE-PAN-META` (or `HOLD`/`REJECT`) + confirms exact single `page_id` and window `2026-12-04..2026-12-17 ICT`. |

---

## Packet 2 — `OD-04-ADAPTIVE-PAN-MEDIA` (Pancake Bounded Media & Attachment Retrieval — Independent Approval)

| # | Mandatory 14-Point Field | Exact Bounded Specification |
|---|---|---|
| 1 | **Exact Packet ID & Grant Kind** | `OD-04-ADAPTIVE-PAN-MEDIA` · `grant_kind = bounded_live_qualification` (**strictly separate from Packet 1**; stays HOLD even if Packet 1 is approved unless explicitly signed) |
| 2 | **Candidate SHA, Workspace & Staging Isolation** | Exact unified green candidate SHA · isolated workspace `qual-od04-pancake-meta` on disposable PG16 `127.0.0.1:55501/north_start_qual_od04`; zero writes to `north_start_op` or `:3000` |
| 3 | **Allowed Target Resource ID** | Same **1 single Owner-approved Pancake Page ID** from Packet 1 (strictly attachments referenced by messages already acquired in Packet 1) |
| 4 | **Connector Credential Ref & Security Gate** | Same read-only `pancake-page-token-api` (for expired URL refresh only) + pinned-IP HTTPS allowlist fetcher; never sends credentials to arbitrary third-party hosts |
| 5 | **Provider Route, Endpoints & Operations** | `GET` only against allowlisted HTTPS CDN hosts (`*.pages.fm`, `*.pancake.vn`, `*.fbcdn.net`, `*.fbsbx.com`) through pinned-IP SSRF/redirect-guarded transport (`PgMediaAssetStore`). **ZERO writes, ZERO arbitrary hosts, ZERO private/loopback/IPv6-mapped IPs.** |
| 6 | **Allowed Data Categories** | Bounded media attachments ONLY (image, audio, video, PDF/file, avatar) linked to Packet 1 messages; `storage_mode = temporary_cache` only (no permanent binary retention). |
| 7 | **Concrete Date Window & Inclusion Boundaries** | Attachments from messages within Packet 1's closed window **`2026-12-04T00:00:00+07:00` through `2026-12-17T23:59:59+07:00` inclusive** |
| 8 | **Grant Deadline** | Expires **72 hours** after Owner approval timestamp (or upon completion) |
| 9 | **Cumulative Request, Byte & Concurrency Ceilings** | Max **10 attachments** (up to 4 images, 2 audios, 2 videos, 2 PDFs/files), max **15 HTTP GET requests** (including redirect hops/refreshes), hard per-file cap **≤ 5 MB**, cumulative byte cap **≤ 25 MB**, **concurrency = 1**. |
| 10 | **Stop, Retry & Abort Rules** | Reject spoofed magic bytes (`415`), untrusted redirect hosts (`400`), private/rebound IPs (`400`), or oversized streams (`413`) before buffering; abort immediately on budget exhaustion or kill-switch trip. |
| 11 | **Comparison Denominator & Parity Checks** | Verify per attachment: authentic magic-byte MIME, real decoded image dimensions, readable multi-object PDF download, playable audio/video (`HTTP Range` 206 + playback advancement), expired-URL refresh if encountered, explicit `410` after TTL expiry/revoke, and least-privileged staff RBAC enforcement. |
| 12 | **Data Handling, PII & ADR-009 Rules** | `temporary_cache` TTL = **24 hours**; proactive `purgeExpiredTemporaryCache()` scrubs all cached bytes automatically; screenshots blur any customer faces/PII; no external AI processing. |
| 13 | **Retention, Cleanup & Rollback Plan** | All cached binaries purged within **24 hours** (and `north_start_qual_od04` dropped within 7 days); kill-switch + `revoke()` wipes cached bytes immediately. |
| 14 | **Signed Owner Decision Required** | Owner replies: `APPROVE OD-04-ADAPTIVE-PAN-MEDIA` (or `HOLD`/`REJECT`) + confirms single `page_id` and ≤ 10-attachment / 25 MB cap. |

---

## Packet 3 — `OD-04-ADAPTIVE-META` (Meta Ads Read-Only API & Native CSV Parity)

| # | Mandatory 14-Point Field | Exact Bounded Specification |
|---|---|---|
| 1 | **Exact Packet ID & Grant Kind** | `OD-04-ADAPTIVE-META` · `grant_kind = bounded_live_qualification` (does NOT enable operational sync) |
| 2 | **Candidate SHA, Workspace & Staging Isolation** | Exact unified green candidate SHA · isolated workspace `qual-od04-meta-ads` on disposable PG16 `127.0.0.1:55501/north_start_qual_od04`; zero writes to `north_start_op` or `:3000` |
| 3 | **Allowed Target Resource ID** | **1 single Owner-selected Meta Ad Account ID** (recommended: `act_1495026762143307`, connection ref `d29e5f7e-092f-41a5-80a0-c2ef8647de40`, System User direct Graph API) |
| 4 | **Connector Credential Ref & Security Gate** | `meta-system-user-token` (`system-user-token`, v1, read-only `ads_read`). **NOTE:** Uses direct Graph API (non-MCP); `meta-ads-mcp` (`cc1f48d9-...`) remains **BLOCKED** pending `CRED-2026-12-17-MCP-01` issuer revocation & sanitized access review. |
| 5 | **Provider Route, Endpoints & Operations** | Meta Graph API `v25.0` `GET` only (`https://graph.facebook.com/v25.0`): `GET /act_{id}`, `GET /act_{id}/campaigns`, `GET /act_{id}/adsets`, `GET /act_{id}/ads`, `GET /act_{id}/adcreatives` (metadata only), `GET /act_{id}/insights` (resumable cursor pagination with `CursorLoopGuard`; non-additive `reach`/`frequency` never summed across rows or parent/child levels). **ZERO `POST`/`PUT`/`DELETE` — async report task creation (`POST /act_{id}/insights`) and webhook subscription writes (`/{page_id}/subscribed_apps`) are EXPLICITLY EXCLUDED from GET-only grants.** |
| 6 | **Allowed Data Categories** | Ad Account metadata (currency, timezone), Campaign/AdSet/Ad names & statuses, creative metadata (`reference_only`), daily campaign insights (`spend`, `impressions`, `clicks`, `ctr`, `cpc`, `cpm`, `actions` as platform-reported only). Lead Forms read-only sample (≤ 5 rows) **EXCLUDED unless Owner explicitly adds `INCLUDE_LEAD_FORMS_READ_5`**. |
| 7 | **Concrete Date Window & Inclusion Boundaries** | Closed 7-day window: **`2026-12-11` through `2026-12-17` inclusive** (7 full closed calendar days in the Ad Account's native timezone, `time_increment=1`; `2026-12-18` partial day excluded) |
| 8 | **Grant Deadline** | Expires **72 hours** after Owner approval timestamp (or upon completion) |
| 9 | **Cumulative Request, Byte & Concurrency Ceilings** | Max **30 HTTP GET requests**, max **15 MB** cumulative response bytes, max **100 campaigns**, max **250 daily insight rows**, **concurrency = 1**. |
| 10 | **Stop, Retry & Abort Rules** | Abort immediately on OAuth/token error (`190`), permission error (`200`), `X-Business-Use-Case-Usage > 75%`, currency/timezone mismatch, or budget exhaustion; record diagnostic receipt without overwriting prior snapshots. |
| 11 | **Comparison Denominator & Parity Checks** | Compare North Start PostgreSQL `ads_reporting_observation` + UI (KPI / chart / table / CSV export) against an **Owner-exported Meta Ads Manager native CSV** covering the **identical `act_...`, identical `2026-12-11..2026-12-17` inclusive range, identical account timezone, identical currency, and identical attribution setting**: (a) 100% campaign names resolved (0 raw numeric-only), (b) exact `spend`/`impressions`/`clicks` totals parity (0.00 variance or explicit documented attribution/revision delta), (c) KPI = chart = table = CSV export strictly equal. |
| 12 | **Data Handling, PII & ADR-009 Rules** | Zero customer PII in Ads Account/Campaign/Insights streams; currency & decimal precision preserved verbatim; never equates platform conversions with canonical CRM revenue. |
| 13 | **Retention, Cleanup & Rollback Plan** | Drop `north_start_qual_od04` within **7 days** after Owner sign-off; retain only redacted API-vs-CSV parity table. Single-call kill-switch halts all jobs; strictly read-only. |
| 14 | **Signed Owner Decision Required** | Owner replies: `APPROVE OD-04-ADAPTIVE-META` (or `HOLD`/`REJECT`) + confirms exact `act_...` ID + provides matching `2026-12-11..2026-12-17` Meta Ads Manager CSV export. |

---

## Packet 4 — `OD-04-ADAPTIVE-TIK` (TikTok Ads Read-Only API & Native CSV Parity)

| # | Mandatory 14-Point Field | Exact Bounded Specification |
|---|---|---|
| 1 | **Exact Packet ID & Grant Kind** | `OD-04-ADAPTIVE-TIK` · `grant_kind = bounded_live_qualification` (does NOT enable operational sync) |
| 2 | **Candidate SHA, Workspace & Staging Isolation** | Exact unified green candidate SHA · isolated workspace `qual-od04-tiktok-ads` on disposable PG16 `127.0.0.1:55501/north_start_qual_od04`; zero writes to `north_start_op` or `:3000` |
| 3 | **Allowed Target Resource ID** | **1 single Owner-selected TikTok Advertiser ID** (recommended from existing 8 active IDs: `7589997734459916304`, connection ref `7263614a-e5f0-4b80-b0fa-e3451814f597`) |
| 4 | **Connector Credential Ref & Security Gate** | **HARD PREREQUISITE (`CRED-2026-12-17-MCP-01`):** Existing TikTok connections use `tiktok-ads-mcp` (`mcp-token`). Packet 4 is **BLOCKED** until either (a) Owner confirms issuer revocation/rotation & sanitized access review closing `CRED-2026-12-17-MCP-01`, OR (b) Owner supplies a direct read-only TikTok Marketing API OAuth token (`oauth2-bundle`) into the isolated qualification workspace. |
| 5 | **Provider Route, Endpoints & Operations** | TikTok Marketing API `v1.3` `GET` only (`https://business-api.tiktok.com/open_api/v1.3/`): `advertiser/info/`, `campaign/get/`, `adgroup/get/`, `ad/get/`, `report/integrated/get/` (validates body `code === 0`, `request_id`, and `page_info`; preserves `STANDARD`/`SMART_PLUS`/`SPARK`/`GMV_MAX` separation). **ZERO `POST`/`PUT`/`DELETE`; async report task creation (`POST /report/task/create/`) and Reporting/Lead webhook subscription (`POST /subscription/subscribe/`) are EXPLICITLY EXCLUDED.** |
| 6 | **Allowed Data Categories** | Advertiser metadata (currency, timezone), Campaign/AdGroup/Ad names & statuses, creative metadata (`reference_only`), daily campaign insights (`spend`, `impressions`, `clicks`, `ctr`, `cpc`, `cpm`, platform conversions clearly labeled non-CRM). |
| 7 | **Concrete Date Window & Inclusion Boundaries** | Closed 7-day window: **`2026-12-11` through `2026-12-17` inclusive** (7 full closed calendar days in the Advertiser's native timezone; `2026-12-18` partial day excluded) |
| 8 | **Grant Deadline** | Expires **72 hours** after Owner approval timestamp (or upon completion) |
| 9 | **Cumulative Request, Byte & Concurrency Ceilings** | Max **25 HTTP GET requests**, max **15 MB** cumulative response bytes, max **100 campaigns**, max **200 daily insight rows**, **concurrency = 1**. |
| 10 | **Stop, Retry & Abort Rules** | Abort immediately on token invalid/expired (`40105`), permission denied (`40001`/`40102`), QPS throttling (`40100`) exceeding 3 exponential retries, or budget exhaustion; zero fallback widening. |
| 11 | **Comparison Denominator & Parity Checks** | Compare North Start PostgreSQL `ads_reporting_observation` + UI (KPI / chart / table / CSV export) against an **Owner-exported TikTok Ads Manager native CSV** covering the **identical `advertiser_id`, identical `2026-12-11..2026-12-17` inclusive range, identical advertiser timezone, and identical currency**: (a) 100% campaign names resolved, (b) exact `spend`/`impressions`/`clicks` parity, (c) KPI = chart = table = CSV export strictly equal. |
| 12 | **Data Handling, PII & ADR-009 Rules** | Zero customer PII in advertiser/campaign/insights streams; currency & decimal precision preserved verbatim; never equates TikTok conversions with canonical CRM revenue. |
| 13 | **Retention, Cleanup & Rollback Plan** | Drop `north_start_qual_od04` within **7 days** after Owner review; retain only redacted API-vs-CSV parity artifact. Kill-switch halts all jobs immediately; strictly read-only. |
| 14 | **Signed Owner Decision Required** | Owner replies: `APPROVE OD-04-ADAPTIVE-TIK` (or `HOLD`/`REJECT`) + confirms `CRED-2026-12-17-MCP-01` resolution OR direct TikTok OAuth token + confirms exact `advertiser_id` + provides matching `2026-12-11..2026-12-17` TikTok Ads Manager CSV export. |
