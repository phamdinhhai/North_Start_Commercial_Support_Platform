# North Start — OD-04 Bounded Read-Only Live Qualification Decision Packets (§12)

- **Date:** 2026-12-18 ICT
- **Decision Gate:** `OD-04` (Authorized Live Provider Read-Only Qualification)
- **Current Status:** **HOLD — PENDING EXPLICIT OWNER APPROVAL** (0/22 streams live-verified; zero live provider API calls executed during this checkpoint)
- **Operational Guardrail:** Commercial Stable `:3000` (`b426fba`, schema `070`) and operational database `north_start_op` (`127.0.0.1:55460`) are **NOT modified** by any packet below; every live qualification run executes against an **isolated qualification workspace & isolated qualification PostgreSQL database**.
- **Explicit Separation Rules (§12):**
  1. **Pancake metadata/history inspection (`OD-04-ADAPTIVE-PAN-META`)** and **Pancake media/attachment retrieval (`OD-04-ADAPTIVE-PAN-MEDIA`)** are **two separate decision packets** so the Owner can approve metadata inspection without authorizing binary media downloads.
  2. **Webhook subscription creation is NOT a pure read operation** (it mutates external provider configuration on Meta/TikTok/Pancake). Webhook registration is **explicitly excluded** from all four read-only packets below and requires a separate write-authorized decision packet if desired later.
  3. **Meta & TikTok parity comparisons** compare API output against Owner-provided native Ads Manager CSV exports over **identical account IDs, date ranges, timezones, currencies, and attribution windows**.

---

## Packet 1 — `OD-04-ADAPTIVE-PAN-META` (Pancake Read-Only Metadata & Resumable History)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-PAN-META` |
| 2 | **Target Workspace & Sandbox Isolation** | Isolated qualification workspace `qual-od04-pancake-meta` on disposable PG16 (`127.0.0.1:55501`, dedicated database `north_start_qual_od04`); **zero writes** to `north_start_op` (`55460`) or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Owner-selected **1 single Pancake Page ID** (to be named by Owner upon approval; e.g., 1 non-sensitive pilot page from existing connected pages) |
| 4 | **Target Object Streams** | `pancake.customer_profiles`, `pancake.conversations`, `pancake.messages` (metadata + text only), `pancake.tags`, `pancake.staff_assignment`, `pancake.statistics` (read-only schema probe) — **EXCLUDES `pancake.media_attachments` binary downloads & EXCLUDES `pancake.pos`** |
| 5 | **Read-Only Endpoints & Scopes** | `GET /v1/pages/{pageId}/conversations`, `GET /v1/pages/{pageId}/conversations/{convId}/messages`, `GET /v1/pages/{pageId}/customers` (read-only Page Access Token; **no `POST`/`PUT`/`DELETE`, no webhook registration, no message send**) |
| 6 | **Bounded Date Window & Record Caps** | Last **14 days** (`D-14 .. D`), maximum **25 conversations** and **300 messages** across 3 bounded resumable batches (`maxMessagesPerBatch = 100`), hard request ceiling **≤ 40 HTTP GET calls**, concurrency = **1**, exponential backoff on HTTP 429 |
| 7 | **Data Handling, PII & Media Rules** | **Media binary download DISABLED (`mediaRetrievalAuthorized = false`).** Raw receipts persisted only in isolated `north_start_qual_od04` DB; all evidence reports redact customer names/phones/emails and signed query parameters; ADR-009 enforced |
| 8 | **Expected Parity Checks** | Compare against Pancake Web UI / manual export for the same 1 page & 14-day window: (a) conversation count in window, (b) customer display name & channel match, (c) message count > 100 proved via multi-batch resume on ≥1 long thread, (d) exact source `occurred_at` ordering, (e) zero raw `<div>` HTML tags in UI projection, (f) commercial intake policy does NOT auto-create per-message Leads |
| 9 | **Success Criteria** | 100% of sampled conversations match customer display name & source timestamps; ≥1 thread > 100 messages resumed across batches with 0 duplicates; HTTP 429 cleanly backed off without job corruption; field coverage matrix populated with factual `present`/`source_omitted`/`unauthorized_scope` statuses |
| 10 | **Failure / Abort Conditions** | Any HTTP 401/403 scope error, > 3 consecutive HTTP 429s after backoff, any unexpected write attempt, any schema crash, or any leak of raw token/PII into logs → immediate hard abort + kill-switch trip |
| 11 | **Credential Source & Custody** | Existing encrypted `connector_credential` (or Owner-supplied read-only Page Access Token entered via Integration Center UI into isolated qualification DB); never written to git, env files, or logs |
| 12 | **Retention & Cleanup Plan** | Qualification DB `north_start_qual_od04` and all raw receipts dropped within **7 days** (or immediately after Owner reviews the qualification evidence report); only redacted aggregate parity report retained |
| 13 | **Rollback / Kill-Switch Plan** | Single-call `Unified Kill-Switch` (`integration_sync` + `adaptive_acquisition`) immediately stops leasing; `PgAdaptiveAcquisitionStore.cancelJob()` halts queued jobs; zero external side effects because strictly read-only |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** (1) APPROVE/REJECT `OD-04-ADAPTIVE-PAN-META`, (2) exact single `pageId` authorized for read-only 14-day / 300-message qualification |

