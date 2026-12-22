# Losa247 18-Resource Connection Health, Ads Parity & Pancake Propagation Matrix

- **Workspace:** `cong-ty-co-phan-losa247` (`Công ty cổ phần Losa247`)
- **Executable SHA / Image:** `08d4e2ded579e3e847ba566d5e523e0e4d879618` / `north-start-api:losa247-v3` (`sha256:77071f0a2f24dc3e9ca00fc287e85366ff63e745a8d27c173d8548107fab3778`)
- **Snapshot Date:** `2026-12-22` (Read-Only Diagnostic — zero unauthorized live external calls executed)
- **Connected Active Resources:** `18` (`7` Meta Ads + `8` TikTok Ads + `3` Pancake Pages)
- **Active Recurring Schedules:** `0` (all 18 resources currently manual-only; zero autonomous background polling)
- **Incident Scope Honesty Note (Sec 2):** All 18 historical jobs in `north_start_qual` executed `2026-12-22T05:59Z–06:18Z` **before** the Wave J lease-heartbeat patch and the `343bd515`/`08d4e2de` cursor-continuation fix (`pancake-token-normalize.ts` `defaultLimit = 150` cap for `windowDays >= 90` + `integration_sync_job` `continuation_cursor` / `truncation_reason` / `date_coverage_json` persistence + controller `resumeFromCheckpoint` & UI Resume cursor/custom-range forwarding). Deterministic PG16 lease-heartbeat, stale-worker fencing, and cursor-resumption regression tests are **PASS**, and `north-start-api:losa247-v3` is deployed non-destructively. **Post-patch live sync incident closure remains PENDING Owner-initiated execution.**

---

## 1. Operational Lifecycle State Taxonomy (7 Required States)

| State | Meaning | Losa247 Count |
|---|---|---:|
| `CONNECTED` | Active connection row exists; credential not yet verified active | `0` |
| `AUTHENTICATED` | Active credential bound; no sync completed yet | `0` |
| `INITIAL_SYNC_COMPLETE` | Initial sync job `COMPLETED` with 100% internal hierarchy parity (pending native CSV/UI comparator for `SOURCE_RECONCILED`) | `11` (`7` Meta + `4` TikTok) |
| `PARTIAL_DATA` | Sync hit pre-patch `LEASE_EXPIRED` or returned `PARTIAL` page cap; local data incomplete | `7` (`4` TikTok + `3` Pancake) |
| `SOURCE_RECONCILED` | Persisted counts/spend reconciled against native provider export/comparator | `0` (awaiting Owner native comparator / bounded read) |
| `RECURRING_SYNC_QUALIFIED` | Reconciled + recurring schedule tested and authorized | `0` (0 schedules enabled) |
| `REAUTHORIZATION_REQUIRED` | Token expired/revoked or 401/403 failure | `0` |

---

## 2. Meta Ads — 7 Connected Accounts (`meta-ads-mcp`, `8` discovered queryable)

All 7 Meta Ads connections are `active`, currency `VND`, timezone `Asia/Ho_Chi_Minh`, `0` duplicates/errors, `0` schedules enabled.

| # | Native Resource ID | Account Name | Auth Method | Last Sync | Coverage Window | Campaigns / AdSets / Ads | Campaign Spend (VND) | AdSet Spend (VND) | Ad Spend (VND) | Parity | Operational State | Corrective Action |
|---|---|---|---|---|---|---|---:|---:|---:|---|---|---|
| 1 | `act_1606503820588574` | `EDA92` | `meta-ads-mcp` | `COMPLETED` (28s) | `2026-09-25..2026-12-21` | `38 / 54 / 54` | `31,717,745` | `31,717,745` | `31,717,745` | **100% EXACT** (`924,858` imp, `17,136` clk, `2` leads) | `INITIAL_SYNC_COMPLETE` | Export Meta Ads Manager CSV (`Sep 25–Dec 21`) to promote to `SOURCE_RECONCILED` |
| 2 | `act_797839443363250` | `EDA90` | `meta-ads-mcp` | `COMPLETED` (26s) | `2026-09-23..2026-12-17` | `15 / 19 / 19` | `7,799,473` | `7,799,473` | `7,799,473` | **100% EXACT** (`202,659` imp, `2,810` clk, `0` leads) | `INITIAL_SYNC_COMPLETE` | Export Meta Ads Manager CSV to promote to `SOURCE_RECONCILED` |
| 3 | `act_1216032589684578` | `QC1` | `meta-ads-mcp` | `COMPLETED` (10s) | `lease_only` (0 rows) | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm true-zero spend in Ads Manager for 90d window |
| 4 | `act_1270379804457280` | `EDA93` | `meta-ads-mcp` | `COMPLETED` (10s) | `lease_only` (0 rows) | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm true-zero spend in Ads Manager for 90d window |
| 5 | `act_1495026762143307` | `EDA91` | `meta-ads-mcp` | `COMPLETED` (11s) | `lease_only` (0 rows) | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm true-zero spend in Ads Manager for 90d window |
| 6 | `act_1596053861656033` | `EDA94` | `meta-ads-mcp` | `COMPLETED` (12s) | `lease_only` (0 rows) | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm true-zero spend in Ads Manager for 90d window |
| 7 | `act_369952813960308` | `369952813960308` | `meta-ads-mcp` | `COMPLETED` (9s) | `lease_only` (0 rows) | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm native display name & true-zero spend in Ads Manager |

