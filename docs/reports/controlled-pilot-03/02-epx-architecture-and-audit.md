# EPX — External Platform Experience & Connectivity Transformation Architecture

**Program:** CONTROLLED-PILOT-03 / EPX (§7–§40)
**Target Mental Model:** `Platform → Business capability → Connection → Resources → Data → Operations`

## 1. Deep As-Is Audit & Root-Cause Analysis (§9)

| Component / Path | Current Observed Defect | Root Cause | Impact on User |
|---|---|---|---|
| `ProviderCatalog.tsx` → `ConnectWizard.tsx` | Clicking a platform opens Step 1/4 (`Phương thức & Điều kiện`) showing only a passive list of methods + generic `"Cần cấu hình hệ thống"` | `ConnectWizard` always starts at passive `prerequisites` step; `ConnectWizardSteps` hides `Tiếp tục` when `PROVIDER_EXECUTION_MODE=disabled` or OAuth app is unconfigured | User sees NO input fields and NO executable next action after selecting a method |
| `IntegrationAppConfigDrawer.tsx` | Disconnected side drawer accessible only from top bar or wizard header; missing `PUBLIC_BASE_URL` shows yellow error box even in local dev | `resolveWorkspaceCallbackBase` returned `null` in local/dev when `PUBLIC_BASE_URL` unset; OAuth setup not embedded inline inside the connection step | User must leave wizard flow, locate separate OAuth config button, re-select provider, save, then restart wizard |
| `IntegrationsPage.tsx` | Unchanged marketplace catalog regardless of existing connections; no dedicated Connection Workspace | Active connections rendered only as flat summary rows with job table below | Unclear where synced data goes, how to inspect/manage resources, or how to recover expired auth |
| `OAuthConnectStep.tsx` / `UniversalMcpWizardPanel.tsx` | Exposes raw protocol terms (`OAuth 2.1`, `RFC 7591`, `PKCE`, `JSON-RPC`) before business capability; single-step prerequisite collapse | Frontend driven by raw connector IDs instead of business-capability + 4-owner prerequisite model | Non-technical admins cannot tell what they can resolve vs what requires Platform Operator or Provider Account Owner |

## 2. Recovered Integration Research & Target Alternatives (§10)

Synthesizing patterns from **MarCom-OS** (multi-platform Ads/POS/MCP connection lifecycles), **Airbyte / Fivetran** (Source → Stream/Resource Selection → Bounded Sync Schedule → Destination Readback), **n8n / Activepieces** (reusable workspace credentials + contextual inline credential creation without leaving workflow), and **HubSpot / Chatwoot** (business-capability-first cards + individual Connection Workspace):

- **Alternative 1 — Separate Admin Console + Fixed Multi-Step Modal:** Rejected (preserves the exact exit-and-reenter detour flagged by Owner).
- **Alternative 2 — Freeform Generic JSON/Form Builder:** Rejected (violates Hard Core / Simple Defaults doctrine; weakens SSRF/callback governance).
- **Alternative 3 — Capability-First Continuous Guided Workspace + Contextual Inline Prerequisite Resolution (Selected):**
  - Integration Center organized around **Kết nối của tôi**, **Khám phá nền tảng**, **Đồng bộ & Sức khỏe dữ liệu**, and **Ứng dụng OAuth (Nâng cao)**.
  - Selecting any platform enters ONE continuous journey: **Chọn nhu cầu nghiệp vụ → Chọn cách kết nối (khuyến nghị sẵn) → Hoàn tất điều kiện & xác thực ngay tại chỗ (form token / cấu hình OAuth inline / MCP) → Chọn tài nguyên & cấu hình đồng bộ → Kiểm tra dữ liệu tại đích**.
  - Selecting any existing connection opens a 5-tab **Connection Workspace** (**Tổng quan · Tài nguyên · Đồng bộ · Dữ liệu & Điểm đến · Cài đặt & Thu hồi**).

## 3. Prerequisite Ownership Matrix (§14)

