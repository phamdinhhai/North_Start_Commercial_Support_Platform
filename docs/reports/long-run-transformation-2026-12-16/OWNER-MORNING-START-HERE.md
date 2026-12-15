# OWNER — START HERE (Morning Handoff · December 16, 2026 ICT)

**Local Product URL:** `http://127.0.0.1:3000/v1/app/`
**Exact Currently Running Local Artifact (Immutable, Untouched):** `c19f4bdd95d0daf13db84374a3425e15808587c7` (67 migrations, head `068`, live modes enabled, API + sync-worker + PG `:55460` + Keycloak `:8081` ALL healthy)
**Verified External Platform V2 Milestone (Hosted CI 4/4 GREEN):** `1d83cfddef389e88dc73e1575a1fd8157f1576b6` (push `49595592575`, PR `49595613014`, migration `069`)
**Latest Long-Run Candidate (External V2 + AI-Native Waves 1–4):** Pushed on `candidate/gr02-trains-ad-batch3` (Draft PR #9 OPEN/DRAFT/HOLD) — **ready for your 1-step promotion confirmation to `:3000`!**

---

## 1. What Was Delivered Overnight (Code + Tests + UI + Hosted CI)

- **External Platform V2 (Account-First, Multi-Resource — Hosted CI 4/4 GREEN at `1d83cfd`):**
  - Fixed all 3 live failures you hit yesterday:
    1. **Meta Ads MCP `502`:** Raised `tools/list` response bound from 256 KB -> **2 MiB** (1 MiB `tools/call`), added 5-min catalog cache + `limit=50` paginated discovery (>12 accounts!).
    2. **TikTok Ads MCP 0-grant callback:** Flipped primary endpoint to **Flat** (`tt-ads-mcp-flat`), added governed read-only **Layered** meta-tool enforcement, separated TikTok Marketing App from MCP DCR, added same-origin `307` redirect handling, and persisted durable OAuth grants **BEFORE** discovery (`DISCOVERY_FAILED_RETRYABLE` + **Tải lại danh sách nguồn** button — never loses token!).
    3. **Pancake Chat `401` logout:** Mapped all upstream provider token errors to HTTP **`422 TOKEN_VALIDATION_FAILED`** + frontend session isolation (never logs you out!), added **Account-First Multi-Page Connect** (`POST /v1/integrations/connectors/pancake-token/connect-account`, auto-derives narrow Page Access Tokens, zero manual Page ID!), AND enabled **Pancake Remote MCP 1-Click OAuth 2.1 DCR** (`mcp.pancake.biz/mcp`).
  - Added additive migration `069` (`integration_parent_account`, `integration_discovered_resource`, `integration_resource_binding`), bulk multi-resource activation (`activate-bulk`), unified token refresh (`ProviderTokenRefreshService`), Ads readback pagination (`LIMIT 500..2000`, `MAX_PAGES=20`, zero-spend & truthful `null`), and `MultiResourcePicker` + `ParentAccountsStrip` UI!
- **AI-Native Platform Transformation (Waves 1–3):**
  - **Universal Context-Aware Commercial Copilot (`Trợ lý AI` button in the global header):** Available on every page (`UniversalCopilotDrawer.tsx` -> `POST /v1/ai-center/copilot/ask`), answers daily priorities, overdue leads, manager exceptions, ads summary, and KB policy questions with citations & Evidence Gate status.
  - **Evidence Sufficiency & Prompt-Injection Gate (`evidence-sufficiency-gate.ts`):** 6-state classification + safe fallback; improved `EVAL-02` abstention (`7/12 -> 9/12`) & cut unsupported assertions (`7/54 -> 4/54`) while keeping `EVAL-01` (140/140) and `EVAL-03` (5/5) 100% GREEN.
  - **AI Model Gateway & AgentOps Panel (`/ai-center` -> *Quản trị Model & Đánh giá*):** 5 provider profiles, circuit breaker, budget caps, 12 Reusable Commercial Skills catalog, AgentOps run/proposal telemetry, and Admin **Tạm dừng AI khẩn cấp** toggle.
  - **Unified Kill-Switch (`H3-SEC-01`):** Automation Global Kill-Switch and AI Emergency Pause now immediately halt `DurableAgentRuntimeService` runs & proposal WorkItem executions (`409 KILL_SWITCH_ACTIVE`).
- **Intelligent Automation & Commercial Core (Waves 3–4):**
  - **Natural-Language Automation Draft Generator (`/operations` -> Automation tab):** Converts Vietnamese business descriptions into validated **draft-only** rules (`POST /v1/automation/draft-from-prompt`) before explicit Dry-Run & Save.
  - **Automatic Workspace Digest Keys (`H3-OPS-01`):** Optional `CONTENT_DIGEST_MASTER_KEY_BASE64` HKDF per-workspace fallback eliminates manual `CONTENT_DIGEST_KEYS_JSON` edits for new workspaces without touching existing historical keys.
  - **Bounded W2 & W3 Design Specs:** Ready for `OD-07-W2` / `OD-08` review (HOLD preserved).

---

## 2. External Platform Readiness (Truthful Status: `0/14` Live-Verified Pending Your Login)

Once you confirm promoting the new verified candidate SHA to `:3000`:
1. **TikTok Ads (1-Click, ZERO App Setup):** *Kết nối -> TikTok Ads -> Tiếp tục với TikTok* -> tick 1..N Advertisers -> *Kích hoạt* -> *Đồng bộ*.
2. **Meta Ads (ZERO OAuth App via System User Token):** *Kết nối -> Meta Ads -> Meta Ads MCP* -> paste read-only Employee System User Token -> *Kiểm tra & Tải nguồn dữ liệu* -> select Ad Accounts -> *Đồng bộ*.
3. **Pancake Chat (ZERO Manual Page ID):**
   - Option A: *Pancake Chat -> MCP Pancake Chat -> Tiếp tục với Pancake* (1-click OAuth 2.1 DCR).
   - Option B: *Pancake Chat (Token)* -> paste Account Token -> *Khám phá danh sách Trang* -> tick Pages -> *Kết nối các Trang đã chọn*.
4. **Google Ads & Meta Lead Forms:** Enter Workspace OAuth App `Client ID` + `Client Secret` inline (Google Ads needs **no Developer Token** post-09/2026) -> 1-click OAuth -> multi-select Customers/Pages.

---

## 3. Recommended First Owner Journeys & Decisions Needed

1. **Approve Promotion to Local `:3000`:** Reply *"Promote bản mới lên :3000"* to safely back up `north_start_op`, apply additive migration `069`, cut over to the new immutable artifact (preserving `c19f4bd` rollback), and begin connecting TikTok Ads, Meta Ads, and Pancake Chat immediately.
2. **Test New AI & Automation Surfaces:** Click **Trợ lý AI** in the header, inspect **Trung tâm AI -> Quản trị Model & Đánh giá**, and try the Vietnamese NL rule drafter in **Vận hành -> Tự động hóa**.
3. **Remaining Governance Decisions (Optional, Non-Blocking):** `OD-07-W2` (Receivables W2), `OD-08` (Fulfillment W3), `OD-10` (real cohort names/roster), `OD-02B` (PR #9 -> `main` merge).