---

## 3. TikTok Ads — 8 Connected Advertisers (`tiktok-ads-mcp`, `8` discovered queryable)

**Critical Evidence (Sec 2 & Sec 5):** The 4 large advertisers (`Tri Dang`, `EDURA01`, `JLPT01`, `Kaiwa 2`) ran **before** the lease-heartbeat patch and terminated with `RETRY_SCHEDULED / LEASE_EXPIRED`. Internal 3-level spend parity (`campaign` vs `adgroup` vs `ad`) **proves** truncated adgroup/ad pagination — therefore they are strictly classified as **`PARTIAL_DATA`**, never `INITIAL_SYNC_COMPLETE`.

| # | Native Advertiser ID | Account Name | Timezone | Last Sync (Pre-Patch) | Coverage Window | Camps / AdGroups / Ads | Campaign Spend (VND) | AdGroup Spend (VND) | Ad Spend (VND) | Parity Status | Operational State | Corrective Action |
|---|---|---|---|---|---|---|---:|---:|---:|---|---|---|
| 8 | `7558663003218952199` | `EDURA06` | `Asia/Bangkok` | `COMPLETED` | `2026-10-19..2026-11-25` | `3 / 4 / 4` | `498,690` | `498,690` | `498,690` | **100% EXACT** (`18,055` imp, `38` clk) | `INITIAL_SYNC_COMPLETE` | Reconcile against TikTok Ads Manager CSV |
| 9 | `7534988096904282129` | `Edura_66vzy6` | `Asia/Ho_Chi_Minh` | `COMPLETED` | `0 rows` | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm true-zero spend in TikTok Ads Manager |
| 10 | `7557192699280097281` | `Edura05` | `Asia/Ho_Chi_Minh` | `COMPLETED` | `0 rows` | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm true-zero spend in TikTok Ads Manager |
| 11 | `7589997734459916304` | `Edura07` | `Asia/Ho_Chi_Minh` | `COMPLETED` | `0 rows` | `0 / 0 / 0` | `0` | `0` | `0` | `0-row` | `INITIAL_SYNC_COMPLETE` | Confirm true-zero spend in TikTok Ads Manager |
| 12 | `6766555977174024198` | `Tri Dang` | `Asia/Ho_Chi_Minh` | `RETRY_SCHEDULED` (`LEASE_EXPIRED`) | `2026-09-23..2026-12-21` | `449 / 447 / 765` | `129,916,856` | `123,205,573` | `97,129,424` | **DRIFT (`-25.2%` at Ad)** | **`PARTIAL_DATA`** | Owner-initiated resync on post-patch lease-fenced runtime -> verify 3-level parity |
| 13 | `7522817457938612231` | `EDURA01` | `Asia/Ho_Chi_Minh` | `RETRY_SCHEDULED` (`LEASE_EXPIRED`) | `2026-09-23..2026-12-21` | `234 / 235 / 601` | `106,109,361` | `106,109,361` | `99,401,823` | **DRIFT (`-6.3%` at Ad)** | **`PARTIAL_DATA`** | Owner-initiated resync on post-patch lease-fenced runtime -> verify 3-level parity |
| 14 | `7533443349383151633` | `JLPT01` | `Asia/Ho_Chi_Minh` | `RETRY_SCHEDULED` (`LEASE_EXPIRED`) | `2026-09-23..2026-12-21` | `404 / 620 / 618` | `164,362,635` | `141,743,216` | `140,390,315` | **DRIFT (`-14.6%` at Ad)** | **`PARTIAL_DATA`** | Owner-initiated resync on post-patch lease-fenced runtime -> verify 3-level parity |
| 15 | `7541323488670695440` | `Kaiwa 2` | `Asia/Bangkok` | `RETRY_SCHEDULED` (`LEASE_EXPIRED`) | `2026-09-23..2026-12-21` | `122 / 210 / 234` | `205,033,045` | `204,498,985` | `202,666,774` | **DRIFT (`-1.2%` at Ad)** | **`PARTIAL_DATA`** | Owner-initiated resync on post-patch lease-fenced runtime -> verify 3-level parity |

> **Timezone & Currency Governance Note (Sec 5):** TikTok accounts `EDURA06` and `Kaiwa 2` report in `Asia/Bangkok`, while the other 6 TikTok and 7 Meta accounts report in `Asia/Ho_Chi_Minh`. Both share `UTC+7` (`VND`), and native account timezone metadata is preserved per row; cross-account comparisons MUST reconcile using native account dates.

---

## 4. Pancake Chat — 3 Connected Pages (`pancake-page-token-api`, `29` discovered / `26` inactivated `queryable=false`)

