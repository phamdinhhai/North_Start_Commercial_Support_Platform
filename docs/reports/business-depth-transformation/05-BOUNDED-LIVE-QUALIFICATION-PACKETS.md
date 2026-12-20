# NORTH START — BOUNDED LIVE QUALIFICATION PACKETS (RECONCILED WITH 17 OWNER GATES)

> **Status:** `PREPARED / HOLD` — Reconciled 1:1 against all **17 authoritative Owner Gates** in `docs/program/OWNER_DECISION_QUEUE.json`.
> **Hard Safety Posture:** Zero live recurring schedules activated (`O-SYNC HOLD`), zero binary media acquisition (`O-MEDIA HOLD`, `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`), zero hosted LLM spend (`O-AI HOLD`, `\$0`), zero external writes (`O-ACTIONS HOLD`), zero protected baseline mutation (`:3000`, `:55460`, `:3100`, `main` untouched).
> **Security:** Zero plaintext tokens, API keys, cookies, or customer PII. Every credential is referenced solely by encrypted custody / environment reference IDs.

---

## 0. Prerequisite — Credential Custody & Incident Review (`O-CRED` · `CRED-2026-12-17-MCP-01`)

| Field | Specification |
|---|---|
| **Authoritative Gate** | **`O-CRED`** (`HOLD` · `decision_ref: null`) — **MUST close before any MCP-adjacent or affected live route executes** |
| **Custody Verification** | All provider tokens stored exclusively in per-workspace HKDF+AES-256-GCM encrypted custody (`source_connection` / `integration_parent_account` / `provider_oauth_grant`, `enc:v1:*`). Zero `.env` plaintext fallback. |
| **Issuer Revocation & Rotation** | Owner confirms issuer-side revocation/rotation of any credential associated with `CRED-2026-12-17-MCP-01`, confirms access-log audit, and issues fresh scoped direct API credentials separate from MCP tokens. |
| **Rollback & Containment** | Immediate local credential revoke via `POST /v1/integrations/:connectionId/revoke` + kill-switch halt; historic audit rows preserved (`I-05`). |

---

## 1. Pancake Chat Metadata & History — Single-Page Pilot Packet (`O-PAN` · OD-04 Packet 1)

| Field | Specification |
|---|---|
| **Authoritative Gate** | **`O-PAN`** (`HOLD` · `decision_ref: null`) — Recurring sync remains gated separately under **`O-SYNC`** (`HOLD`) |
| **Target Environment** | Isolated disposable staging DB on `ns-unified-qa-pg:55501` (pre-run sanitized snapshot of `north_start_owner_uat` preserved; NEVER Commercial Stable `:3000`/`:55460`) |
| **Exact Bounded Resource** | **1 Owner-confirmed Pancake Page** (`PK-QUAL-PAGE-01`, exact native `page_id` filled upon Owner approval; 28 other discovered Pages explicitly excluded) |
| **Authorized Route & Operations** | Pancake REST API v1/v2 **read-only `GET`** (`conversations`, `messages`, `customers`, `tags`, `staff`); Remote MCP read-only ONLY if separately authorized after `O-CRED`; zero Webhook mutation (`O-SYNC HOLD`); zero outbound writes (`O-ACTIONS HOLD`) |
| **Date Window & Expiry** | Bounded 14-day window (e.g., `2026-12-04T00:00:00+07:00` → `2026-12-17T23:59:59+07:00` ICT) · Packet authorization expires **72 hours** after Owner sign-off |
| **Credential Binding Reference** | `custody:pancake:direct-page-token:PK-QUAL-PAGE-01` (independent direct Page token; encrypted `enc:v1:*`) |
| **Request & Byte Budgets** | **<= 40 `GET` requests** (incl. `<= 3` calibration probes), **<= 25 conversations**, **<= 300 messages**, **<= 10 MB** total payload, rate `<= 4 req/s`, **concurrency = 1**, zero binary downloads |
| **Expected Source Comparator** | Native Pancake Page inbox export / UI count for `PK-QUAL-PAGE-01` across the exact 14-day window: distinct `conversation_id`, distinct `message_id`, earliest/latest `occurred_at`, zero silent drops (`source_receipt.quarantine_reason` visible) |
| **Retention, Backup & Rollback** | Pre-run `pg_dump` encrypted backup; staging retention 14 days; rollback disables sync job, preserves immutable audit rows, and restores pre-run snapshot without touching `north_start_owner_uat` |

---

## 2. Pancake Binary Media — Separate Bounded Packet (`O-MEDIA` · OD-04 Packet 2)

| Field | Specification |
|---|---|
| **Authoritative Gate** | **`O-MEDIA`** (`HOLD` · `decision_ref: null`) — Depends sequentially on `O-PAN` reference acquisition |
| **Runtime Guard** | `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH` remains `false` everywhere except the time-boxed qualification runner approved under `O-MEDIA` |
| **Exact Bounded Scope** | **<= 10 qualifying media references** selected from `PK-QUAL-PAGE-01` (covering image, audio, video, PDF document, plus 1 expired/revoked reference) |
| **Request, Byte & Security Caps** | **<= 15 `GET` requests**, **<= 5 MB per asset**, **<= 25 MB total**, **concurrency = 1**, allowlisted pinned-IP SSRF redirect guard (`pinned-ip-media-fetcher.ts`), magic-byte MIME verification |
| **TTL, Retention & Rollback** | **24-hour TTL** hard expiry; automated cleanup verification after revoke/TTL; zero indefinite binary retention; rollback immediately purges cached bytes and reverts flag to `false` |

---

## 3. Meta Ads Direct Graph API — Single-Account Pilot Packet (`O-META` · OD-04 Packet 3)

