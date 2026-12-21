# NORTH START — OWNER-EXECUTABLE BOUNDED LIVE QUALIFICATION PACKETS (RECONCILED WITH 17 OWNER GATES)

> **Status:** `PREPARED / HOLD` — Reconciled 1:1 against all **17 authoritative Owner Gates** in `docs/program/OWNER_DECISION_QUEUE.json`.
> **4-Tier Qualification Taxonomy (Never Conflated):**
> 1. **`DRY_RUN_READY`** — Executable runner passes local gate/budget/rollback checks with `0` live external requests.
> 2. **`FIXTURE_VERIFIED`** — Runner achieves exact parity against deterministic offline fixtures/comparators (`0` live external requests).
> 3. **`BOUNDED_SUBSET_QUALIFIED`** — Live execution against 1 Owner-authorized resource within strict date/request/byte budgets reconciled against native export comparator.
> 4. **`FULL_SOURCE_COVERAGE`** — Multi-resource / full-window parity across all in-scope enterprise assets (requires separate post-subset approval).
> **Hard Safety Posture:** Zero live recurring schedules (`O-SYNC HOLD`), zero live media binary downloads (`O-MEDIA HOLD`, `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`), zero hosted LLM spend (`O-AI HOLD`, `$0`), zero external writes (`O-ACTIONS HOLD`), zero protected baseline mutation (`:3000`, `:55460`, `:3100`, `main`, `:3500` untouched).

---

## 0. Prerequisite — Credential Custody & Incident Review (`O-CRED` · `CRED-2026-12-17-MCP-01`)

| Field | Specification |
|---|---|
| **Authoritative Gate** | **`O-CRED`** (`HOLD` · `decision_ref: null`) — **MUST close before any MCP-adjacent or affected live route executes** |
| **Custody Verification** | All provider tokens stored exclusively in per-workspace HKDF+AES-256-GCM encrypted custody (`enc:v1:*`). Zero plaintext `.env` secrets or grant tokens (`RAW_SECRET_IN_GRANT_FORBIDDEN`). |
| **Issuer Revocation & Rotation** | Owner confirms issuer-side revocation/rotation of every credential tied to `CRED-2026-12-17-MCP-01`, audits access logs, and issues fresh scoped direct API credentials separate from MCP tokens. |
| **Grant Issuance Command** | Run any runner with `--emit-grant-template` to print the exact JSON grant schema bound to this document's SHA-256; sign with `NORTH_START_GRANT_VERIFY_KEY` (HMAC-SHA256). |
| **Hard Stop Conditions (All Packets)** | Immediate fail-closed abort on `HTTP 401`, `HTTP 403`, `HTTP 429`, provider API error (`body.error` / `body.code !== 0`), secret pattern detection, MIME spoof, or budget ceiling hit. |

---

## 1. Pancake Chat Metadata, History & Mutable Context — Single-Page Packet (`O-PAN` · Packet 1)

| Field | Specification |
|---|---|
| **Authoritative Gate & Runner** | **`O-PAN`** (`HOLD`) · `node product/scripts/qualification/run-pancake-bounded-qualification.mjs` (`--emit-grant-template`) |
| **Exact Bounded Resource** | **1 Owner-confirmed Pancake Page** (`<EXACT_PANCAKE_PAGE_ID>`; remaining 28 discovered Pages explicitly excluded) |
| **Authorized Route & Scope** | Pancake REST API v1/v2 **read-only `GET`** (`conversations`, `messages`, `customers`, `tags`, `staff`, mutable context: `seen`, `assignee`, `tags`, revisions). Notes stay under `O-EXTRA`. Zero webhook mutation (`O-SYNC HOLD`), zero outbound sends (`O-ACTIONS HOLD`), zero binary media downloads (`O-MEDIA HOLD`). |
| **Date Window & Expiry** | Bounded 14-day ICT window · Grant expires **<= 72 hours** after Owner signature |
| **Credential Custody Ref** | `custody:pancake:direct-page-token:<EXACT_PANCAKE_PAGE_ID>` (`enc:v1:*`) |
| **Hard Budgets** | `<= 40 GET`, `<= 25 conversations`, `<= 300 messages`, `<= 10 MB`, `<= 4 req/s`, `concurrency = 1` |
| **Native Comparator Schema** | JSON export `{ conversationIds[], messageIds[], customerIds[], tags[], windowStartIso, windowEndIso }` from native Pancake UI/export for exact Page & 14-day window; zero silent drops (`quarantinedCount` visible). |
| **Rollback & Containment** | Pre-run `pg_dump` on staging DB (`ns_bounded_qual_staging:55514`); disable sync job, verify `recurringSchedulesPaused=true`, preserve immutable audit rows (`I-05`), restore staging snapshot. |