| # | Native Page ID | Page Name | Channel | Last Sync (Pre-Patch) | Coverage Window | Convs | Msgs / Receipts | Quarantined | Native Cust IDs | Ad Referrals | Operational State | Corrective Action |
|---|---|---|---|---|---|---:|---|---:|---:|---:|---|---|
| 16 | `ttm_-000QI_XpG1_EacQm4Z69rgQ6dRt4Q2_-xkH` | `Shiraki Hinako` | TikTok Business Messaging | `PARTIAL` (150-conv cap) | `2026-12-17..2026-12-21` | `150` | `3,165 / 3,167` | `0` | `149` | `125` | **`PARTIAL_DATA`** | Continue paginated history under Owner-initiated sync / `O-PAN` |
| 17 | `ttm_-000lRbbO38CuZaO4iTVSIUmQn_5kwzqOjXf` | `Học tiếng Nhật cùng cô Yoko` | TikTok Business Messaging | `PARTIAL` (150-conv cap) | `2026-12-18..2026-12-21` | `150` | `3,630 / 3,631` | `0` | `149` | `136` | **`PARTIAL_DATA`** | Continue paginated history under Owner-initiated sync / `O-PAN` |
| 18 | `ttm_-000mRIRcGcyZhCQ7jEta5hsG6xE4KsMhAxp` | `Anh Anh Sensei` | TikTok Business Messaging | `RETRY_SCHEDULED` (`LEASE_EXPIRED`) | `2026-11-20..2026-12-21` | `150` | `3,347 / 3,347` | `0` | `150` | `125` | **`PARTIAL_DATA`** | Owner-initiated resync on post-patch runtime -> verify heartbeat completion |

### Pancake-to-Inbox-to-Customer-360 Propagation Audit (Sec 6 & Sec 9)
- **Receipts & Conversation Heads:** `10,145` durable `source_receipt` -> `450` `conversation_head_projection` (`150` per Page) & `450` `conversation_mutable_context` (`100%` projected, `0` quarantined receipts).
- **Pancake 150-Conversation Cap Root Cause (Sec 2 & Sec 5):** Verified **not** provider pagination (`60/page`) and **not** lease expiration on `Shiraki Hinako` / `Cô Yoko`. Root cause was `pancake-token-normalize.ts:408-415` (`defaultLimit = 150` for `windowDays >= 90`) combined with `PancakeTokenSyncHandler.execute` omitting `resumeFromCheckpoint`, `integration_sync_job` lacking `continuation_cursor`/`truncation_reason`/`date_coverage_json`, and `ConnectionJobsPanel.tsx` Resume button not forwarding cursor/window. Remediated in `343bd515` (Migration `105`).
- **Exact Identity Reconciliation (`450 -> 448 -> 441`, Zero Cross-Page Auto-Merges — I-06):**
  - `450` conversations = `448` with `pancake_page_customer_id` + `2` zero-message conversations (`NULL` on `conversation_head_projection`, whose Pancake metadata still projected `2` `crm_customer` records).
  - The `448` non-null references = **`439` distinct `(page_id, pancake_page_customer_id)`** + **`9` same-Page repeat conversations** (`3` Shiraki Hinako + `1` Cô Yoko + `5` Anh Anh Sensei).
  - Cross-page overlap = **`0`** (`DUPLICATE_GLOBAL_IDS_ACROSS_PAGES = 0`, `DUPLICATE_PSIDS_ACROSS_PAGES = 0`, `crm_identity_candidate = 0`).
  - Exact equation: **`439 + 2 = 441`** canonical `crm_customer` rows — zero cross-page merges, **I-06 100% intact**.
- **Advertising Referral Attribution Linkage (Sec 9):** `386 / 450` conversations (`85.8%`) carry native TikTok `ad_ids` referral provenance containing `149` distinct TikTok `ad_id` values. Direct read-only SQL join against synced `ads_reporting_observation` (`ad` grain via `split_part(native_resource_id, '/ads/', 2) = ad_id`) empirically confirms **`139 / 149` (`93.3%`)** distinct `ad_ids` already link across all 4 active Losa247 TikTok advertisers (`Tri Dang`, `EDURA01`, `JLPT01`, `Kaiwa 2`), with the remaining `10` pending post-patch TikTok ad pagination completion. Wired into `GET /v1/revenue/marketing-continuity` (strictly separating `observedReferral` vs `verifiedOutcome`, `causalAttributionClaimed: false`).
- **Commercial Non-Fabrication (I-01 / I-12):** `lead = 0`, `crm_deal = 0`, `revenue_order = 0` — zero Leads or revenue records fabricated from raw Pancake conversations.
- **Media Safety (`O-MEDIA` HOLD):** `672` `media_asset_record` rows (`441` avatars + `231` conversation attachments) are `100%` `reference_only` (`0` unauthorized binary fetches). `POST /v1/media/ingest` and `POST /v1/media/:id/refresh` now fail-closed with `403 MEDIA_LIVE_FETCH_HOLD` under `O-MEDIA` HOLD, and `InboxMediaAttachmentView.tsx` allows only same-origin `/v1/media/`, `data:`, or `blob:` URLs.
