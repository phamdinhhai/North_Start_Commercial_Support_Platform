# Connected Platform Product Acceptance Scenarios (`CP-UAT-06`)

> **Verification Ladder:** L0–L4 = composed offline/PG16/Playwright/emulator product verification (executable autonomously); L5 = explicitly authorized live provider qualification (held under OD-04 packets); L6 = Owner operational & qualitative UX acceptance.

---

## Scenario Group A — Unified Execution Parity & Multi-Route Coexistence (CP-UAT-01 / CP-UAT-02)
1. **A1 — Exact UI Click Execution Trace (Pancake Token REST, Meta Direct Graph / MCP, TikTok OAuth / MCP):**
   - Trigger connect → discover → select resources → configure data plan (7d, 30d, 90d, 365d, custom `YYYY-MM-DD..YYYY-MM-DD`, `all_available`) → activate → sync from UI against isolated provider emulators.
   - **Pass criteria:** Exact `sinceDate`, `untilDate`, `historyMode`, `syncWindowDays`, and `selectedDatasets` arrive at the adapter HTTP request (ZERO silent 30-day clamping); `adaptive_acquisition_route` and durable job state match DB after restart.
2. **A2 — Honest Bounded / Truncated Execution & Safe Resume:**
   - Run Pancake sync against emulator returning >10 conversations and >30 messages/conversation with `current_count` pagination, plus Meta/TikTok multi-page reports.
   - **Pass criteria:** When a page/request/message bound is hit, job persists `state = PARTIAL` with durable `continuationCursor` and honest `dateCoverage` (NEVER `COMPLETED`); resuming advances cursor and reaches 0 dropped records with 0 duplicate canonical rows.
3. **A3 — Multi-Route Coexistence on One Logical Resource:**
   - Attach two complementary routes to one synthetic Pancake Page (`official_rest_sdk_mcp` backfill + `webhook` real-time admission + export reconciliation) and two routes to one Ad Account (sync + async / CSV).
   - **Pass criteria:** Disabling/disconnecting one route does NOT delete canonical data or unrelated routes; duplicate/out-of-order webhook events are admitted idempotently via PG-persisted `pancake_webhook_binding` (surviving restart); 0 duplicate customers or double-counted ad spend.
4. **A4 — Failure, Revocation, Rate-Limit (429) & Negative Auth Tests:**
   - Expired token, revoked credential, HTTP 429 retry-after, missing grant, cross-tenant workspace access (`403`/`404`), and role denial (`sales`/`manager` calling Admin connect/route mutations → `403`).

## Scenario Group B — Integration Center Operator Experience (CP-UAT-03 / W06-06)
1. **B1 — Full Operator Journey (Desktop 1920/1440/1280 & Mobile 390):**
   - Admin inspects overview (separated Live vs Synthetic badges, logical resource + route count, freshness, actionable issues) → opens Add Connection (Meta Direct Graph vs Meta Ads MCP clearly differentiated) → discovers 29+ Pancake pages (grouped by channel & eligibility reason) and 50+ Ad accounts (search + pagination + selection persistence) → configures dynamic capability plan → runs sync → monitors typed counts (conversations/messages/observations vs receipts) → pauses/resumes/recovers → opens 6 Resource Detail tabs (`Tổng quan`, `Dữ liệu & Độ phủ`, `Tuyến & Quyền`, `Đồng bộ & Lịch sử`, `Webhook & Sự kiện`, `Chẩn đoán`) → disconnects one route.
   - **Pass criteria:** After browser reload, all UI states match PG16 DB; zero clipped layouts, zero horizontal overflow, zero exposed secrets.

## Scenario Group C — Omnichannel Inbox & Customer 360 Commercial Workspace (CP-UAT-04 / W02 / W06-02 / W06-03)
1. **C1 — Representative Multi-Channel Dataset Parity (500+ Conversations, >250-Message Thread, Same-Name Cross-Page):**
   - Seed emulator with 2 pages per representative channel, 500+ conversations, 1 long thread >250 messages, same-name different identities, 1 verified cross-page identity, staff + bot + unknown senders, out-of-order events, replies, removed messages, photos/video/audio/PDF/template/system_message attachments, tags, notes, recent orders, and ad referrals.
   - **Pass criteria:** Raw → canonical → API → rendered UI exact match; zero raw IDs as queue headlines; native channel icon + `pageName · threadType` (zero `Pancake · INBOX`); localized timestamps with day separators (zero repeated UTC batch time); zero auto-merged same-name identities (I-06); zero artificial Leads created for support threads (I-01); load-older preserves scroll and discloses `UNKNOWN` completeness honestly (I-08); right-hand Customer 360 displays profile, tags, notes, orders, ad referral, and deep link to full Customer 360.
2. **C2 — Responsive & Role Walkthroughs:**
   - Desktop 1920/1440/1280 3-pane independent scroll + Mobile 390 List → Conversation → Details navigation; Sales vs CSKH vs Admin RBAC; media proxy stream auth & revocation check.

## Scenario Group D — Marketing Data & Ads Explorer Closure (CP-UAT-05 / W03 / W04 / W06-04 / W06-05)
1. **D1 — 2,000+ Observation Multi-Account / Multi-Currency / Multi-Level Parity:**
   - Test 2,000+ observations across Meta (`VND`, `Asia/Ho_Chi_Minh`), TikTok (`VND` + `USD`, `Asia/Bangkok` + `Asia/Ho_Chi_Minh`), `campaign` + `ad_set` + `ad` levels, `live` vs `synthetic` origins, and metric revisions/duplicate periods.
   - **Pass criteria:** Server-grouped `GET /v1/ads/reporting/entities` paginates across ALL 2,000+ rows (NOT 100-row client slice); KPI totals == server entity table totals == CSV export on identical scope (`0` unexplained discrepancies); clicking a KPI card re-queries server with full scope; `campaign` + `ad_set` NEVER double-counted in Ads Explorer, AG-05, or Revenue Intelligence; synthetic rows NEVER mixed into live mode; resolved campaign/adset/ad names shown (`Chưa có tên từ nền tảng` when genuinely absent, never fabricated); non-additive `reach`/`frequency` never summed across days; weighted `CTR`/`CPC`/`CPM`/`CPL` exact.