---

## Packet 2 — `OD-04-ADAPTIVE-PAN-MEDIA` (Pancake Bounded Media/Attachment Retrieval — Separate Approval)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-PAN-MEDIA` (**independent of Packet 1**; may remain HOLD even if Packet 1 is approved) |
| 2 | **Target Workspace & Sandbox Isolation** | Same isolated qualification workspace `qual-od04-pancake-meta` on disposable PG16 `north_start_qual_od04`; zero touch to `north_start_op` or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Same single Owner-approved Pancake `pageId` from Packet 1 |
| 4 | **Target Object Streams** | `pancake.media_attachments` ONLY (image, video, audio, file, sticker assets referenced by already-acquired Packet 1 messages) |
| 5 | **Read-Only Endpoints & Scopes** | `GET` against allowlisted HTTPS CDN hosts only (`*.pages.fm`, `*.pancake.vn`, `*.fbcdn.net`, `*.fbsbx.com`) via `PgMediaAssetStore` redirect-guarded SSRF fetcher; **no arbitrary URL fetching, no private/loopback IPs** |
| 6 | **Bounded Date Window & Record Caps** | Maximum **10 attachments** total (up to 4 images, 2 videos, 2 audios, 2 PDF/files), hard per-file cap **≤ 5 MB**, total transfer cap **≤ 25 MB**, `storageMode = 'temporary_cache'`, TTL = **24 hours** |
| 7 | **Data Handling, PII & Media Rules** | Every downloaded binary validated via `detectMimeTypeFromBytes()` (magic bytes) before storage; spoofed HTML/SVG rejected (`415`); signed URLs redacted (`?[REDACTED]`); Lead-scoped RBAC required for streaming; screenshots blur any customer faces/PII |
| 8 | **Expected Parity Checks** | (a) Magic-byte detected MIME matches actual visual/audio rendering in Inbox `InboxMediaAttachmentView`, (b) expired CDN URLs surface explicit `expired` badge + refresh path, (c) TTL expiry scrubs cached bytes cleanly, (d) revocation returns `410 MEDIA_REVOKED` |
| 9 | **Success Criteria** | ≥1 real image renders cleanly in Chromium Inbox view (no broken icon, no raw token in DOM/logs); magic-byte + SSRF + RBAC + TTL expiry + revocation verified with zero security errors |
| 10 | **Failure / Abort Conditions** | Any untrusted redirect host, magic-byte mismatch, oversized stream, or CDN host outside allowlist → abort fetch for that asset, record exact host/reason, never relax SSRF rules automatically |
| 11 | **Credential Source & Custody** | Uses signed attachment URLs returned in Packet 1 metadata; zero additional credentials stored |
| 12 | **Retention & Cleanup Plan** | `temporary_cache` auto-expires in ≤ 24 hours; explicit `revoke()` + DB drop immediately after Owner review |
| 13 | **Rollback / Kill-Switch Plan** | Revoke all cached media records via `PgMediaAssetStore.revoke()`; flip `mediaRetrievalAuthorized = false`; zero upstream mutations |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** APPROVE/REJECT `OD-04-ADAPTIVE-PAN-MEDIA` (separate checkbox from Packet 1) |

---