| Owner Role | Examples | UI Resolution Path |
|---|---|---|
| **Quản trị hạ tầng (Platform Operator)** | `PROVIDER_EXECUTION_MODE`, trusted HTTPS `PUBLIC_BASE_URL` (staging/prod), self-hosted Google Ads MCP sidecar URL, secret custody | Clear explanation + impact ("Dữ liệu CRM hiện có không bị ảnh hưởng") + alternative methods if available |
| **Quản trị không gian làm việc (Workspace Admin)** | Customer-managed OAuth Client ID/Secret, API/Page/System-User Token, resource selection, sync window | **Inline resolution directly inside the active connection journey** (no exit-and-reenter) |
| **Chủ tài khoản nền tảng (Provider Account Owner)** | Browser OAuth consent, Business Manager / Ad Account / Page permission, Meta/TikTok App Review | Guided external handoff with automatic return & resume of pending journey |
| **Hệ thống tự kiểm tra (System-Managed)** | Pending OAuth state, AES-256-GCM custody, read-only tool allowlist, schema validation | Automatic background verification with transparent status chips |

## 4. Provider Capability, Hosting & Destination Matrix (§15, §17, §22, §28–§30)

| Platform | Business Capabilities | Primary / Alternative Methods | Hosting Truth | Native North Start Destination |
|---|---|---|---|---|
| **Pancake** | Hội thoại đa kênh · Ngữ cảnh khách hàng · Đơn hàng POS (chỉ quan sát) | Page Access Token (Khuyến nghị) · Remote MCP chính thức · POS API Key · POS Remote MCP | Provider API / Provider-hosted Remote MCP | `Hộp thư đa kênh`, `Khách hàng 360`, `Doanh thu & Đối soát` (không tự cộng doanh thu xác thực) |
| **Meta** | Báo cáo quảng cáo · Tiếp nhận Lead Forms · Hội thoại Trang | Đăng nhập tài khoản (OAuth) · System User Token · Remote MCP chính thức | Provider API / Provider-hosted Remote MCP | `Quảng cáo & Chiến dịch`, `Khách tiềm năng`, `Hộp thư đa kênh` |
| **Google Ads** | Khám phá tài khoản MCC · Báo cáo hiệu suất chiến dịch | Đăng nhập Google (OAuth) · Service Account · Self-hosted MCP Sidecar | Provider API / **Self-hosted MCP Sidecar (tự triển khai)** | `Quảng cáo & Chiến dịch` |
| **TikTok Ads** | Báo cáo chiến dịch & nhóm quảng cáo | Remote MCP (Auto-DCR / Bearer) · Đăng nhập TikTok (OAuth) | Provider-hosted Remote MCP / Provider API | `Quảng cáo & Chiến dịch` |
| **Zalo OA** | Đồng bộ hội thoại Official Account doanh nghiệp | Đăng nhập Zalo OA (OAuth) | Provider API | `Hộp thư đa kênh`, `Khách tiềm năng` |
| **Zalo cá nhân** | Hội thoại tài khoản cá nhân được phê duyệt riêng | Local Companion (máy trạm được cấp phép) | Workstation Local Companion | `Hộp thư đa kênh` (bị giới hạn chính sách) |
| **HubSpot** | Tương tác / Di trú CRM ngoài (**Hoãn — Tùy chọn**) | Private App Token · OAuth | Provider API (collapsed out of primary experience) | `Khách tiềm năng` (chỉ khi bật tương tác) |

## 5. External Data Interaction Roadmap (§35)

| Stage | Current Authorization Status | Governed Mechanism |
|---|---|---|
| **1. Observe** | Implemented (read-only; `LIVE_VERIFIED = 0/17` until live credentials) | Bounded acquisition, encrypted custody, durable PG checkpoints, read-only MCP Triple-Gate Allowlist |
| **2. Analyze** | Implemented (Native CRM + 4 Funnel Reports + Ads/POS readback) | Normalized observations, multi-path deduplication, forecast ≠ verified revenue separation |
| **3. Recommend** | Implemented (Sales Copilot draft-only + Manager Exceptions) | Grounded approved Knowledge citations, next-best actions, PII minimization |
| **4. Prepare** | Implemented (Draft replies, governed tag proposals, distribution proposals) | Human-review drafts, immutable audit, zero autonomous mutation (I-03) |
| **5. Execute** | **DISABLED / UNAUTHORIZED in CP-03** | Future phase only: explicit write capability policy, idempotency, provider write scope, human approval & kill switch |
| **6. Verify** | **DISABLED / UNAUTHORIZED in CP-03** | Future phase only: post-write provider readback & immutable execution receipt |
