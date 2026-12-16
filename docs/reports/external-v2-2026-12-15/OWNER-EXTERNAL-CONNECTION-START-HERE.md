# Owner Guide — External Platform Connections (Start Here)

**Date:** 2026-12-15 ICT
**Target Experience:** Connect once -> Auto-discover all authorized resources -> Select multiple sources -> Import & sync continuously -> View commercial data in `/ads`, `/inbox`, `/leads`, `/customers`.

## 1. Before You Connect (Promotion Gate)

- Your currently running local server at `http://127.0.0.1:3000/v1/app/` is still running the immutable Option B build (`c19f4bdd95d0`, migration head `068`), which does **not** yet include the External V2 fixes.
- Once you confirm cutover to the verified External V2 release build (including additive migration `069`), follow the concise 3-step guide per platform below.
- **Multi-workspace login tip:** Always open your intended workspace URL directly when signing in (e.g., `?workspace=ws-pilot-owner` or `?workspace=owner-demo-general-sales`), and re-authentication now preserves your active workspace automatically.

## 2. Quick-Start by Priority Platform

### A. TikTok Ads (Easiest — Zero App Setup!)
1. Go to **Kết nối** -> **TikTok Ads** -> keep default **TikTok Ads MCP · Flat (khuyến nghị)**.
2. Click **Tiếp tục với TikTok** and authorize your TikTok Business account.
3. North Start saves your token durably first, then lists all authorized Advertisers.
   - If discovery hiccups temporarily, click **Tải lại danh sách nguồn** (no re-login needed!).
4. Tick 1 or multiple Advertisers -> click **Kích hoạt X nguồn đã chọn** -> run initial 7/30/90-day sync -> open **Quảng cáo & Chiến dịch** (`/ads`).

### B. Meta Ads (No OAuth App Required via System User Token!)
1. Go to **Kết nối** -> **Meta Ads** -> select **Meta Ads MCP** (default).
2. Paste your read-only **Employee System User Token** from Meta Business Manager (or click **Tiếp tục với Meta** if a Meta OAuth App is configured).
3. Click **Kiểm tra & Tải nguồn dữ liệu** — North Start automatically paginates all accessible Ad Accounts (`act_...`, no 12-account cap!).
4. Select your Ad Account(s) -> activate -> run initial sync -> view campaigns (including zero-spend campaigns) in `/ads`.

### C. Pancake Chat (Two Zero-Manual-Page-ID Options!)
- **Option 1 — 1-Click Pancake Remote MCP (OAuth 2.1 DCR):** Go to **Kết nối** -> **Pancake Chat** -> switch to **Kết nối dịch vụ MCP Pancake Chat** -> click **Tiếp tục với Pancake** -> tick Pages -> activate.
- **Option 2 — Account-First Token (No Manual Page ID):** Stay on **Pancake Chat (Account/Page Token)** -> paste your Pancake **Account Token** -> click **Khám phá danh sách Trang từ Account Token** -> tick 1..N Pages -> click **Kết nối X Trang đã chọn (Account-First)**. North Start automatically derives narrow per-Page Access Tokens and activates every checked Page.
- **Safety guarantee:** If Pancake rejects a token, North Start shows an inline explanation (`422`) and **never** logs you out.

### D. Google Ads & Meta Lead Forms
1. Open **Kết nối** -> **Google Ads** or **Meta Lead Forms**.
2. Enter your Workspace OAuth App `Client ID` + `Client Secret` inline (stored encrypted on server; Google Ads does **not** need a Developer Token post-09/2026).
3. Click **Tiếp tục với Google Ads** / **Tiếp tục với Meta** -> tick 1..N Customers/Pages -> activate -> sync.

## 3. Managing Connected Accounts

- Open **Kết nối -> Kết nối của tôi**: the **Tài khoản nền tảng đã kết nối** strip shows each authenticated Parent Account, how many resources are active (`Đã bật X / Y nguồn`), lifecycle health, and a one-click **Ngắt tài khoản** revoke button.
- Every connection is strictly **read-only** — North Start never edits ad budgets, pauses campaigns, or sends customer messages externally.
