# NORTH START — BOUNDED LIVE QUALIFICATION PACKETS (PANCAKE, META ADS, TIKTOK ADS)

> **Status:** `PREPARED / HOLD` — Zero live recurring schedules activated, zero binary media acquisition (`O-MEDIA HOLD`, `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`), zero hosted LLM spend (`O-AI HOLD`), zero external writes (`O-ACTIONS HOLD`).
> **Security:** Zero plaintext tokens, API keys, cookies, or customer PII included. All credentials are referenced solely by encrypted custody / environment reference identifiers.

---

## 1. Pancake Chat — Bounded Live Qualification Packet (`PK-LIVE-QUAL-01`)

| Field | Specification |
|---|---|
| **Target Environment** | Isolated Owner UAT (`127.0.0.1:3500`, DB `north_start_owner_uat` on `ns-unified-qa-pg:55501`) — NEVER Commercial Stable (`:3000` / `:55460`) |
| **Authorized Resources** | 3 Owner-selected Pancake Pages (out of 29 discovered workspace Pages; 26 remain explicitly unselected/excluded) |
| **Authorized Acquisition Routes** | Primary: Pancake REST API v1/v2 (`GET` read-only); Secondary read-only verification: Pancake Remote MCP (`allowlisted read-only tools only`); Webhook route: register/verify signature ONLY after explicit Owner authorization without modifying existing n8n/chatbot destinations |
| **Authorized Data Streams** | Conversations list + cursor pagination, per-conversation messages (including threads >100/500/1000 messages), customer directory metadata, tags, notes (read-only), staff/assignee directory, read watermarks, media metadata references (`reference_only`), ad-referral metadata |
| **Explicitly Excluded / Gated Streams** | Outbound message send, tag mutation, staff reassignment, read-state mutation, note write (`O-ACTIONS HOLD`); live binary media download (`O-MEDIA HOLD`); Pancake POS / separate CRM scopes unless explicitly granted |
| **Date Window** | Initial backfill window: explicit 365-day bounded lookback (with verified earliest source timestamp reconciliation explaining the September 5, 2025 earliest message boundary); incremental window: 15-minute cursor continuation ONLY after Owner authorizes schedule unpause |
| **Credential Reference** | Encrypted custody record in `source_connection` / `integration_parent_account` (`enc:v1:*` per-workspace HKDF+AES-256-GCM; zero `.env` plaintext fallback) |
| **Request Budget & Rate Limits** | Max 120 req/min per Page, hard cap 5,000 requests per qualification run; HTTP 429/5xx exponential backoff (2s → 4s → 8s → max 60s), halt after 5 consecutive provider failures without advancing checkpoint |
| **Media Limits** | Metadata references only (`cached_content_b64 = NULL` for live fetches while `O-MEDIA HOLD` is active); max 64 KB observation cap with overflow persisted to protected evidence store with SHA-256 digest (never silent truncation) |
| **Expected Source Comparators** | Per-Page distinct `conversation_id`, distinct `message_id`, distinct `page_customer_id`, earliest/latest `occurred_at`, and zero unresolved silent drops (any skipped record quarantined in `source_receipt.quarantine_reason`) |
| **Retention & Rollback** | Preserve sanitized snapshot before run (`pg_dump --schema-only` + encrypted UAT backup). Rollback: pause schedules (`UPDATE integration_sync_schedule SET enabled=FALSE`), revoke webhook binding if created, restore pre-run snapshot; append-only audit rows preserved |
| **Owner Gates Required** | `O-PANCAKE-SCHED` (unpause 3x15m schedules), `O-MEDIA` (if binary fetch desired), `O-WEBHOOK-LIVE` (if live webhook registration desired) |

---

## 2. Meta Ads — Bounded Live Qualification Packet (`META-LIVE-QUAL-01`)

