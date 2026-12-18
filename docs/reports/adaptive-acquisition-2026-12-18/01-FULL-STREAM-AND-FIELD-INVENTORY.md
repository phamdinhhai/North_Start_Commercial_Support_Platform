# North Start — Full Stream & Field Inventory (Truthful Rebaseline)

- **Generated:** 2026-12-18T22:18:00+07:00
- **Workspace:** `D:/AI-for-Enterprise/ns-unified-runtime-closure`
- **Branch:** `candidate/unified-runtime-closure`
- **Summary:** 24/30 implemented & offline contract verified, 22/30 PG16 verified, 8/30 composed offline verified, **0/30 live verified (`OD-04` HOLD)**; 2 separate avatar enrichment tracks (`page_avatar`, `customer_avatar`) implemented & composed offline, 0/2 live.
- **Live Provider Verification:** **0/30 (`OD-04` HOLD)** — zero live provider API calls executed; offline native protocol verification uses controlled transport injection on the exact same live code path.

| # | Stream ID | Platform | Impl | Contract | PG16 | Composed | Live | Primary Native Route |
|---|---|---|---|---|---|---|---|---|
| 1 | `pancake.customer_profiles` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET /api/public_api/v1/pages/{page_id}/page_customers with since/until/page_number/page_size<=100/total) |
| 2 | `pancake.conversations` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET /api/public_api/v2/pages/{page_id}/conversations with last_conversation_id, 60/call, since/until preserved across checkpoints) |
| 3 | `pancake.messages` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET /api/public_api/v1/pages/{page_id}/conversations/{conversation_id}/messages; calibrated `current_count` modes `offset_from_newest` / `backward_index_from_total` / fail-safe `uncalibrated_single_page`, 30/call, overlap dedup, boundary overfetch discard, full MessagesResponse context & zero-msg `conversation_only`) |
| 4 | `pancake.media_attachments` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp + PgMediaAssetStore (redirect-guarded SSRF + magic-byte validation) |
| 5 | `pancake.tags` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Page tags catalog + conversation tag list) |
| 6 | `pancake.staff_assignment` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Page staff list + conversation assignee_ids) |
| 7 | `pancake.statistics` | pancake | DECLARED_ONLY | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Pancake Page Statistics API) |
| 8 | `pancake.pos` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Pancake POS Orders API -> pos_order_observation) |
| 9 | `meta_ads.accounts` | meta-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Graph API /me/adaccounts & /act_{id}) |
| 10 | `meta_ads.campaigns` | meta-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://graph.facebook.com/v25.0/act_{id}/campaigns resumable cursor >100 campaigns) |
| 11 | `meta_ads.adsets` | meta-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://graph.facebook.com/v25.0/act_{id}/adsets resumable multi-page cursor via `includeHierarchyEdges` & per-edge checkpoints) |
| 12 | `meta_ads.ads` | meta-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://graph.facebook.com/v25.0/act_{id}/ads resumable multi-page cursor via `includeHierarchyEdges` & per-edge checkpoints) |
| 13 | `meta_ads.creatives_media` | meta-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Graph API /act_{id}/adcreatives + PgMediaAssetStore) |
| 14 | `meta_ads.reporting_insights` | meta-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://graph.facebook.com/v25.0/act_{id}/insights resumable cursor >100 rows, null metrics preserved, non-additive reach/frequency guarded, canonical PgAdsReportingStore readback) |
| 15 | `meta_ads.lead_forms` | meta-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | provider_webhook_push (leadgen) + official_rest_sdk_mcp polling backfill -> PgLeadFormIntakeStore |
| 16 | `tiktok_ads.accounts` | tiktok-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (TikTok Marketing API /oauth2/advertiser/get/ & /advertiser/info/) |
| 17 | `tiktok_ads.campaigns` | tiktok-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://business-api.tiktok.com/open_api/v1.3/campaign/get/ page_info >100 campaigns; preserves STANDARD/SMART_PLUS/SPARK/GMV_MAX) |
| 18 | `tiktok_ads.adgroups` | tiktok-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://business-api.tiktok.com/open_api/v1.3/adgroup/get/ resumable multi-page via `includeHierarchyEdges` & per-edge checkpoints) |
| 19 | `tiktok_ads.ads` | tiktok-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://business-api.tiktok.com/open_api/v1.3/ad/get/ resumable multi-page via `includeHierarchyEdges` & per-edge checkpoints) |
| 20 | `tiktok_ads.creatives_media` | tiktok-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (/file/video/ad/info/ & /file/image/ad/info/ -> PgMediaAssetStore) |
| 21 | `tiktok_ads.reporting_insights` | tiktok-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (GET https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/ page_info >100 rows, real advertiser currency/timezone, canonical PgAdsReportingStore readback) |
| 22 | `tiktok_ads.lead_forms` | tiktok-ads | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Lead Task Create/Download polling backfill) + optional webhook -> PgLeadFormIntakeStore |
| 23 | `pancake.page_directory` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Account-First Resource Discovery) |
| 24 | `pancake.customer_notes` | pancake | DECLARED_ONLY | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Page customer detail notes) |
| 25 | `pancake.posts_and_comments` | pancake | DEFERRED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Pancake Posts/Comments API) |
| 26 | `pancake.call_logs` | pancake | NOT_IMPLEMENTED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | UNSUPPORTED_BY_CURRENT_CONNECTOR (manual structured import fallback only) |
| 27 | `pancake.staff_performance` | pancake | DEFERRED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Pancake Statistics by Staff) |
| 28 | `pancake.ad_referrals` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Extracted from conversation referral payload via extractPancakeConversationMetadata) |
| 29 | `pancake.pos_catalog_inventory` | pancake | IMPLEMENTED | VERIFIED_OFFLINE | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | official_rest_sdk_mcp (Pancake POS Products/Variations API) |
| 30 | `pancake.crm_customers_legacy` | pancake | DEFERRED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED | NOT_VERIFIED_OD04_HOLD | manual_structured_import / read-only migration adapter |

## Separate Avatar Enrichment Tracks (Measured Independently)

| Track ID | Service | Default Policy | Impl | Contract | PG16 | Composed | Live |
|---|---|---|---|---|---|---|---|
| `enrichment.pancake.page_avatar` | `product/src/application/integration/pancake-avatar-media.service.ts` | reference_only (allowlisted CDN 301 check, token-redacted; binary download requires explicit OD-04 media grant) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
| `enrichment.pancake.customer_avatar` | `product/src/application/integration/pancake-avatar-media.service.ts` | reference_only (separate from page_avatar; binary download requires explicit OD-04 media grant) | IMPLEMENTED | VERIFIED_OFFLINE | VERIFIED_OFFLINE_PG16 | VERIFIED_COMPOSED_OFFLINE | NOT_VERIFIED_OD04_HOLD |
