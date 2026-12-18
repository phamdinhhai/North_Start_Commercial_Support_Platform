# North Start — Granular Per-Stream & Field-Level Acquisition Inventory (§5)

- **Date:** 2026-12-18 ICT
- **Branch:** `candidate/gr03-pdx-integrated`
- **Machine-Readable Source of Truth:** [`full-stream-and-field-inventory.json`](file:///D:/AI-for-Enterprise/ns-gr03-pdx/docs/reports/adaptive-acquisition-2026-12-18/full-stream-and-field-inventory.json)
- **Live Verification Posture:** **0/22 `LIVE_VERIFIED`** — all streams remain `QUALIFIED_OFFLINE_*` or `DECLARED_NOT_YET_IMPLEMENTED_LIVE_UNKNOWN` pending explicit Owner authorization under `OD-04`. Where upstream source support is unestablished, this inventory explicitly preserves **`UNKNOWN`** (I-08).

## 1. Stream Decomposition Summary (30 Distinct Streams — Expanded per AG-09 / Part B §11)

No platform is collapsed into a coarse single bucket. All **30** streams carry the full 18 §5 attributes in [`full-stream-and-field-inventory.json`](file:///D:/AI-for-Enterprise/ns-gr03-pdx/docs/reports/adaptive-acquisition-2026-12-18/full-stream-and-field-inventory.json) (0/30 `LIVE_VERIFIED` — `OD-04` HOLD).

### Additional 8 Granular Pancake / Deep Review Streams (Streams 23–30)

| # | Stream ID | Object Stream | Primary Route | Verification Status | Justification / Gap |
|---|---|---|---|---|---|
| 23 | `pancake.page_directory` | Connected Page Directory | Account-First Discovery REST | `QUALIFIED_OFFLINE_SYNTHETIC` | Live confirmation under `OD-04-ADAPTIVE-PAN-META` |
| 24 | `pancake.customer_notes` | Customer & Conversation Notes | Page Customer Detail REST | `DECLARED_NOT_YET_IMPLEMENTED_LIVE_UNKNOWN` | Live endpoint field verification pending |
| 25 | `pancake.posts_and_comments` | Social Posts & Comments | Posts/Comments REST | `DEFERRED_AFTER_CORE_INBOX_HISTORY` | Explicitly deferred until core Inbox messages/media live-qualified |
| 26 | `pancake.call_logs` | Call & Telephony Logs | Manual Import Fallback Only | `UNSUPPORTED_EXPLICITLY_MARKED` | No verified Pancake telephony API contract; never scraped |
| 27 | `pancake.staff_performance` | Staff Response Metrics | Page Statistics REST | `DEFERRED_AFTER_CORE_INBOX_HISTORY` | Canonical Attention engine is authoritative; provider stats read-only |
| 28 | `pancake.ad_referrals` | Ad Referral Evidence (`ad_id`/`post_id`/`ctwa_clid`) | Extracted via `extractPancakeConversationMetadata` | `QUALIFIED_OFFLINE_SYNTHETIC` | Live Click-to-Chat payload check under `OD-04`; MM-1 attribution stays open |
| 29 | `pancake.pos_catalog_inventory` | POS Catalog & Variations | POS Products/Variations REST | `QUALIFIED_OFFLINE_SYNTHETIC` | Anti-corruption boundary (I-10); native W1 Product Catalog is canonical |
| 30 | `pancake.crm_customers_legacy` | Pancake Built-In CRM Records | Read-Only Import / Migration | `INTENTIONALLY_DEFERRED_ANTI_CORRUPTION_BOUNDARY` | Native CRM First (I-01/I-06/I-10); deferred to migration milestone |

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