---

## 2. Pancake Binary Media Retrieval & Lifecycle — Separate Packet (`O-MEDIA` · Packet 2)

| Field | Specification |
|---|---|
| **Authoritative Gate & Runner** | **`O-MEDIA`** (`HOLD`) — Strictly sequential after Packet 1 receipt (`--packet1-receipt`) · `run-media-bounded-qualification.mjs` |
| **Runtime Guard** | `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH` remains `false` globally; enabled only inside time-boxed `O-MEDIA` staging runner. |
| **Exact Bounded Scope** | **<= 10 media references** handed off from Packet 1 (`PK-QUAL-PAGE-01`) spanning `image`, `audio`, `video`, `application/pdf`, plus 1 expired/revoked reference and 1 negative RBAC denial check. |
| **Hard Budgets & Security** | `<= 15 GET`, `<= 5 MB/asset`, `<= 25 MB total`, `<= 2 req/s`, `concurrency = 1`, pinned-IP SSRF redirect guard (`pinned-ip-media-fetcher.ts`), magic-byte MIME verification (`detectMimeTypeFromBytes`). |
| **TTL & Rollback** | **24-hour TTL** hard expiry; rollback purges temporary binary cache, verifies `lazyFetchRemainsDisabled=true`, preserves immutable audit metadata. |

---

## 3. Meta Ads Hierarchy, Creative Metadata & Reporting — Single-Account Packet (`O-META` · Packet 3)

| Field | Specification |
|---|---|
| **Authoritative Gate & Runner** | **`O-META`** (`HOLD`) · `run-meta-bounded-qualification.mjs` (`--emit-grant-template`) |
| **Exact Bounded Resource** | **1 Owner-confirmed Meta Ad Account** (`act_<EXACT_META_ACCOUNT_DIGITS>`; 7 other accounts excluded) |
| **Authorized Route & Scope** | Meta Marketing Graph API **read-only `GET`** (`campaigns`, `adsets`, `ads`, daily `insights`, `adcreatives` metadata references matching `PgAdsCreativeIntelligenceReader`). Distinct `actionsByType` preserved (never summed blindly). Lead Ads PII forms (`O-EXTRA`) and mutations (`O-ACTIONS`) forbidden. |
| **Date Window & Expiry** | Bounded 7-day native Ad Account TZ window, native `currency` preserved · Grant expires **<= 72 hours** |
| **Credential Custody Ref** | `custody:meta:system-user-ads-read:act_<EXACT_META_ACCOUNT_DIGITS>` (`enc:v1:*`) |
| **Hard Budgets** | `<= 30 GET`, `<= 15 MB`, `<= 100 campaigns`, `<= 250 daily rows`, `<= 3 req/s`, `concurrency = 1` |
| **Native Comparator Schema** | Meta Ads Manager daily CSV (`date,entityId,currency,spend,impressions,clicks,conversions` filtered to exact `primaryActionType`) reconciled with exact BigInt `1e-9` parity (`native-export-reconciler.js`). |
| **Rollback & Containment** | Pre-run staging snapshot; mark qualification batch superseded, disable connection, keep append-only `commercial_envelope` audit rows intact. |

---

## 4. TikTok Ads Direct API & Separately Governed MCP — Single-Advertiser Packet (`O-TIK` · Packet 4)