| Field | Specification |
|---|---|
| **Target Environment** | Isolated Owner UAT (`127.0.0.1:3500`, `north_start_owner_uat`) |
| **Authorized Resources** | 7 Owner-selected Meta Ad Accounts (out of 8 discovered; 1 remains explicitly unselected/ineligible) |
| **Authorized Acquisition Routes** | Primary: Meta Marketing Graph API (read-only `insights`, `campaigns`, `adsets`, `ads`, `adcreatives`); Complementary: Meta Ads MCP (read-only tools bound to identical canonical Ad Account resource IDs — zero duplicate canonical resources) |
| **Authorized Data Streams** | Daily & account/campaign/adset/ad grain insights (`spend`, `impressions`, `clicks`, `reach`, native `actions` preserving distinct Meta messaging/lead/purchase action types), campaign/adset/ad status & naming metadata, creative metadata (thumbnail URL reference only) |
| **Explicitly Excluded / Gated Streams** | Campaign/adset/ad budget or status writes (`O-ACTIONS HOLD`), Lead Ads PII retrieval without explicit `leads_retrieval` Owner grant, binary creative media download (`O-MEDIA HOLD`) |
| **Date Window** | Bounded 90-day lookback in Ad Account native timezone (`account_currency` preserved per row — NEVER sum mixed currencies across accounts) |
| **Credential Reference** | Encrypted parent account token custody (`enc:v1:*` in `integration_parent_account` / `provider_oauth_grant`); scoped read-only `ads_read` token |
| **Request Budget & Rate Limits** | Max 60 req/min per Ad Account, hard cap 1,500 requests per qualification run; async report polling capped at 20 polls/job with exponential backoff; respect `X-Business-Use-Case-Usage` headers |
| **Media Limits** | Creative metadata & external thumbnail references only (`O-MEDIA HOLD`); zero unapproved binary download |
| **Expected Source Comparators** | Per Ad Account & per currency: exact parity against Meta Ads Manager export for `spend`, `impressions`, `clicks`, and native action breakdown (`messaging_conversation_started_7d` vs `lead`) — tolerance `<= 0.01%` rounding |
| **Retention & Rollback** | Immutable raw observations in `commercial_envelope`; rollback by disabling Meta connection schedule & marking qualification batch superseded without deleting historical audit receipts |
| **Owner Gates Required** | `O-META-LIVE-READ` (bounded refresh), `O-META-LEADS` (only if Lead Ads forms are added later) |

---

## 3. TikTok Ads — Bounded Live Qualification Packet (`TIKTOK-LIVE-QUAL-01`)

| Field | Specification |
|---|---|
| **Target Environment** | Isolated Owner UAT (`127.0.0.1:3500`, `north_start_owner_uat`) |
| **Authorized Resources** | 8 Owner-selected TikTok Advertiser Accounts (`8/8` authorized; canonical resource union enforced) |
| **Authorized Acquisition Routes** | Primary: TikTok Marketing Business API v1.3 (read-only synchronous & async reporting endpoints); Complementary: TikTok Ads MCP (read-only bound to identical canonical Advertiser IDs) |
| **Authorized Data Streams** | Campaign / Ad Group / Ad hierarchy metadata, daily reporting metrics (`spend`, `impressions`, `clicks`, native `conversion` / `onsite_form` / `messaging` result types kept strictly separate from CRM Leads), advertiser currency & timezone metadata |
| **Explicitly Excluded / Gated Streams** | Ad/budget/bid mutations (`O-ACTIONS HOLD`), Instant Form PII reads unless explicitly authorized, video/image creative binary downloads (`O-MEDIA HOLD`) |
| **Date Window** | Bounded 90-day lookback chunked into <= 30-day API slices per Advertiser Account native timezone |
| **Credential Reference** | Encrypted custody in `integration_parent_account` / `provider_oauth_grant` (`enc:v1:*` AES-256-GCM; zero plaintext secrets) |
| **Request Budget & Rate Limits** | Max 30 req/min per Advertiser Account, hard cap 1,500 requests per qualification run; retry on TikTok rate-limit code `40100` with exponential backoff |
| **Media Limits** | Metadata references only (`O-MEDIA HOLD`); zero unapproved video/image downloads |
| **Expected Source Comparators** | Per Advertiser Account & per currency: exact reconciliation against TikTok Ads Manager CSV export (`spend`, `impressions`, `clicks`, native `conversion`) with explicit disclosure that TikTok `conversion` != canonical CRM `Lead` |
| **Retention & Rollback** | Preserve pre-run DB snapshot & durable sync receipts; rollback disables recurring schedule and retains immutable audit/sync history |
| **Owner Gates Required** | `O-TIKTOK-LIVE-READ` (bounded refresh), `O-ACTIONS` remains `HOLD` |

---

## 4. Consolidated Gate Posture (Unchanged)

- **All 17 Owner Gates remain strictly `HOLD`.**
- **Live schedules:** 3 Pancake 15-minute schedules remain paused; no Meta/TikTok recurring schedules activated.
- **External mutations:** Zero outbound sends, zero ad-spend writes, zero CRM/Pancake remote mutations.
- **Hosted AI:** `O-AI HOLD` (`$0` hosted LLM spend); offline/PG16 qualification covered by `EVAL-06` (48 unseen cases).
