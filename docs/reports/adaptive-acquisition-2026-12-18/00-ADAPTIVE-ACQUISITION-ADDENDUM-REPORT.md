# Adaptive Data Acquisition & Synchronization Addendum — Reuse Audit, Route Selection & Live Qualification Packets

- **Date:** 2026-12-18 ICT
- **Baseline Anchor:** `d95ff2ba41bbde9b2a83830783a831232c36d428` (`candidate/gr03-pdx-integrated`, Hosted CI `50125090134` 4/4 `SUCCESS`)
- **Related Artifacts:**
  - ADR: [ADR-ADAPTIVE-ACQUISITION-001.md](ADR-ADAPTIVE-ACQUISITION-001.md)
  - Machine-Readable Matrix: [per-stream-route-comparison-matrix.json](per-stream-route-comparison-matrix.json)
  - Parent Deep Review: [00-CONNECTED-PLATFORM-DEEP-REVIEW.md](../connected-platform-review-2026-12-18/00-CONNECTED-PLATFORM-DEEP-REVIEW.md)

## 1. Historical Research Reuse Audit (§2)

| Artifact | Inspected Status | Reused In Adaptive Control Plane | Explicitly NOT Promoted |
|---|---|---|---|
| `docs/research/adaptive-integration-2026-11-14/README.md` | Verified on disk | Event identity rule (never dedup by `message_count`); POS webhook configured-secret & 30s ACK-after-persist contract; explicit `UNKNOWN` gap persistence | Private Pancake Phoenix WebSocket (`RESEARCH_ONLY` — 10,301 dropped events, unverified replay) |
| `docs/reports/r4.14-hybrid-third-party-integrations/browser-engine-implementation.md` + `product/src/adapters/hybrid-browser-runtime/` (10 files) | Verified on disk | Explicit Configure/Start/Upload/Stop/Disconnect consent; durable 1,000-record local outbox; explicit receipt ACK; restart gap reporting | No message body, media, cookie, or provider token capture (ADR-009 preserved) |
| `docs/reports/unified-execution-2026-11-16/browser-companion.md` + `product/src/adapters/browser-companion/` (17 files) + `product/scripts/hybrid-browser/` (18 files) | Verified on disk | ADR-009 `no-body-digest` invariant, scope-drift rejection (`drift.mjs`), conflict retention on upload | Not an unattended content sync connector; human-authorized UI verification & export assistance only |

## 2. Comparative Spike Verdict — Managed/OSS ELT & Downstream Destinations (§3.6–§3.7)

| Candidate | Scope & Capabilities | Auth / License / Cost Reality | Verdict |
|---|---|---|---|
| **Airbyte `source-facebook-marketing`** | Accounts, Campaigns, AdSets, Ads, Creatives, Insights (incremental state) | Calls same Meta Graph API (`ads_read`); ELv2/mixed licensing; requires deploying Airbyte runtime & credential custody review | **DEFERRED (`COMPARATIVE_SPIKE_ONLY`)** — native `meta-system-user-connector` + `meta-insights-enrichment` already satisfies current scope with lower infra overhead |
| **BigQuery Facebook Ads Data Transfer** | Scheduled partitioned Meta Ads tables in BigQuery | Requires paid GCP/BigQuery billing, external data-processing approval, and separate Meta OAuth grant | **DEFERRED (`COMPARATIVE_SPIKE_ONLY`)** — no paid warehouse added until measured volume justifies it |
| **Airbyte `source-tiktok-marketing`** | Advertisers, Campaigns, AdGroups, Ads, Reports | Calls same TikTok Marketing API under identical app/advertiser permissions; ELv2 licensing | **DEFERRED (`COMPARATIVE_SPIKE_ONLY`)** — native `tiktok-ads-connector` + 30-day chunking + campaign enrichment is simpler and already tested |
| **Pancake POS → Google Sheets / Lark Base** | POS Orders / Customers downstream tables | Downstream sync covers POS orders only; NEVER replaces Pancake Chat message/media history | **CANDIDATE_POS_ONLY** — usable only as optional POS reconciliation source if explicitly enabled |
| **Ads Manager Scheduled Custom CSV (Meta & TikTok)** | Official CSV exports for independent reconciliation | Scheduled emails commonly contain user-authenticated download links (NOT automatically accessible attachments) | **QUALIFIED_OFFLINE (`manual_import` / `reconciliation`)** — ingested via checksum + schema-drift validated importer; operator downloads file |

## 3. Exact Live Qualification Packets (Gated on Owner `OD-04` — Zero Live Calls Executed)

### Packet `OD-04-ADAPTIVE-PAN` (Pancake Multi-Route Read-Only Qualification)
- **Allowed Resources:** 1–2 explicitly allowlisted `page_id`s in a designated pilot workspace.
- **Routes Tested:** (1) `official_rest_sdk_mcp` bounded history read (`<= 5` pages, `<= 100` messages/conversation) + (2) `provider_webhook_push` signed/configured-secret read-only receipt capture (if webhook endpoint enabled) + (3) optional operator-exported CSV for reconciliation comparison.
- **Denominators & Metrics:** Message count parity between webhook receipts and REST history over a fixed 24h window; duplicate rate; event lag; attachment/avatar/tag field completeness; 0 Lead amplification (`leads_created == unique_conversations`).
- **Stop / Rollback Conditions:** Any HTTP 429 burst exceeding retry cap, any foreign `page_id`, any token leak in logs, or `> 1` Lead per conversation immediately halts sync without mutating operational CRM state.

### Packet `OD-04-ADAPTIVE-META` (Meta Ads API + Native CSV Reconciliation Qualification)
- **Allowed Resources:** 1 allowlisted `act_<id>` Ad Account (`ads_read` read-only).
- **Routes Tested:** (1) `official_rest_sdk_mcp` (`/insights` multi-page + `/campaigns` independent join over fixed 7-day window) + (2) operator-downloaded Meta Ads Manager CSV for the EXACT same 7-day window, timezone, currency, and attribution setting.
- **Denominators & Metrics:** Campaign count parity, exact spend/impressions/clicks variance (must be `0` or explicitly flagged `CONFLICT_VISIBLE`), named-campaign coverage (`campaignName != null`), zero double-counting across both routes.
- **Stop / Rollback Conditions:** Scope/currency/timezone mismatch, schema drift, or auth error (`190`/`200`) stops and records `EXPIRED`/`DENIED` without silent overwrite.

### Packet `OD-04-ADAPTIVE-TIK` (TikTok Ads API + Scheduled/Downloaded CSV Reconciliation Qualification)
- **Allowed Resources:** 1 allowlisted `advertiser_id` (`campaign.read`, `report.read` read-only).
- **Routes Tested:** (1) `official_rest_sdk_mcp` (`report/integrated/get` 7-day window + `/campaign/get` metadata join) + (2) operator-downloaded TikTok Ads Manager CSV for the identical 7-day window, timezone, and currency.
- **Denominators & Metrics:** Campaign count parity, expanded video/engagement/conversion field coverage, Smart+/Spark campaign type retention, zero double-counting, explicit `UNKNOWN` for absent upstream denominators.
- **Stop / Rollback Conditions:** Auth error (`40001`/`40102`/`40105`), rate limit (`40100`/`40133`) exhaustion, or schema drift stops and quarantines cleanly.