| Field | Specification |
|---|---|
| **Authoritative Gate & Runner** | **`O-TIK`** (`HOLD`) · `run-tiktok-bounded-qualification.mjs` (`--route=direct-oauth` or `--route=mcp`, zero silent route fallback) |
| **Exact Bounded Resource** | **1 Owner-confirmed TikTok Advertiser** (`<EXACT_TIKTOK_ADVERTISER_DIGITS>`; 7 other advertisers excluded) |
| **Route Separation** | **Sub-Packet 4A (`tiktok-direct-oauth-v1.3`):** Direct TikTok Business API v1.3 read-only `GET` (`campaign`, `adgroup`, `ad`, daily `report/integrated/get`). **Sub-Packet 4B (`tiktok-mcp`):** Separately governed; **REQUIRES `O-CRED` CLOSED** + explicit `mcpAllowedTools: ['advertiser_info_get','campaign_get','report_integrated_get']`. Instant Forms & `POST` async jobs forbidden. |
| **Date Window & Expiry** | Bounded 7-day Advertiser native TZ & currency · Grant expires **<= 72 hours** |
| **Credential Custody Ref** | Direct: `custody:tiktok:direct-oauth-read:<ID>` · MCP: `custody:tiktok:mcp-read-only:<ID>` (`enc:v1:*`) |
| **Hard Budgets** | `<= 25 GET`, `<= 15 MB`, `<= 100 campaigns`, `<= 200 daily rows`, `<= 3 req/s`, `concurrency = 1` |
| **Native Comparator Schema** | TikTok Ads Manager daily CSV reconciled via exact BigInt `1e-9` parity; native `conversion` strictly separate from canonical CRM `Lead` (`I-10`/`I-11`). |
| **Rollback & Containment** | Pre-run staging snapshot; stop on `body.code !== 0` or HTTP 401/403/429; disable connection and preserve append-only sync receipts. |

---

## 5. Authoritative 17-Gate Reconciliation Matrix (`OWNER_DECISION_QUEUE.json`)

| Gate ID | Scope | State | Current Tier / Prerequisite |
|---|---|---|---|
| `O-CRED` | `CRED-2026-12-17-MCP-01` incident & credential custody | `HOLD` | Mandatory prerequisite before Pancake/TikTok MCP live routes |
| `O-PAN` | Packet 1 — 1 Pancake Page metadata/history/mutable context | `HOLD` | `FIXTURE_VERIFIED` offline (`0` live requests) |
| `O-MEDIA` | Packet 2 — Separate Pancake binary media (`<=10` assets) | `HOLD` | `DRY_RUN_READY` offline (sequential after `O-PAN`) |
| `O-META` | Packet 3 — 1 Meta Ad Account direct Graph API | `HOLD` | `FIXTURE_VERIFIED` offline (`0` live requests) |
| `O-TIK` | Packet 4A/4B — 1 TikTok Advertiser (Direct vs MCP) | `HOLD` | `FIXTURE_VERIFIED` offline (`0` live requests) |
| `O-EXTRA` | Additional narrowly scoped streams (POS/forms/notes/calls) | `HOLD` | Must be split into individual stream packets before approval |
| `O-SYNC` | Recurring operational schedules & webhook activation | `HOLD` | 3 Pancake 15m schedules remain safely paused |
| `O-REPAIR` | OD-03 historical data repair | `HOLD` | Requires post-subset discrepancy dossier |
| `O-AI` | OD-06 hosted LLM qualification (`EVAL-09` Track B) | `HOLD` | Track A offline baseline + blinded protocol ready (`$0` spend) |
| `O-ACTIONS` | Outbound sends & external platform writes | `HOLD` | Hard-disabled (`canExecuteExternalAction: false`) |
| `O-FIN` / `O-FUL` | OD-07-W2 Finance & OD-08 Fulfillment scope | `HOLD` | Future phased waves |
| `O-CLEANUP` | Sensitive/local archival housekeeping | `HOLD` | Non-blocking; preserves sensitive holds |
| `O-MAIN` / `O-PROMOTE` | Protected `main` merge & `:3000` operational promotion | `HOLD` | Blocked until L5 live + L6 6-persona human UAT pass |
| `O-PILOT` / `O-PROD` | OD-10 controlled pilot & OD-09 public production | `HOLD` | Production remains strictly **NO-GO** |
