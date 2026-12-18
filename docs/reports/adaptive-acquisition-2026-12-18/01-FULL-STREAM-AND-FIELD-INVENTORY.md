# North Start — Granular 30-Stream & Field-Level Acquisition Inventory (Part B §6)

- **Date:** 2026-12-18 ICT
- **Machine-Readable Inventory (30 streams + 2 avatar enrichment tracks):** [`full-stream-and-field-inventory.json`](full-stream-and-field-inventory.json)
- **Machine-Readable 30-Stream Route Comparison Matrix (9 routes incl. REST vs MCP separately):** [`per-stream-route-comparison-matrix.json`](per-stream-route-comparison-matrix.json)
- **Live Verification Posture:** **0/30 `LIVE_VERIFIED`** (`OD-04` HOLD; zero live provider API calls executed). Every stream is classified independently across 5 evidence layers: **Implementation | Contract | PG16 | Composed | Live**. Unknown source denominators remain explicitly **`UNKNOWN`** (I-08).

## 1. Complete 30-Stream 5-Layer Classification Matrix

| # | Stream ID | Platform | Primary Route | Implementation | Contract | PG16 | Composed | Live |
|---|---|---|---|---|---|---|---|---|
| 1 | `pancake.customer_profiles` | pancake | official_rest_sdk_mcp (Pancake Page Customers API) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 2 | `pancake.conversations` | pancake | official_rest_sdk_mcp (GET /v1/pages/{pageId}/conversations) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 3 | `pancake.messages` | pancake | official_rest_sdk_mcp (GET /v1/pages/{pageId}/conversations/{convId}/messages) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 4 | `pancake.media_attachments` | pancake | official_rest_sdk_mcp + PgMediaAssetStore (redirect-guarded SSRF + magic-byte validation) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 5 | `pancake.tags` | pancake | official_rest_sdk_mcp (Page tags catalog + conversation tag list) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 6 | `pancake.staff_assignment` | pancake | official_rest_sdk_mcp (Page staff list + conversation assignee_ids) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 7 | `pancake.statistics` | pancake | official_rest_sdk_mcp (Pancake Page Statistics API) | DECLARED_ONLY | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 8 | `pancake.pos` | pancake | official_rest_sdk_mcp (Pancake POS Orders API -> pos_order_observation) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 9 | `meta_ads.accounts` | meta-ads | official_rest_sdk_mcp (Graph API /me/adaccounts & /act_{id}) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 10 | `meta_ads.campaigns` | meta-ads | official_rest_sdk_mcp (Graph API /act_{id}/campaigns) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 11 | `meta_ads.adsets` | meta-ads | official_rest_sdk_mcp (Graph API /act_{id}/adsets) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 12 | `meta_ads.ads` | meta-ads | official_rest_sdk_mcp (Graph API /act_{id}/ads) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 13 | `meta_ads.creatives_media` | meta-ads | official_rest_sdk_mcp (Graph API /act_{id}/adcreatives + PgMediaAssetStore) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 14 | `meta_ads.reporting_insights` | meta-ads | official_rest_sdk_mcp (Graph API /act_{id}/insights, time_increment=1, async report jobs for wide windows) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 15 | `meta_ads.lead_forms` | meta-ads | provider_webhook_push (leadgen) + official_rest_sdk_mcp polling backfill -> PgLeadFormIntakeStore | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 16 | `tiktok_ads.accounts` | tiktok-ads | official_rest_sdk_mcp (TikTok Marketing API /oauth2/advertiser/get/ & /advertiser/info/) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 17 | `tiktok_ads.campaigns` | tiktok-ads | official_rest_sdk_mcp (GET /open_api/v1.3/campaign/get/) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 18 | `tiktok_ads.adgroups` | tiktok-ads | official_rest_sdk_mcp (GET /open_api/v1.3/adgroup/get/) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 19 | `tiktok_ads.ads` | tiktok-ads | official_rest_sdk_mcp (GET /open_api/v1.3/ad/get/) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 20 | `tiktok_ads.creatives_media` | tiktok-ads | official_rest_sdk_mcp (/file/video/ad/info/ & /file/image/ad/info/ -> PgMediaAssetStore) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 21 | `tiktok_ads.reporting_insights` | tiktok-ads | official_rest_sdk_mcp (GET /open_api/v1.3/report/integrated/get/ + async task for large windows) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| 22 | `tiktok_ads.lead_forms` | tiktok-ads | official_rest_sdk_mcp (Lead Task Create/Download polling backfill) + optional webhook -> PgLeadFormIntakeStore | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 23 | `pancake.page_directory` | pancake | official_rest_sdk_mcp (Account-First Resource Discovery) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 24 | `pancake.customer_notes` | pancake | official_rest_sdk_mcp (Page customer detail notes) | DECLARED_ONLY | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 25 | `pancake.posts_and_comments` | pancake | official_rest_sdk_mcp (Pancake Posts/Comments API) | DEFERRED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 26 | `pancake.call_logs` | pancake | UNSUPPORTED_BY_CURRENT_CONNECTOR (manual structured import fallback only) | NOT_IMPLEMENTED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 27 | `pancake.staff_performance` | pancake | official_rest_sdk_mcp (Pancake Statistics by Staff) | DEFERRED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 28 | `pancake.ad_referrals` | pancake | official_rest_sdk_mcp (Extracted from conversation referral payload via extractPancakeConversationMetadata) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 29 | `pancake.pos_catalog_inventory` | pancake | official_rest_sdk_mcp (Pancake POS Products/Variations API) | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |
| 30 | `pancake.crm_customers_legacy` | pancake | manual_structured_import / read-only migration adapter | DEFERRED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD |

