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

## 3. Exact Live Qualification Packets (Superseded by 4-Packet 14-Point Specification — Zero Live Calls Executed)

> **Canonical Pointer:** See [`OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md`](OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md) for the authoritative, verified **4-packet 14-point bounded read-only decision packets** (`OD-04-ADAPTIVE-PAN-META`, `OD-04-ADAPTIVE-PAN-MEDIA`, `OD-04-ADAPTIVE-META`, `OD-04-ADAPTIVE-TIK`) with concrete closed date windows (`2026-12-04..2026-12-17 ICT` for Pancake, `2026-12-11..2026-12-17` account TZ for Ads), exact verified connection IDs, webhook-write exclusions, and `CRED-2026-12-17-MCP-01` prerequisites.

### Summary Invariants Across All 4 Packets (`OD-04` HOLD)
- **Pancake (`OD-04-ADAPTIVE-PAN-META` & separate `OD-04-ADAPTIVE-PAN-MEDIA`):** Conversations exist independently of Leads (`disposition = 'conversation_only'` for ordinary support/non-commercial threads). **Do NOT assume `1 Lead per conversation` is a valid business denominator.** Commercial intake MUST create **0 Leads** for non-commercial support conversations and create/reuse an eligible Lead ONLY when explicit commercial intent is verified. Metadata/history and binary media downloads require two separate Owner approvals.
- **Meta Ads (`OD-04-ADAPTIVE-META`):** Direct `meta-system-user-token` Graph API (`GET` only; webhook subscriptions excluded) compared against Owner-exported Meta Ads Manager CSV over identical `act_...`, `2026-12-11..2026-12-17` inclusive range, timezone, currency, and attribution setting.
- **TikTok Ads (`OD-04-ADAPTIVE-TIK`):** Gated on `CRED-2026-12-17-MCP-01` issuer revocation/rotation (or direct TikTok OAuth read-only token); `GET` only (Lead webhook subscriptions excluded) compared against Owner-exported TikTok Ads Manager CSV over identical `advertiser_id`, `2026-12-11..2026-12-17` inclusive range, timezone, and currency.
