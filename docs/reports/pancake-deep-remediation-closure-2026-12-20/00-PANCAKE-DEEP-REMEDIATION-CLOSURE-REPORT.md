# North Start — Pancake Deep Remediation & Connected Product Final Closure Diagnostic Report (`2026-12-20 ICT`)

> **Redaction Statement:** Strictly zero customer names, zero raw message text, zero phone numbers/emails, zero credentials/tokens, and zero unmasked Page/PSID identifiers. All UAT dataset metrics use aggregated counts, pseudonymized SHA/MD5 hashes, and structural verification results.

---

## 1. Exact Executable & Runtime Identity

| Field | Exact Verified Value |
|---|---|
| **Canonical Workspace** | `D:/AI-for-Enterprise/ns-unified-runtime-closure` (no competing workspace created) |
| **Single Integration Branch** | `candidate/unified-runtime-closure` |
| **Commit Lineage Preserved** | `fba7a20b` → `aa015358` (specialized Pancake remediation, preserved 100%) → `2c68727d` (same-origin media stream & Pancake avatar CDN, preserved 100%) → `27d1fea1` (deep remediation, lossless pagination, 64KB checksummed compaction, webhook lifecycle, portfolio UI, migration `097`) → `eb17c66b` (4 Independent QA fixes) → **`a9ed07c6ffd666e1bef16624f74dce54b8d895a0`** (50-item initial Inbox pagination + same-origin CSP avatar guard) |
| **Hosted CI Run (on `a9ed07c6`)** | [`50524670178`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50524670178) — **4/4 `SUCCESS`** (`product`, `React frontend build and contract`, `Focused J02 and typed Ads PostgreSQL acceptance`, `Browser operator workflow`) |
| **Schema & Migrations** | **79** migration pairs · Head **`097_pancake_scale_indexes`** (6 additive reversible B-tree & partial expression indexes) |
| **UAT Recovery Snapshot** | `C:/Users/admin/AppData/Local/NorthStart/backups/north_start_owner_uat_post_2c68727_20261220.dump` (`70,506,932` bytes · SHA-256 `2BA46DEE79726A8A85C76949487707376DC0E0BA03676120687FB34276BCA43B`) |
| **Local Owner UAT Runtime** | `http://127.0.0.1:3500/v1/app/` (OIDC picker `127.0.0.1:3501`, isolated DB `north_start_owner_uat` `:55501`, `executableSha: a9ed07c6ffd666e1bef16624f74dce54b8d895a0`, `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`) |
| **Schedule Governance (`O-SYNC`)** | All 3 newly created 15-minute Pancake recurring schedules (`interval_seconds=900`) safely **PAUSED** (`paused=true`, `pause_reason='O-SYNC HOLD: paused pending explicit Owner recurring sync authorization'`) while preserving configuration, checkpoints, and all acquired data. |
| **Protected Baselines** | Commercial Stable `b426fba` (`:3000`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), protected `main` — **100% UNTOUCHED**. |

---

## 2. Connection & Acquisition-Route Inventory (`north_start_owner_uat`)

| Provider | Route | Active Connections | Discovered Total | Complementary Routes Modeled in Portfolio UI | Data Origin |
|---|---|---:|---:|---|---|
| **Pancake Chat** | `pancake-page-api` | 3 | 29 (3 active, 26 inactivated in Pancake) | REST API (Connected), Remote MCP (Unverified), Webhook (0 active bindings, 1-slot + IP `203.171.22.6` + n8n guard), Export/Backup | Live Owner UAT |
| **Pancake Chat** | `pancake-synthetic` | 1 | 1 | Synthetic UAT seed | Synthetic |
| **Meta Ads** | `meta-ads-live` | 7 | 8 (7 selected/bound) | Direct Graph API, Remote MCP, Export/CSV reconciliation | Live Owner UAT |
| **TikTok Ads** | `tiktok-ads-live` | 8 | 8 (8 selected/bound) | Direct OAuth v1.3, Remote MCP, Export/CSV reconciliation | Live Owner UAT |
| **Total** | — | **19** | **46** | Separated cleanly by Live vs Synthetic origin filter | — |

---

## 3. Per-Page Pancake Source Reconciliation & 365-Day Boundary Forensics