| Field | Specification |
|---|---|
| **Authoritative Gate** | **`O-META`** (`HOLD` · `decision_ref: null`) — Lead Ads PII forms & mutations excluded (`O-EXTRA` / `O-ACTIONS HOLD`) |
| **Exact Bounded Resource** | **1 Owner-confirmed Meta Ad Account** (`META-QUAL-ACT-01`, exact `act_<id>` bound upon Owner approval; remaining 7 discovered accounts excluded) |
| **Authorized Route & Operations** | Meta Marketing Graph API **read-only `GET`** (`campaigns`, `adsets`, `ads`, `insights` daily grain, `adcreatives` metadata references only); no `POST`, no Lead Ads forms, no binary downloads |
| **Date Window & Expiry** | Bounded 7-day window (`2026-12-11` → `2026-12-17` in Ad Account native timezone, native `account_currency` preserved) · Expires **72 hours** after sign-off |
| **Credential Binding Reference** | `custody:meta:system-user-ads-read:META-QUAL-ACT-01` (independent read-only System User token, `enc:v1:*`) |
| **Request & Byte Budgets** | **<= 30 `GET` requests**, **<= 15 MB** total response, **<= 100 campaigns**, **<= 250 daily rows**, **concurrency = 1** |
| **Expected Source Comparator** | Owner-supplied Meta Ads Manager CSV export for identical `act_<id>`, date window, currency, timezone & daily grain: exact parity on `spend`, `impressions`, `clicks`, and distinct native `actions` (`<= 0.01%` rounding tolerance) |
| **Retention, Backup & Rollback** | Pre-run DB snapshot; raw observations immutable in `commercial_envelope`; rollback marks qualification batch superseded and disables connection without mutating audit history |

---

## 4. TikTok Ads — Single-Advertiser Pilot Packet (`O-TIK` · OD-04 Packet 4)

| Field | Specification |
|---|---|
| **Authoritative Gate** | **`O-TIK`** (`HOLD` · `decision_ref: null`) — Instant Forms & ad mutations excluded (`O-EXTRA` / `O-ACTIONS HOLD`) |
| **Exact Bounded Resource** | **1 Owner-confirmed TikTok Advertiser** (`TIKTOK-QUAL-ADV-01`, exact `advertiser_id` bound upon Owner approval; remaining 7 advertisers excluded) |
| **Authorized Route & Operations** | TikTok Marketing Business API v1.3 **read-only `GET`** (`campaign`, `adgroup`, `ad`, daily `report/integrated/get`); MCP route strictly separated and prohibited unless `O-CRED` closed & explicitly approved |
| **Date Window & Expiry** | Bounded 7-day window (`2026-12-11` → `2026-12-17` in Advertiser native timezone & currency) · Expires **72 hours** after sign-off |
| **Credential Binding Reference** | `custody:tiktok:direct-oauth-read:TIKTOK-QUAL-ADV-01` (independent direct OAuth read token, `enc:v1:*`) |
| **Request & Byte Budgets** | **<= 25 `GET` requests**, **<= 15 MB** total response, **<= 100 campaigns**, **<= 200 daily rows**, **concurrency = 1** |
| **Expected Source Comparator** | Owner-supplied TikTok Ads Manager CSV export for identical `advertiser_id`, date window, timezone & currency: exact parity on `spend`, `impressions`, `clicks`, native `conversion` (explicitly kept separate from canonical CRM `Lead`) |
| **Retention, Backup & Rollback** | Pre-run DB snapshot; rollback disables connection schedule & preserves append-only sync receipts |

---

## 5. Authoritative 17-Gate Reconciliation Matrix (`OWNER_DECISION_QUEUE.json`)

| Gate ID | Scope | Current State | Packet / Prerequisite |
|---|---|---|---|
| `O-CRED` | `CRED-2026-12-17-MCP-01` incident & credential custody | `HOLD` | Section 0 above (prerequisite before affected live routes) |
| `O-PAN` | OD-04 Packet 1 — 1 Pancake Page metadata/history | `HOLD` | Section 1 above |
| `O-MEDIA` | OD-04 Packet 2 — Separate Pancake binary media | `HOLD` | Section 2 above (after `O-PAN`) |
| `O-META` | OD-04 Packet 3 — 1 Meta Ad Account direct Graph API | `HOLD` | Section 3 above |
| `O-TIK` | OD-04 Packet 4 — 1 TikTok Advertiser direct API | `HOLD` | Section 4 above |
| `O-EXTRA` | Additional narrowly scoped streams (POS/forms/notes/calls) | `HOLD` | Must be split into individual stream packets before approval |
| `O-SYNC` | Recurring operational schedules & webhook activation | `HOLD` | 3 Pancake 15m schedules remain paused |
| `O-REPAIR` | OD-03 historical data repair | `HOLD` | Requires post-qualification discrepancy dossier |
| `O-AI` | OD-06 hosted LLM qualification (`EVAL-07` hosted run) | `HOLD` | Offline `EVAL-05`/`EVAL-06`/`EVAL-07` complete (`\$0` spend) |
| `O-ACTIONS` | Outbound sends & external platform writes | `HOLD` | Hard-disabled in runtime (`canExecuteExternalAction: false`) |
| `O-FIN` / `O-FUL` | OD-07-W2 Finance & OD-08 Fulfillment scope | `HOLD` | Future phased waves |
| `O-CLEANUP` | Sensitive/local archival housekeeping | `HOLD` | Non-blocking; preserves sensitive holds |
| `O-MAIN` / `O-PROMOTE` | Protected `main` merge & `:3000` operational promotion | `HOLD` | Blocked until L5 live + L6 5-user UAT pass |
| `O-PILOT` / `O-PROD` | OD-10 internal pilot & OD-09 public production | `HOLD` | Production remains strictly **NO-GO** |
