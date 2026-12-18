# Pancake Official OpenAPI & Webhook Pinned Specifications (2026-12-18)

## 1. Pinned Artifacts & Cryptographic Checksums

| File | Source URL | Retrieved (UTC) | Upstream Raw Bytes / SHA-256 | Committed Normalized (LF, no trailing WS) SHA-256 |
|---|---|---|---|---|
| `openapi.yaml` | `https://developer.pancake.biz/openapi/openapi.yaml` | `2026-12-18` | `192,093` / `DD94FEE2F0F2F0360707165A60CFA2FB66571039E32F4340267914E21F7F4825` | `EFF5E519C278AAFCFB86776CF2C570128FD3ED847DAFDD1E86744E1DE84E5D96` |
| `webhook.yaml` | `https://developer.pancake.biz/openapi/webhook.yaml` | `2026-12-18` | `41,826` / `1C6914028A8C51902E5F5F22D8BFA3E288D56C3D0B7042C2F069A33F4F947AA3` | `EA7F68CB892A3B914CE2B1412B0D536DA77A1C88EA30348146BE1A0E9B581F99` |

## 2. Official Base URLs & Authentication

| Surface | Official Base URL | Auth Query Param | Notes |
|---|---|---|---|
| User API | `https://pages.fm/api/v1` | `access_token` (90d TTL) | `GET /pages`, `GET /pages/{page_id}/avatar/{psid}` (HTTP 301 CDN), `GET /pke_chat_plugin/messages` |
| Page API v2 | `https://pages.fm/api/public_api/v2` | `page_access_token` | **ONLY** `GET /pages/{page_id}/conversations` (fixed 60/call, `last_conversation_id`, `since`/`until` Unix sec UTC, `order_by=inserted_at|updated_at`) |
| Page API v1 | `https://pages.fm/api/public_api/v1` | `page_access_token` | Messages (`current_count`, fixed 30/call), `page_customers` (`since`, `until`, `page_number`, `page_size<=100`, returns `total`), `users`, `tags`, `posts`, `ads`, `export_data`, `sip_call_logs`, `quick_replies`, `quick_reply_topics`, 7 `/statistics/*` endpoints |
| Official MCP | `https://mcp.pancake.biz/mcp` | `X-Pancake-Read-Only: true` + local allowlist | Read-only tool schema allowlist enforced client-side |

> **Security invariant:** Query tokens MUST never be logged in URLs, error strings, metrics, or audit metadata.

## 3. Protocol Quirks Verified Directly from Pinned YAMLs

1. **HTTP 200 Error Payload Quirk:** Pancake APIs may return HTTP `200` with `{ "success": false, ... }`. Adapters MUST inspect `body.success === false` on HTTP 200.
2. **Rate Limit:** Public limit is `5 calls/sec/page_id`. North Start defaults conservatively to `2–3 calls/sec/page_id` with exponential backoff + jitter on `429`.
3. **Timestamp Semantics:** REST datetimes are UTC+0 ISO strings **without trailing `Z`** — parse explicitly as UTC (`+ 'Z'`). Exceptions: `date_range` on `statistics/customer_engagements` & `statistics/users`, and `inserted_at` on `statistics/customer_feedbacks` use page local timezone.
4. **Message Schema (`openapi.yaml`):** `id`, `conversation_id`, `page_id`, `message`, `original_message`, `inserted_at` (no `updated_at`), `is_removed` (NOT `is_deleted`), `removed_by?`, `parent_id?`, `edit_history?`, `from: { id, name, uid?, admin_id?, admin_name?, ai_generated, is_automated }`, `attachments[]`.
5. **Pages Discovery Quirk (`GET /pages`):** Response may carry both `pages[]` and `categorized.{activated,inactivated,hidden,nopermission,activated_page_ids}` shapes; adapters must parse both cleanly.
6. **Webhook (`webhook.yaml`):**
   - 5 official events: `messaging`, `conversation` (`request_id` UUID + monotonic integer `version` — apply only when `version > last_processed_version`), `post`, `subscription`, `connect_status`.
   - **No HMAC signature header is documented** in `webhook.yaml`; only fixed source IP `203.171.22.6` + per-page callback URL.
   - Native receiver must therefore enforce an unguessable per-connection callback path secret + optional source IP allowlist (`203.171.22.6`) + fail-closed `page_id` tenant binding + `< 5s` durable async ACK (provider auto-suspends webhooks at `>80%` error rate AND `>=300` failed calls in 30 minutes).
   - Never reuse POS webhook secret/retry contracts for Pancake Chat.

## 4. MarCom-OS (`4f9e58b539c62f388106832507c3f6eec82ceee6`) Line-Verified Reuse Mapping

- `packages/connectors/ads/read-contract.js` → IANA timezone + 3-char ISO currency validation, strict `YYYY-MM-DD` calendar-day round-trip, string-decimal metrics (`/^\d{1,18}(\.\d{1,6})?$/`), `redirect: 'error'` + bounded timeout transport.
- `packages/connectors/ads/adport.js` → Meta Graph `v25.0` auth/rate-limit error code classification, campaign/adset/ad/creative field lists, timing-safe `X-Hub-Signature-256` verification.
- `packages/connectors/ads/tiktok.js` → TikTok `v1.3` auth/rate-limit codes, strict `page_info` validation (`info.page === page`, `total_page >= page`), hierarchy levels (`AUCTION_ADVERTISER/CAMPAIGN/ADGROUP/AD`) — extended in North Start with resumable cursor continuation past 100 rows.
- `packages/worker/provider-jobs.js` → 7-day completed-day window guard (Ads only, never Pancake realtime), `seenCursors` loop detection, monotonic watermark advancement.
- `packages/attribution/contract.js` → Exact-match attribution + explicit `unattributedRevenue` bucket (upgraded to exact decimal/minor-unit arithmetic in North Start; `MM-1` remains open).
