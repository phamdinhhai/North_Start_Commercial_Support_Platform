# Owner Local Connection Walkthrough (`http://127.0.0.1:3000/v1/app/#/integrations`)

**Date:** 2026-12-15 ICT  
**Target Workspace:** `ws-pilot-owner` (`North Start Pilot Workspace`, logged in as Owner `admin` via Keycloak `:8081`)

---

## Part A — What You Can Do RIGHT NOW (Even While `PROVIDER_EXECUTION_MODE=disabled`, on Successor Build)

1. Open **`http://127.0.0.1:3000/v1/app/#/integrations`** and sign in with your Owner Keycloak account.
2. Click **`+ Kết nối mới`** (or select any platform in **Khám phá**: Meta Ads, TikTok Ads, Google Ads, Pancake Chat, Meta Lead Forms).
3. Inside the wizard card (**Chuẩn bị cấu hình trước (Quản trị viên)** — opened automatically for Admins):
   - **Verify & Copy Workspace ID:** Click **`Sao chép mã`** next to `ws-pilot-owner` to confirm the exact workspace ID for allowlist approval.
   - **Compare & Switch Methods Freely (`So sánh & chọn phương thức kết nối`):**
     - Switch between **`Không cần App OAuth`** methods (e.g., *Pancake Page Token*, *Meta Ads MCP*, *Meta System User Token*, *Google Ads Service Account*, *TikTok Ads MCP*) and **`Cần App OAuth`** methods (*Google Ads OAuth*, *Meta Ads OAuth*, *Meta Lead Forms*, *TikTok Ads OAuth*).
   - **Pre-Configure OAuth Apps Safely (Write-Only, Zero Outbound Calls):**
     - Select **Google Ads OAuth** or **Meta Ads OAuth / Meta Lead Forms** → copy the fixed server Callback URL (check the localhost compatibility note right below the input) → enter `Client ID` and `Client Secret` → click **Lưu cấu hình**. Secrets are encrypted immediately via `AES-256-GCM` in PostgreSQL (`workspace_integration_app_config`) and never echoed back.
   - **Review Direct Token Checklists:**
     - For zero-OAuth-App methods, review the exact required fields list (`Page ID` + `Page Access Token` for Pancake; `Ad Account ID` + `Employee System User Token` for Meta Ads MCP; `Customer ID` + `Service Account PEM` for Google Ads SA — **no Developer Token required**).

---

## Part B — Exact 3-Stage Live Read-Only Walkthrough (After Approving `SCOPED-LIVE-READ-ACTIVATION-DECISION-PACKAGE.md`)

Once you approve Option B (recommended) or Option A and the scoped allowlist is activated for `ws-pilot-owner`:

1. **Refresh Eligibility (Zero Page Reload):**
   - Click **`Kiểm tra lại trạng thái`** inside the wizard card — the card transitions immediately to the active **3-stage connect flow** (`1. Kết nối` → `2. Chọn dữ liệu` → `3. Hoàn tất`).
2. **Wave `P0-A` — Connect Pancake Chat (`pancake-page-token-api`):**
   - **Stage 1 (`1. Kết nối`):** Paste your read-only Pancake **Page Access Token** → click **Tìm danh sách Trang** (or enter your allowlisted **Page ID**) → click **Kiểm tra kết nối**.
   - **Stage 2 (`2. Chọn dữ liệu`):** Choose initial sync window (**`7 ngày gần nhất`** recommended for first pilot) → click **Bắt đầu đồng bộ**.
   - **Stage 3 (`3. Hoàn tất`):** Review truthful sync counts (`Đã nhận X bản ghi: Y mới, Z trùng`) → click **Mở Hộp thư đa kênh** (`/inbox`) to verify live read-only conversations!
3. **Wave `P0-B` — Connect Meta Lead Forms (`meta-lead-ads-oauth`):**
   - Paste Page ID + Page Access Token (`leads_retrieval` + `pages_read_engagement`) OR click **Tiếp tục với Meta** (Dev Mode) → select Page → run 7-day sync → open **Khách tiềm năng** (`/leads`).
4. **Wave `P0-C` — Connect Meta Ads (`meta-ads-mcp` or `meta-system-user-token`):**
   - Paste Employee System User Token (`ads_read`) → click **Kiểm tra & Tải nguồn dữ liệu** → select Ad Account `act_...` → run 7-day sync → open **Quảng cáo & Chiến dịch** (`/ads`).
5. **Wave `P0-D` — Connect Google Ads (`google-ads-oauth`):**
   - Click **Tiếp tục với Google Ads** (using pre-saved Google Cloud OAuth Client; no Developer Token needed) → select 10-digit Customer ID (and optional MCC ID) → run 7-day sync → open **Quảng cáo & Chiến dịch** (`/ads`).
6. **Wave `P0-E` — Connect TikTok Ads (`tiktok-ads-mcp`):**
   - Choose `tt-ads-mcp-layer` (default) or `tt-ads-mcp-flat` → paste Direct Bearer Token (`mcp:tt4b`) or use Auto-DCR over HTTPS → select Advertiser ID → run 7-day sync → open **Quảng cáo & Chiến dịch** (`/ads`).
7. **Safe Revocation Anytime:**
   - Go to **Kết nối của tôi → Quản lý → Thu hồi kết nối** to immediately stop all outbound syncs while preserving every historical CRM, Inbox, Lead, and Ads record.
