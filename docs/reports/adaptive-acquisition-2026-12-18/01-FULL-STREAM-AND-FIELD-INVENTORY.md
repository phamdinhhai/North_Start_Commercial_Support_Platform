# North Start — Granular Per-Stream & Field-Level Acquisition Inventory (§5)

- **Date:** 2026-12-18 ICT
- **Branch:** `candidate/gr03-pdx-integrated`
- **Machine-Readable Source of Truth:** [`full-stream-and-field-inventory.json`](file:///D:/AI-for-Enterprise/ns-gr03-pdx/docs/reports/adaptive-acquisition-2026-12-18/full-stream-and-field-inventory.json)
- **Live Verification Posture:** **0/22 `LIVE_VERIFIED`** — all streams remain `QUALIFIED_OFFLINE_*` or `DECLARED_NOT_YET_IMPLEMENTED_LIVE_UNKNOWN` pending explicit Owner authorization under `OD-04`. Where upstream source support is unestablished, this inventory explicitly preserves **`UNKNOWN`** (I-08).

## 1. Stream Decomposition Summary (22 Distinct Streams)

No platform is collapsed into a coarse single bucket. Each stream carries all 18 required §5 attributes in the JSON inventory above and is summarized below.

### A. Pancake Platform (8 Distinct Streams)

| # | Stream ID | Object Stream | Primary Route | Fallback / Enrichment | Auth & Scope | Webhook Status | Historical Backfill & Limits | Current Status |
|---|---|---|---|---|---|---|---|---|
| 1 | `pancake.customer_profiles` | Customer Profiles | Official REST (`Page Customers`) | Manual CSV / On-demand detail | Page Access Token (`page_customers`) | `UNKNOWN` | Paginated; denominator `UNKNOWN` | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 2 | `pancake.conversations` | Conversations | Official REST (`/conversations`) | Manual CSV / Sliding-window recon | Page Access Token (`conversations`) | `UNVERIFIED` | Multi-batch resumable cursor | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 3 | `pancake.messages` | Messages | Official REST (`/messages`) | Manual archive / Multi-batch backfill | Page Access Token; **ADR-009** blocks unapproved browser content capture | `UNVERIFIED` (WS/webhook replay unproven) | Resumable beyond 100-msg cap (`runPancakeResumableHistoryBatch`); upstream retention `UNKNOWN` | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 4 | `pancake.media_attachments` | Media & Attachments (Image/Video/Audio/File/Sticker) | Official REST + `PgMediaAssetStore` | `reference_only` explicit unavailable/expired badge | **Separate** `OD-04-ADAPTIVE-PAN-MEDIA` approval | `NONE` | Byte-bounded (10 MB), magic-byte + redirect SSRF guard | `QUALIFIED_OFFLINE_PG16` |
| 5 | `pancake.tags` | Tags | Official REST (Page tags + conv tags) | Embedded payload tags | Page Access Token (read-only) | `UNKNOWN` | Current snapshot; edit audit `UNKNOWN` | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 6 | `pancake.staff_assignment` | Staff & Assignment | Official REST (Page staff + assignees) | Embedded assignee | Page Access Token; never auto-grants CRM RBAC (I-09) | `UNKNOWN` | Current snapshot; history `UNKNOWN` | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 7 | `pancake.statistics` | Page Statistics | Official REST (Stats API) | Manual CSV export | Page Access Token (`statistics`) | `NONE` | Date-windowed; max range `UNKNOWN` | `DECLARED_NOT_YET_IMPLEMENTED_LIVE_UNKNOWN` |
| 8 | `pancake.pos` | Pancake POS Orders | Official REST (`POS Orders` -> `pos_order_observation`) | Manual POS CSV | **Separate** POS Shop API Key | `UNVERIFIED` | Date-windowed paginated orders; I-10/I-11 anti-corruption | `QUALIFIED_OFFLINE_PG16` |

### B. Meta Ads Platform (7 Distinct Streams)

| # | Stream ID | Object Stream | Primary Route | Fallback / Enrichment | Auth & Scope | Webhook Status | Historical Backfill & Limits | Current Status |
|---|---|---|---|---|---|---|---|---|
| 9 | `meta_ads.accounts` | Ad Accounts | Graph API `/me/adaccounts` | Manual CSV | OAuth / System User (`ads_read`) | `NONE` | Point-in-time directory | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 10 | `meta_ads.campaigns` | Campaigns | Graph API `/campaigns` | Ads Manager CSV | `ads_read` | `NONE` | Full catalog incl. PAUSED/ARCHIVED | `QUALIFIED_OFFLINE_PG16` |
| 11 | `meta_ads.adsets` | Ad Sets | Graph API `/adsets` | Ads Manager CSV | `ads_read` | `NONE` | Full adset catalog | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 12 | `meta_ads.ads` | Ads | Graph API `/ads` | Ads Manager CSV | `ads_read` | `NONE` | Full ad catalog (links to referral `ad_id`) | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 13 | `meta_ads.creatives_media` | Creatives & Media | Graph API `/adcreatives` + `PgMediaAssetStore` | `reference_only` thumbnail | `ads_read` (+ `pages_read_engagement` for post media) | `NONE` | Active/reported creatives + signed URL refresh | `QUALIFIED_OFFLINE_PG16` |
| 14 | `meta_ads.reporting_insights` | Reporting Insights | Graph API `/insights` (daily + async) | Ads Manager native CSV parity | `ads_read` | `NONE` | Up to 37 months; rolling 7d/28d revision restatement | `QUALIFIED_OFFLINE_PG16` |
| 15 | `meta_ads.lead_forms` | Lead Forms & Submissions | Webhook + Polling Backfill -> `PgLeadFormIntakeStore` | Meta Leads Center CSV | `leads_retrieval` + `pages_manage_ads` (**webhook subscribe = WRITE, excluded from pure read-only OD-04**) | Exists (HMAC-SHA256), `UNVERIFIED` | **90-day Meta retention limit**; idempotent replay | `QUALIFIED_OFFLINE_PG16` |

### C. TikTok Ads Platform (7 Distinct Streams)

| # | Stream ID | Object Stream | Primary Route | Fallback / Enrichment | Auth & Scope | Webhook Status | Historical Backfill & Limits | Current Status |
|---|---|---|---|---|---|---|---|---|
| 16 | `tiktok_ads.accounts` | Advertiser Accounts | Marketing API `/advertiser/info/` | Manual CSV | TikTok OAuth (Advertiser Read) | `NONE` | Point-in-time directory | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 17 | `tiktok_ads.campaigns` | Campaigns | `/v1.3/campaign/get/` | TikTok Ads Manager CSV | Campaign Read | `NONE` | Full catalog (`page`/`page_size`) | `QUALIFIED_OFFLINE_PG16` |
| 18 | `tiktok_ads.adgroups` | Ad Groups | `/v1.3/adgroup/get/` | TikTok Ads Manager CSV | AdGroup Read | `NONE` | Full catalog | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 19 | `tiktok_ads.ads` | Ads | `/v1.3/ad/get/` | TikTok Ads Manager CSV | Ad Read | `NONE` | Full catalog | `QUALIFIED_OFFLINE_SYNTHETIC` |
| 20 | `tiktok_ads.creatives_media` | Creatives & Media | `/file/video|image/ad/info/` + `PgMediaAssetStore` | `reference_only` cover | Creative Library Read | `NONE` | Batch ID lookup + `tiktokcdn` SSRF guard | `QUALIFIED_OFFLINE_PG16` |
| 21 | `tiktok_ads.reporting_insights` | Reporting Insights | `/v1.3/report/integrated/get/` | TikTok Ads Manager CSV parity | Reporting Read | `NONE` | Partitioned date windows + rolling revision restatement | `QUALIFIED_OFFLINE_PG16` |
| 22 | `tiktok_ads.lead_forms` | Instant Forms & Submissions | Polling Backfill + optional Webhook -> `PgLeadFormIntakeStore` | TikTok Leads Center CSV | Lead Generation Read (**webhook subscribe = WRITE, excluded from pure read-only OD-04**) | Exists, `UNVERIFIED` | Platform retention window `UNKNOWN` until live check | `QUALIFIED_OFFLINE_PG16` |

## 2. Comparative Acquisition & ADR-009 Boundaries (§11)

- **Official REST/SDK/MCP** is the primary authoritative path for backfill and reconciliation across all 22 streams.
- **Provider webhooks** (`pancake.messages`, `meta_ads.lead_forms`, `tiktok_ads.lead_forms`) are never treated as sole source of truth and never assumed pure read-only when subscription registration requires a provider write call.
- **Browser companion / private WebSocket experiments** (`product/src/adapters/hybrid-browser-runtime/`, `product/src/adapters/browser-companion/`) remain strictly **ADR-009 metadata-only**; message bodies and media are forbidden on browser capture routes without a separate approved data-processing contract.
- **Platform conversions vs CRM revenue:** `meta_ads.reporting_insights`, `meta_ads.lead_forms`, `tiktok_ads.reporting_insights`, and `tiktok_ads.lead_forms` never claim canonical CRM revenue; every submission carries `PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN`.
