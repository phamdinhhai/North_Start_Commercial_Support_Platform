# North Start — Connected Platform Deep Review & Data Acquisition Evidence Pack (CP-M0 → CP-M5)

**Date:** 2026-12-18 ICT
**Scope:** Pancake Chat/POS · Meta Ads/Lead Forms · TikTok Ads/Instant Forms · Shared Media Asset Service · AI Core Brain Connected Tools
**Machine-Readable Source of Truth:** [connected-platform-registry.json](connected-platform-registry.json)
**Historical Lead Repair Proposal (Gated OD-03):** [HISTORICAL-LEAD-AMPLIFICATION-IMPACT-AND-REPAIR-PROPOSAL.md](HISTORICAL-LEAD-AMPLIFICATION-IMPACT-AND-REPAIR-PROPOSAL.md)

---

## 1. Exact Baseline & Runtime Reconciliation

| Role | Exact Identity | Status |
|---|---|---|
| **Commercial Stable Operational Runtime (`:3000`)** | `b426fba4e8f5989462d49d9f51e4985c0748d284` (`D:\ns-runtime\releases\b426fba4e8f5`, PID `13280`, schema `070`) | **UNTOUCHED (`200 OK`, worker OFF, provider DISABLED, model DISABLED)** |
| **AI Lab Runtime (`:3100`)** | `e223801644aa18b6ad715429e9af06117d688d09` (`synthetic`, `modelProvider: disabled`, `externalWrites: false`, `worker: false`) | **UNTOUCHED (`200 OK`)** |
| **Starting Integrated Dev HEAD** | `7071e0d` (`b8bdbfe` executable CI `50103858072` 4/4 SUCCESS; governance CI `50107578189` 4/4 SUCCESS) | **Preserved & extended cleanly** |

---

## 2. Verified Data-Loss & Root-Cause Map (`PAN-01..05`, `META-01..02`, `ADS-01..02`, `TIK-01..02`)

| Finding | Verified Evidence (Code + Read-Only `north_start_op`) | Root Cause | Remediation Delivered (Dev Branch) |
|---|---|---|---|
| **PAN-01** | `580 / 626` (`92.7%`) envelopes contain raw HTML/entities | `extractUtterance()` only stripped ASCII control chars; UI rendered raw strings | `pancake-content-sanitizer.ts` decodes HTML entities, strips unsafe tags/scripts, extracts attachments; applied on both ingest and readback |
| **PAN-02** | `462` message-seeded Leads across `60` conversations (`402` surplus; up to `20` Leads/conversation) | `pg-source-integration.store.ts:152-166` inserted a new Lead per `message_id` | Advisory-locked conversation Lead reuse (`source-conversation`) in `PgSourceIntegrationStore.intake()`; reversible `OD-03` repair proposal prepared |
| **PAN-03** | `0 / 620` missing `occurredAt` in DB, yet projection returned ingestion time | `pg-source-integration.store.ts:272-273` sorted/projected `r.created_at` | Orders & projects `COALESCE((r.observation->>'occurredAt')::timestamptz, r.created_at)` as `observedAt` and preserves `ingestedAt` separately |
| **PAN-04** | Technical `ttm_-000...` IDs prominent; 20 duplicate Lead chips | `conversationPage()` omitted `displayName`/`channel`/`tags`/`attachments` | Projects canonical `displayName`, `channel`, `tags`, `attachments`, `referral`, deduplicated `associatedLeads`; `NativeConversationPanel.tsx` displays customer-first title |
| **PAN-05** | Missing media descriptors, avatar states, and multi-page backfill proof | `normalizeConversationMessages()` dropped `attachments`, `avatar`, `referral` | Attachment/avatar/referral extraction + `MediaAssetService` + 100-message multi-page fixture contract test (`§21.A`) |
| **META-01** | `syncInsights()` defaulted `limit=20`, max `100`, `data.slice(0, limit)`, no `paging.next` | Single-page bounded slice with no cursor loop or truncation disclosure | Bounded multi-page `paging.next` loop (`maxPages`, repeated-cursor guard, explicit `truncated` & `pagesProcessed`) |
| **META-02** | `38 / 38` (`100%`) Meta observations missing `campaignName` | `fetchCampaignDiscovery()` ran ONLY when `insightRows.length === 0` | Independent `/campaigns` metadata fetch ALWAYS enriches Insights with `campaignName`, `campaignStatus`, `objective` (never fabricated) |
| **TIK-01** | `1,999 / 1,999` TikTok rows only had `spend`, `clicks`, `impressions` | `TIKTOK_CAMPAIGN_REPORT_QUERY` only requested 3 metrics | Expanded `TIKTOK_REPORT_METRICS` + `tiktok-report-observation.ts` + `ads-reporting-row-parser.ts` with video 2s/6s/completion, engagement, conversions, value, reach |
| **TIK-02** | `1,999 / 1,999` (`100%`) TikTok observations missing `campaignName` | Campaign hierarchy metadata not joined into reporting rows | Metadata enrichment + `campaignName` preserved in `dimensions.campaignName` + Smart+/Spark native structure preserved |
| **ADS-01** | KPI derived from single bucket while table rendered mixed-provider rows | `DurableAdsReporting.tsx` did not scope table/CSV to active bucket | Strict scope parity across KPI, trend chart, campaign table, CSV export, and AI tools via `ads-metric-registry.ts` |
| **ADS-02** | Multiple daily rows per campaign + missing names | Raw observation table rendered directly | Default **1-row-per-campaign** aggregated view with weighted CTR/CPC/CPM, non-additive reach guard, and expandable daily drill-down |

---

## 3. Proposed Bounded Read-Only `OD-04` Live Validation Grants (GATED — NOT EXECUTED)