## Packet 3 — `OD-04-ADAPTIVE-META` (Meta Ads Read-Only API & Native Export Parity)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-META` |
| 2 | **Target Workspace & Sandbox Isolation** | Isolated qualification workspace `qual-od04-meta-ads` on disposable PG16 `north_start_qual_od04`; zero touch to `north_start_op` or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Owner-selected **1 single Meta Ad Account (`act_...`)** (and optionally 1 existing Lead Form ID if `leads_retrieval` read-only check is included) |
| 4 | **Target Object Streams** | `meta_ads.accounts`, `meta_ads.campaigns`, `meta_ads.adsets`, `meta_ads.ads`, `meta_ads.creatives_media` (metadata/thumbnail refs only), `meta_ads.reporting_insights`, and optional read-only `meta_ads.lead_forms` schema + sample read. **Webhook subscription (`POST /{page}/subscribed_apps`) is EXCLUDED (it is a write mutation, NOT pure read).** |
| 5 | **Read-Only Endpoints & Scopes** | Graph API `GET` only (`ads_read`; optional `leads_retrieval` read-only): `/act_{id}`, `/campaigns`, `/adsets`, `/ads`, `/adcreatives`, `/insights?time_increment=1`; **zero `POST`/`DELETE` mutations** |
| 6 | **Bounded Date Window & Record Caps** | Fixed closed **7-day window** (e.g., `D-8 .. D-2` to avoid intraday partial-day drift), max **100 campaigns**, max **200 daily insight rows**, max **25 HTTP GET calls** |
| 7 | **Data Handling, PII & Media Rules** | Aggregate ad metrics contain zero customer PII. If optional Lead Forms read is approved, cap at **5 submissions**, redact all PII in reports, preserve `PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN` |
| 8 | **Expected Parity Checks** | Compare North Start PostgreSQL `ad_performance_record` & UI aggregation/CSV export against an **Owner-exported Meta Ads Manager native CSV** covering the **exact same `act_...`, exact 7-day date range, exact account timezone, exact currency, and exact attribution window (e.g. 7d click / 1d view)**: (a) 100% campaign name match (0 raw numeric-only names), (b) exact `spend`, `impressions`, `clicks` totals parity (0.00 currency variance), (c) KPI card = table sum = chart sum = CSV export sum |
| 9 | **Success Criteria** | Zero currency/spend/impressions/clicks variance vs native Ads Manager CSV on identical scope; 100% campaign names hydrated; zero raw numeric fallback; all 4 UI surfaces (KPI/table/chart/export) strictly equal |
| 10 | **Failure / Abort Conditions** | OAuth/token expiry (`190`), missing `ads_read` permission, `X-Business-Use-Case-Usage` > 75%, or unexplained variance vs native CSV → stop, document exact API payload vs CSV diff |
| 11 | **Credential Source & Custody** | Existing encrypted Meta System User / OAuth token (read-only) scoped to qualification workspace; never echoed or persisted in git/logs |
| 12 | **Retention & Cleanup Plan** | Drop `north_start_qual_od04` tables within 7 days after Owner sign-off; retain only redacted parity table & screenshots |
| 13 | **Rollback / Kill-Switch Plan** | Unified Kill-Switch disables `meta-ads` sync jobs immediately; strictly read-only so zero external state changed |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** (1) APPROVE/REJECT `OD-04-ADAPTIVE-META`, (2) exact `act_...` ID, (3) provide matching 7-day Meta Ads Manager native CSV export for parity check, (4) optional YES/NO for read-only Lead Forms sample (5 rows) |

---

## Packet 4 — `OD-04-ADAPTIVE-TIK` (TikTok Ads Read-Only API & Native Export Parity)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-TIK` |
| 2 | **Target Workspace & Sandbox Isolation** | Isolated qualification workspace `qual-od04-tiktok-ads` on disposable PG16 `north_start_qual_od04`; zero touch to `north_start_op` or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Owner-selected **1 single TikTok Advertiser ID (`advertiser_id`)** |
| 4 | **Target Object Streams** | `tiktok_ads.accounts`, `tiktok_ads.campaigns`, `tiktok_ads.adgroups`, `tiktok_ads.ads`, `tiktok_ads.creatives_media` (metadata only), `tiktok_ads.reporting_insights`. **NOTE: TikTok Lead webhook subscription creation (`POST /subscription/subscribe/`) is a WRITE mutation and is EXPLICITLY EXCLUDED from this read-only packet.** |
| 5 | **Read-Only Endpoints & Scopes** | TikTok Marketing API v1.3 `GET` only (`advertiser/info/`, `campaign/get/`, `adgroup/get/`, `ad/get/`, `report/integrated/get/`); **zero `POST`/`PUT`/`DELETE` mutations** |
| 6 | **Bounded Date Window & Record Caps** | Fixed closed **7-day window** (`D-8 .. D-2` in advertiser account timezone), max **100 campaigns**, max **200 daily insight rows**, max **25 HTTP GET calls** |
| 7 | **Data Handling, PII & Media Rules** | Zero customer PII in advertiser/campaign/reporting streams; currency & decimal precision preserved verbatim; never equates TikTok conversions with CRM revenue |
| 8 | **Expected Parity Checks** | Compare North Start PostgreSQL `ad_performance_record` & UI aggregation/CSV export against an **Owner-exported TikTok Ads Manager native CSV** covering the **exact same `advertiser_id`, exact 7-day date range, exact account timezone, exact currency, and exact campaign filter**: (a) 100% campaign name hydration, (b) exact `spend`, `impressions`, `clicks` totals parity, (c) KPI card = table sum = chart sum = CSV export sum |
| 9 | **Success Criteria** | Exact parity between TikTok API sync and TikTok Ads Manager CSV on identical scope; 100% campaign names resolved; 1-row-per-campaign default + daily drill-down verified |
| 10 | **Failure / Abort Conditions** | TikTok OAuth token invalid/expired (`40105`), QPS throttling (`40100`) exceeding retry budget, or scope mismatch → halt immediately and log diagnostic receipt |
| 11 | **Credential Source & Custody** | Existing encrypted TikTok OAuth token (read-only scopes) inside isolated qualification DB; never logged or committed |
| 12 | **Retention & Cleanup Plan** | Drop isolated qualification DB within 7 days after Owner review; retain only redacted parity comparison artifact |
| 13 | **Rollback / Kill-Switch Plan** | Unified Kill-Switch halts `tiktok-ads` jobs; strictly read-only so zero external mutations occur |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** (1) APPROVE/REJECT `OD-04-ADAPTIVE-TIK`, (2) exact `advertiser_id`, (3) provide matching 7-day TikTok Ads Manager native CSV export for parity comparison |