| Page Hash (Channel) | Receipts | Distinct Conversations | Distinct Messages | Max Thread Length | Earliest Message (`occurredAt`) | Earliest Conv Last Activity | Latest Message (`occurredAt`) | Source Denominator |
|---|---:|---:|---:|---:|---|---|---|---|
| `07775009` (`tiktok_business_messaging`) | 17,440 | 1,054 | 17,440 | 74 | `2025-09-05T11:51:45Z` | `2025-10-16T07:19:28Z` | `2026-12-19T13:20:28Z` | `UNKNOWN` (API omits page total) |
| `559ec296` (`tiktok_business_messaging`) | 9,981 | 458 | 9,981 | 71 | `2026-03-09T13:45:19Z` | `2026-11-28T02:19:57Z` | `2026-12-19T13:37:02Z` | `UNKNOWN` |
| `bf38ee28` (`tiktok_business_messaging`) | 9,561 | 460 | 9,561 | 55 | `2026-07-27T12:58:34Z` | `2026-09-24T04:54:09Z` | `2026-12-19T08:00:06Z` | `UNKNOWN` |
| **Live Pancake Subtotal** | **36,982** | **1,972** | **36,982** | **74** | `2025-09-05T11:51:45Z` | — | `2026-12-19T13:37:02Z` | `PARTIAL / UNKNOWN` |
| `synthetic-seed` (`pg-uat-edu-01`) | 117 | 3 | 117 | — | `2026-12-10T01:00:00Z` | — | `2026-12-18T12:00:00Z` | Synthetic Fixture |

### Root-Cause Finding: Requested 365-Day Window vs Earliest Message (`2025-09-05`)
- **Finding:** This is **NOT** an incorrect acquisition boundary. It is **100% explained by conversation-level `since`/`until` filtering combined with full thread-level history expansion**:
  - Pancake `GET /conversations?since=<unix>&until=<unix>` filters conversations by `conversation.updated_at` within the 365-day window (`2025-12-19..2026-12-19`).
  - Once an active conversation is returned, `GET /conversations/{id}/messages` paginates backwards through that thread's historical messages without clamping message timestamps.
  - Database forensics on `north_start_owner_uat` confirm: on Page `07775009`, **36 conversations** contain messages earlier than `2025-12-19` — **35** had their latest message inside the 365-day window (`>= 2025-12-19`), **1** had `conversationUpdatedAt >= 2025-12-19` with older messages, and **0** conversations had both `latest_msg < 2025-12-19` and `conversationUpdatedAt < 2025-12-19`.

---

## 4. Lossless Acquisition, Receipt/Revision & 64KB Evidence Integrity

- **Lossless Pagination & Continuation (`pancake-token-http.ts`, `pancake-token-connector.service.ts`, `pancake-lossless-acquisition.spec.ts`):**
  - Partial provider pages advance offset strictly by `consumedInPage` (zero skipped conversations or messages).
  - Exact-conversation `current_count:<offset>` continuation verified end-to-end across **1,050-message** threads (`>100`, `>500`, `>1,000` messages) in 3 resumable batches (`400 + 400 + 250 = 1,050` distinct message IDs).
  - Durable `connector_sync_checkpoint` wired into `PancakeTokenConnectorService` (process restart recovery verified), dataset-specific `selectedDatasets` honored (`customers`-only skips `/conversations`), HTTP 429/503 retried with backoff, thread fetch errors surfaced in `failedConversations`, and rejected batch records quarantined durably via `recordPancakeQuarantine` with honest `PARTIAL` completeness.
- **Receipt/Revision/Cross-Route & 64KB Checksummed Evidence (`pancake-token-normalize.helpers.ts`, `pg-source-integration.store.ts`, `pancake-receipt-revision-integrity.spec.ts`):**
  - Distinct revision-qualified `receiptId`s for recalls/deletions (`deletion-labelled`) and edits without colliding with immutable original receipts; mutable conversation context drift audited via `source.conversation_context.evolved`; cross-route message deduplication (`upsertCanonicalConversationMessage`) + latest-wins context updates.
  - Replaced silent property deletion in the 52 KB guard with `compactOversizedPancakeOriginal` preserving SHA-256 checksums (`protectedEvidenceRef`), `fieldLossAccounting`, required identity/commercial/privacy fields, and attachment `id/kind/url/mimeType/assetState`.
  - DB forensics confirm **0/36,982** live Pancake envelopes exceeded 45 KB and **36,982/36,982 (100%)** retain `protectedEvidencePayload`.
  - Fixed recursive PII redaction inside `extractPancakeConversationSummary` notes (`redactPiiRecursive`, verified in PG16 `p02-preflight-and-extended-streams.integration.spec.ts`).

---

## 5. Customer 360 Identity, Media Projection & Capability Inventory