## 2. Independently Measurable Enrichment Tracks (Page & Customer Avatars)

| Track ID | Parent Stream | Storage & Security Boundary | Implementation | Contract | PG16 | Composed | Live |
|---|---|---|---|---|---|---|---|
| `enrichment.pancake.page_avatar` | `pancake.page_directory` | `PgMediaAssetStore` magic-byte + pinned-IP SSRF guard | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| `enrichment.pancake.customer_avatar` | `pancake.customer_profiles` | `PgMediaAssetStore` magic-byte + pinned-IP SSRF guard | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |

## 3. Honest Classification Note on `pancake.call_logs`

- Status: **`UNSUPPORTED_BY_CURRENT_CONNECTOR_PROVIDER_UNVERIFIED`** (explicitly distinguishes *not implemented in current North Start Pancake connector* from *provider unavailable*; live Pancake telephony API support has not yet been probed under `OD-04`).

## 4. Offline Comparative Route Measurements (250 Synthetic Records × 20 Iterations)

| Route Family | Payload Size (Bytes) | Parse + Normalize (ms) | Transport Hops | Practical Finding (Offline Only — Live Requires OD-04) |
|---|---:|---:|---:|---|
| `official_rest_api` | 22855 | 3.16 | 1 | Lowest runtime/credential surface; direct grant metering & retry control |
| `official_mcp_server` | 26430 | 3.04 | 2 | Adds JSON-RPC double-parse & sidecar/token surface (`-3.8%` parse overhead vs REST); MCP tokens gated on `CRED-2026-12-17-MCP-01` |
| `manual_controlled_import` (CSV) | 10627 | 3.64 | 0 | Smallest payload & zero provider API quota; authoritative parity oracle for Ads Manager CSV comparison, high operator effort |

## 5. Governance & ADR-009 Boundaries

- **Native REST APIs + Webhook + Backfill** are evaluated pragmatically per stream (never preordained winners; live performance & coverage require `OD-04`).
- **Provider webhooks** (`pancake.messages`, `meta_ads.lead_forms`, `tiktok_ads.lead_forms`) require write-authorized subscription registration and are excluded from read-only `OD-04` packets.
- **Private WebSocket** (`pancake` Phoenix WS: 10,301 dropped events in research) stays strictly `RESEARCH_ONLY`; **browser companion** stays strictly **ADR-009 metadata-only** (zero message bodies, media, or credential extraction).
- **Platform conversions vs CRM revenue:** Ads insights and lead forms never claim canonical CRM revenue (`PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN`).