No live provider calls were executed under this order. When Owner decides to validate live coverage on `owner-live-commercial` (`GR03-DATA-01` Option A), each provider requires a bounded read-only grant:

1. **Pancake Chat Read-Only Grant (`OD-04-PAN-READ`):** Specific allowlisted `page_id`s only; operations `GET /pages`, `GET /conversations`, `GET /messages`, `GET /page_customers`, `GET /tags`, `GET /users`; max `10` pages/resource; `30`-day initial window; `reference_only` media metadata (no bulk media download); expiry `<= 24h`; stop on HTTP `401/403` or `3× 429`.
2. **Meta Ads Read-Only Grant (`OD-04-META-READ`):** Specific allowlisted `act_*` ad account IDs only; operations `GET /campaigns`, `GET /adsets`, `GET /ads`, `GET /adcreatives`, `GET /insights`; max `10` pages/account; `30`-day window; zero mutations/CAPI; expiry `<= 24h`.
3. **TikTok Ads Read-Only Grant (`OD-04-TIK-READ`):** Specific allowlisted `advertiser_id`s only; operations `advertiser/info`, `campaign/get`, `adgroup/get`, `ad/get`, `report/integrated/get` (30-day chunks); max `10` pages/partition; zero mutations/Events API; expiry `<= 24h`.


## 4. CP-M1..CP-M5 Implementation & Offline/PostgreSQL Verification Summary

| Milestone | Scope | Key Files | Status Label |
|---|---|---|---|
| **CP-M0** | 5 Machine-readable matrices (`connected-platform-registry.json`), read-only `north_start_op` SQL audit, reversible OD-03 repair proposal | `docs/reports/connected-platform-review-2026-12-18/*` | `DOCUMENTED` / `OFFLINE_VERIFIED` (read-only DB verified; **OD-03 repair NOT executed**) |
| **CP-M1 / CP-M2** | `PAN-01` HTML/entity sanitization + attachment extraction (`ports/pancake-content-sanitizer.ts`), `PAN-02` conversation-scoped Lead alignment in `PgSourceIntegrationStore.intake()`, `PAN-03` `occurredAt` event-time projection & ordering, `PAN-04` canonical `displayName`/`channel`/`tags`/`attachments`/`referral`, `PAN-05` 100-message multi-page contract + PG16 integration suite | `product/src/ports/pancake-content-sanitizer.ts`, `product/src/application/integration/pancake-token-normalize.ts`, `pancake-token-http.ts`, `pancake-token-connector.service.ts`, `product/src/infra/source-integration/pg-source-integration.store.ts`, `pancake-connected-acceptance.spec.ts`, `pancake-conversation-projection.integration.spec.ts` | `OFFLINE_VERIFIED` (unit, 100-msg contract & PG16 verified; `LIVE_VERIFIED` pending OD-04) |
| **CP-M3** | `META-01` bounded multi-page `paging.next` + loop guard + `truncated`, `META-02` independent `/campaigns` metadata join, `TIK-01` expanded video/engagement/conversion metrics, `TIK-02` TikTok `/campaign/get/` Smart+/Spark metadata join, shared `AdsMetricRegistry` + weighted derived metrics + non-additive `reach`/`frequency` guard + 1-row-per-campaign aggregation | `product/src/application/ads/ads-metric-registry.ts`, `meta-insights-enrichment.ts`, `tiktok-campaign-enrichment.ts`, `ads-protocol-helpers.ts`, `ads-reporting-row-parser.ts`, `meta-system-user-connector.service.ts`, `tiktok-ads-connector.service.ts`, `ads-connected-acceptance.spec.ts` | `OFFLINE_VERIFIED` (8/8 Ads suites, 39/39 tests PASS; `LIVE_VERIFIED` pending OD-04) |
| **CP-M4** | Shared `MediaAssetService` (3 storage modes, SSRF defense, MIME/size gate, per-access RBAC, redacted URLs, TTL expiry & revocation, multimodal provenance gate), unified idempotent `LeadFormIntakeService` (Meta Lead Ads + TikTok Instant Forms, attribution tiers, platform-vs-CRM separation), `ConnectedPlatformAiWorkbench` (all 6 §20 tasks) | `product/src/application/media/media-asset.service.ts`, `product/src/application/integration/lead-form-intake.service.ts`, `product/src/application/assist/connected-platform-tools.ts` + specs | `OFFLINE_VERIFIED` (all §20 & §21.C–D synthetic contract suites PASS) |
| **CP-M5** | Inbox customer-first title, attachment pills, source timestamps, deduplicated Lead summary (`NativeConversationPanel.tsx`, `inbox-display-helpers.ts`); Ads bucket-scoped table parity (`ADS-01`) + default 1-row-per-campaign view with daily drill-down toggle (`ADS-02`) (`DurableAdsReporting.tsx`, `ads-reporting-helpers.ts`); Integration Center multi-dimensional diagnostics (`epx-status-diagnostics.ts`); CI PG registration (89 suites) | `frontend/src/modules/inbox/*`, `frontend/src/modules/ads/*`, `frontend/src/modules/integrations/epx-status-diagnostics.ts`, `product/scripts/ci-integration.mjs` | `OFFLINE_VERIFIED` (frontend typecheck, contract tests, build & `verify:build-artifacts` PASS) |

> **Governance & Boundary Attestation:** Zero live provider calls executed; zero `north_start_op` mutations; Commercial Stable `:3000` (`b426fba4e8f5`, schema `070`) and AI Lab `:3100` untouched (`200 OK`); `CRED-2026-12-17-MCP-01` remains `OPEN (OWNER_REVOCATION_PENDING)`; `main` untouched (`OD-02B` HOLD).