- **Root Cause of Unresolved CRM Customers (`19/98` in top-98 sample; `28/1,972` across full UAT DB):**
  - Forensics proved **100% of the 28 unmatched conversations** originated from the earliest `2026-12-19T09:10Z` pre-`aa01535` initial sync (before canonical CRM customer projection was wired), where `pageCustomerId` and `fromPsid` were absent at the top level while `protectedEvidencePayload.from.id` held the verified customer PSID on **27 of 28** threads (**1** thread was staff-only with zero customer PSID).
  - Executed local idempotent DB-to-DB backfill (`pg-pancake-customer-backfill.ts`): projected **27** verified customers, skipped **1** staff-only thread honestly, created **0** fabricated Leads (`I-01`/`I-06` enforced).
  - **Post-backfill coverage:** **`1,881`** Pancake-derived CRM customers (`1,884` total incl. 3 synthetic), resolving **`1,971 / 1,972` (99.95%)** of live Pancake conversations (`100%` of conversations with a verified customer PSID).
- **Media Projection & `O-MEDIA` Governance (`2,534` media references):**
  - Breakdown in UAT DB: `1,791` `reference_only` avatars + `60` `temporary_cache` avatars + `670` `reference_only` attachments + `13` `temporary_cache` attachments = **`2,534`**.
  - Hardened `MediaAssetController` (`media-asset.controller.ts:121-125`) so live external binary lazy-fetch is **fail-closed by default** (`NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH === 'true'` required), enforcing `O-MEDIA HOLD` while serving already-cached local assets over same-origin `/v1/media/:assetId/stream`.
  - Verified multi-type authorized transport (`media-multitype-transport.spec.ts`): JPEG avatar (`200`, `private, max-age=3600`), WebP image (`200`, `private, no-store`), MP3 audio & MP4 video (`206 Partial Content` + `416` unsatisfiable range), PDF document (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`).
- **Remaining Pancake Capability Inventory (`docs/reports/adaptive-acquisition-2026-12-18/full-stream-and-field-inventory.json`):**
  - Updated `pancake.call_logs` (`GET /api/public_api/v1/pages/{page_id}/sip_call_logs`, metadata-only, zero audio download, `O-EXTRA` gated) to `IMPLEMENTED` / `VERIFIED_OFFLINE_PG16` → **30/30** streams implemented & contract-verified (`28/30` PG16 verified, `0/30` formal L5 live verified under `OD-04 HOLD`).
  - Implemented `pancake.customer_feedbacks` (`pancake-feedback-stream.ts` + unit spec) enforcing <= 31-day native window, null-preserving ratings, recursive PII masking, and zero message/Lead inflation; surfaced `allowUseDataForTrainingAi === false` privacy badge in `InboxCustomer360Pane.tsx`.

---

## 6. Multi-Route Operation, Product Experience & Meta/TikTok Ads Closure

- **Webhook Lifecycle & Real Dispatcher Proof (`connected-platform-multiroute.integration.spec.ts`):**
  - Completed `register`, `rotate`, `pause`, `resume`, and `revoke` across `PancakeWebhookAdminController`, `PgPancakeWebhookAdmissionStore`, and `ResourceDetailTabs.tsx`.
  - Enforced fail-closed `409 WEBHOOK_REVOKED_REQUIRES_REGISTER` + SQL `AND status <> 'revoked'` guard preventing any `revoked → paused → active` secret reactivation bypass.
  - Verified actual `CompositeConnectorSyncDispatcher` + `PancakeTokenSyncHandler` + `PancakeTokenConnectorService` + PG16 `PgConnectorCheckpointStore` advancement end-to-end in PG16.
- **Integration Center Provider & Resource Portfolio (`ProviderResourcePortfolio.tsx`):**
  - Added provider-level portfolio cards matching the Owner target architecture: discovered/connected/unavailable/webhook metrics, complementary acquisition route rows (`REST API`, `Remote MCP`, `Webhook`, `Export / Backup`) with per-route configuration controls, and selected resource list with clear qualification stages (`Đã kết nối`, `Đồng bộ một phần`, `Cần đối soát`).
- **Meta & TikTok Ads Native Result Semantics (`pg-ads-reporting-entities.helper.ts`):**
  - Added `metaActionPrecedenceSql` single-precedence canonical extraction (`omni_purchase > purchase > fb_pixel_purchase`, `lead > lead_grouped > fb_pixel_lead`, `messaging_conversation_started_7d > messaging_first_reply`) aligned across BOTH `summarizeAdsReportingObservations` and `listAdsReportingEntitiesPage` (zero 2x–3x action double-counting).
- **Composed Browser Acceptance on Exact SHA `a9ed07c6` (`http://127.0.0.1:3500/v1/app/`):**
  - Zero `pageErrors`, **zero `consoleErrors` (0 CSP errors)**, zero `HTTP 5xx`, `26/26` cached avatars streamed `HTTP 200` via same-origin `/v1/media/:id/stream` (with `O-MEDIA` fail-closed `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`), uncached external avatar URLs fall back cleanly to monogram initials via `InboxCustomerAvatar.tsx`.
  - `0px` horizontal overflow across `1440×900` (Integration Center Portfolio, Pancake Webhook tab, Omnichannel Inbox with 50-item initial page + `Tải thêm hội thoại`, Customer 360), `1280×720` (Ads Explorer 3-level above-the-fold table at `top=556px`), and `390×844` mobile responsive Inbox & Integration Center.

---

## 7. Performance & Scale Verification (`37k`, `100k`, `1,000,000` Messages — PG16)

> **Complexity Disclosure (§9):** Constant SQL query count per page (`4` SQL round-trips/page) does **NOT** mean `O(1)` computational complexity. B-tree index lookups scale `O(log N + K)`, while full-workspace conversation grouping without a materialized conversation-head summary table scales linearly with active workspace receipt cardinality.

Applied Migration **`097_pancake_scale_indexes`** (6 partial/expression B-tree indexes) and omitted unnecessary RBAC `commercial_envelope`/`lead` joins for privileged `admin`/`manager` inbox grouping while preserving strict lead-scoped RBAC for `sales`/`viewer`.

| Scale Tier | SQL Queries / Inbox Page | Inbox Page 50 Cold (ms) | Inbox Page 50 Warm p50 / p95 (ms) | Cursor Page 2 p50 / p95 (ms) | Exact Conv Context p50 / p95 (ms) | Customer Search 25 p50 / p95 (ms) | 5 Concurrent Mixed Ops (ms) | Node RSS / Heap (MB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Live UAT (`37,099` msgs)** | 4 | 430.94 | 371.24 / 394.85 | 341.34 / 435.46 | 14.55 / 15.08 | 1.37 / 1.78 | 316.19 | 114.7 / 48.5 |
| **Synthetic (`100,000` msgs)** | 4 | 179.18 | 175.68 / 287.51 | 182.27 / 203.85 | 12.75 / 14.11 | 1.03 / 1.54 | 275.27 | 85.4 / 21.6 |
| **Synthetic (`1,000,000` msgs)** | 4 | 4,204.70 | 1,282.57 / 1,860.26 | 1,621.80 / 5,366.26 | 36.10 / 1,588.77 | 2.28 / 34.57 | 2,120.59 | 83.4 / 23.9 |

**Verified `EXPLAIN (ANALYZE, BUFFERS)` Plans (at `1,000,000` rows, `25,000` customers, `25,000` media refs):**
- **Batch C360 Lookup:** `Bitmap Index Scan` on `idx_crm_customer_ws_pancake_native_key` + `idx_crm_customer_ws_pancake_page_psid_pair` (`0.085 ms`, `7` shared buffers hit).
- **Batch Media Lookup:** `Index Scan` on `idx_media_asset_ws_provider_ref` (`1.422 ms`, `4` buffers).
- **Exact Conversation Receipts:** `Index Only Scan` on `idx_source_receipt_ws_conv_created` (`0.228 ms`, `11` shared buffers hit).
- **Future Scaling Recommendation (>500k msgs/workspace):** Introduce an append-maintained conversation-head projection table (`conversation_latest_activity`) if single-workspace volume exceeds 500k receipts and sub-200ms p95 inbox listing is required at 1M+.

---

## 8. Independent QA & Remaining Owner-Dependent Decisions

- **Independent Read-Only QA (`a82c6330`) & Final CI Closure:** Initial audit of `27d1fea1` identified 2 blocking/security defects + 2 moderate defects; all 4 were fixed in `eb17c66b` and independently re-audited **PASS**. Final 2-file frontend patch (`a9ed07c6`: restore 50-item initial Inbox pagination for bounded E2E + same-origin CSP avatar guard) passed Hosted CI run [`50524670178`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50524670178) **4/4 `SUCCESS`** and composed Playwright browser acceptance with **0** console/page/5xx errors.
- **Owner Gates Preserved Strictly `HOLD` (`decision_ref: null`):** All 17 gates in `docs/program/OWNER_DECISION_QUEUE.json` remain strictly `HOLD` (`O-CRED`, `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-EXTRA`, `O-SYNC`, `O-REPAIR`, `O-AI`, `O-ACTIONS`, `O-FIN`, `O-FUL`, `O-CLEANUP`, `O-MAIN`, `O-PROMOTE`, `O-PILOT`, `O-PROD`). Zero external writes, zero hosted LLM calls, zero operational promotions, and zero recurring sync schedules active.
