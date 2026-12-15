# Hướng dẫn kết nối nền tảng (Integration Connection Guide)

Tài liệu này hướng dẫn Quản trị viên không gian làm việc (Workspace Admin) và Quản trị hạ tầng (Platform Operator) cách chọn đúng phương thức kết nối, kích hoạt đồng bộ chỉ đọc, xem dữ liệu sau khi đồng bộ và thực hiện kết nối lại / thu hồi quyền an toàn trong **North Start**.

---

## 1. Phân biệt 4 mô hình kết nối trên North Start

North Start ưu tiên trải nghiệm ít rào cản nhất (MCP-first / không bắt buộc tạo App khi nền tảng hỗ trợ) nhưng vẫn giữ minh bạch theo từng nhà cung cấp:

| Mô hình kết nối | Áp dụng cho | Cần tạo App OAuth? | Cách hoạt động |
|---|---|---|---|
| **1. OAuth 1 chạm (TikTok MCP Auto-DCR)** | **TikTok Ads** (`tiktok-ads-mcp`) | **Không** | Nhấn **Tiếp tục với TikTok**, hệ thống tự đăng ký phiên bảo mật (OAuth 2.1 + Auto-DCR), đăng nhập và chọn Advertiser ngay. |
| **2. Token trực tiếp không cần tạo App** | **Meta Ads MCP / Meta System User Token**, **Pancake Chat** (`pancake-page-token-api` & `pancake-remote-mcp`), **Pancake POS** | **Không** | Lấy mã truy cập chỉ đọc (Employee System User Token, Page Access Token hoặc POS API Key) từ trang quản trị nền tảng rồi dán trực tiếp để xác minh & đồng bộ. |
| **3. OAuth cần App doanh nghiệp** | **Google Ads OAuth**, **Meta Ads OAuth**, **Meta Lead Forms**, **TikTok Ads OAuth**, **Zalo OA** | **Có** (lưu 1 lần cho workspace) | Quản trị viên sao chép URL gọi lại cố định của North Start vào ứng dụng nhà cung cấp, lưu Client ID & Client Secret một lần, sau đó người dùng nhấn đăng nhập. |
| **4. Self-hosted Sidecar do hạ tầng vận hành** | **Google Ads MCP** (`google-ads-mcp`) | **Không** (cần hạ tầng triển khai sidecar HTTPS) | Google chưa cung cấp Remote MCP công khai cho Google Ads. North Start chỉ khuyến nghị `google-ads-mcp` khi hạ tầng đã bật sidecar; nếu chưa, hệ thống **tự động chuyển sang Google Ads OAuth** để không làm kẹt người dùng. |

---

## 2. Nguyên tắc kết nối an toàn

- **Chỉ đọc theo mặc định (Read-Only):** North Start chỉ đọc dữ liệu báo cáo quảng cáo, biểu mẫu lead, hội thoại và ngữ cảnh đơn hàng. Hệ thống không tự động gửi tin nhắn, không chỉnh sửa chiến dịch quảng cáo và không ghi đè dữ liệu ngược về nền tảng nguồn.
- **Tách biệt không gian làm việc:** Mọi bí mật truy cập (Client Secret, Access Token, API Key) đều được mã hóa trên máy chủ theo từng không gian làm việc (AES-256-GCM), không bao giờ hiển thị lại trên trình duyệt và không lưu vào `localStorage`/`sessionStorage`.
- **Không có điểm cụt khi hạ tầng chưa mở allowlist:** Nếu kết nối đang bị tạm khóa cho không gian làm việc, bạn có thể nhấn **Kiểm tra lại trạng thái** ngay trong trình hướng dẫn sau khi Quản trị hạ tầng bật allowlist — hoặc chuyển sang phương thức thay thế đang khả dụng chỉ với 1 lần nhấn.

---

## 3. Hướng dẫn theo từng nền tảng ưu tiên

### 3.1 Meta Ads & Meta Lead Forms

- **Tài khoản cần có:** Quyền quản trị Tài khoản quảng cáo (Ad Account) hoặc Trang Facebook trong Meta Business Manager.
- **Cách kết nối khuyến nghị cho Meta Ads — Meta Ads MCP + Employee System User Token (không cần tạo Meta OAuth App):**
  1. Mở **Meta Business Settings → Users → System Users**, tạo Employee System User (chỉ đọc) và cấp quyền `ads_read` cho Tài khoản quảng cáo mục tiêu.
  2. Chọn **Meta Ads** trong North Start (mặc định mở `meta-ads-mcp`), dán **Meta System User Token** vào bước 1.
  3. Nhấn **Kiểm tra & Tải nguồn dữ liệu** để chọn Tài khoản quảng cáo (`act_...`) và bắt đầu đồng bộ.
- **Cách kết nối khác (dưới mục `Cách kết nối khác ▾`):**
  - **Meta System User Token (Graph API trực tiếp):** Dán trực tiếp System User Token & Ad Account ID.
  - **Meta Ads OAuth / Meta Lead Forms (OAuth cần App doanh nghiệp):** Tạo ứng dụng tại [Meta for Developers](https://developers.facebook.com/apps/), dán **URL gọi lại** vào *Valid OAuth Redirect URIs*, lưu App ID & App Secret một lần, sau đó nhấn **Tiếp tục với Meta**.

### 3.2 TikTok Ads

- **Tài khoản cần có:** Tài khoản TikTok for Business có quyền đọc Advertiser mục tiêu.
- **Cách kết nối khuyến nghị — OAuth 1 chạm (TikTok MCP Auto-DCR):**
  1. Chọn **TikTok Ads** và nhấn **Tiếp tục với TikTok**.
  2. North Start kết nối tới dịch vụ chính thức của TikTok (`https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer` ~40 công cụ phân lớp mặc định hoặc `https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat` ~400 công cụ đầy đủ) bằng OAuth 2.1 + Dynamic Client Registration (Auto-DCR) nên không cần tạo ứng dụng thủ công.
  3. Đăng nhập tài khoản TikTok for Business, chọn Advertiser cần theo dõi và chạy lượt đồng bộ đầu tiên.
- **Cách kết nối khác (dưới mục `Cách kết nối khác ▾`):** Nhập trực tiếp **TikTok MCP Bearer Token** (chỉ đọc, scope `mcp:tt4b`) hoặc dùng **TikTok Ads OAuth** với ứng dụng doanh nghiệp tại [TikTok for Business Portal](https://business-api.tiktok.com/portal/apps) *(lưu ý: cổng TikTok yêu cầu URL gọi lại HTTPS công khai, không hỗ trợ `localhost`)*.

### 3.3 Google Ads

- **Tài khoản cần có:** Tài khoản Google Ads (Customer ID 10 chữ số) hoặc tài khoản quản lý MCC cùng Google Cloud Project đã bật **Google Ads API**. *(Cập nhật 09/09/2026: Google đã khai tử Google Ads Developer Token; header `developer-token` không còn bắt buộc và cấp truy cập `Test`/`Explorer`/`Basic`/`Standard` gắn trực tiếp với Google Cloud Project.)*
- **Cách kết nối tự động theo hạ tầng:**
  - Nếu hạ tầng đã triển khai **Google Ads MCP Sidecar** (`operatorSidecarConfigured`), North Start tự động ưu tiên **Google Ads MCP**.
  - Nếu chưa có sidecar, North Start **tự động chuyển sang Google Ads OAuth** (OAuth cần App doanh nghiệp):
    1. Tạo OAuth 2.0 Client trong Google Cloud Console và bật Google Ads API *(Google Cloud hỗ trợ địa chỉ cục bộ `http://127.0.0.1:3000/v1/integrations/oauth/google-ads-oauth/callback` khi kiểm thử)*.
    2. Sao chép **URL gọi lại** từ North Start vào *Authorized redirect URIs*.
    3. Lưu **Client ID** và **Client Secret** một lần *(không cần Developer Token)*.
    4. Nhấn **Tiếp tục với Google Ads**, chọn tài khoản cần đồng bộ và bắt đầu đồng bộ.
- **Cách kết nối khác:** **Service Account** (hạ tầng nội bộ, không cần tạo OAuth App và không cần Developer Token) hoặc **Google Ads MCP (Self-hosted Sidecar)** do hạ tầng tổ chức tự triển khai qua HTTPS nội bộ được phê duyệt.

### 3.4 Pancake Chat & Pancake POS

- **Không cần tạo ứng dụng OAuth.**
- **Pancake Chat khuyến nghị — Page Access Token (`pancake-page-token-api`):**
  1. Mở trang quản trị [Pancake](https://pancake.vn/) hoặc [Pancake Developers](https://developer.pancake.biz/) để lấy **Mã truy cập Trang** hoặc **Mã truy cập người dùng** có quyền đọc.
  2. Dán mã truy cập vào bước **1. Kết nối**, chọn Trang từ danh sách khám phá hoặc nhập mã Trang Pancake.
  3. Nhấn **Kiểm tra kết nối** và bắt đầu đồng bộ hội thoại.
- **Cách kết nối khác cho Pancake Chat — Pancake Remote MCP (`pancake-remote-mcp`):** Kết nối máy chủ chính thức `https://mcp.pancake.biz/mcp` bằng header `X-Pancake-Page-Access-Token` (tách biệt hoàn toàn với `X-Api-Key` của Pancake POS).
- **Pancake POS:** Nhập mã cửa hàng (`Shop ID`) và `POS API Key` (hoặc dùng `pancake-pos-mcp` qua `https://mcp-pos.pancake.biz/mcp` với header `X-Api-Key`).

### 3.5 Các nền tảng mở rộng

- **Zalo Official Account (Zalo OA):** OAuth cần App doanh nghiệp đã xác thực trên [Zalo Developers](https://developers.zalo.me/apps) (hỗ trợ PKCE hoặc OA Access Token dự phòng).
- **Zalo cá nhân (Giới hạn chính sách):** Không có API chính thức; chỉ dùng qua **Local Companion** trên máy trạm được phê duyệt ngoại lệ rủi ro. Máy chủ North Start không lưu mật khẩu cá nhân.
- **HubSpot CRM (Tùy chọn · Hoãn):** North Start là CRM gốc. Chỉ dùng HubSpot Private App Token hoặc OAuth khi cần di trú/đối chiếu dữ liệu ngoài.

---

## 4. Dữ liệu sau khi đồng bộ xuất hiện ở đâu?

| Nguồn kết nối | Màn hình hiển thị trong North Start | Lưu ý quan trọng |
|---|---|---|
| **Meta Ads, TikTok Ads, Google Ads** | **Quảng cáo & Chiến dịch** (`/ads`) | Hiển thị chiến dịch, chi tiêu tách riêng theo tiền tệ gốc (không cộng gộp khác tiền tệ), CTR, độ mới và hỗ trợ **Xuất CSV**. |
| **Pancake Chat, Zalo OA** | **Hộp thư đa kênh** (`/inbox`) | Hiển thị hội thoại khách hàng và ngữ cảnh chỉ đọc, đồng thời liên kết sang hồ sơ CRM khi được gắn kết. |
| **Meta Lead Forms** | **Khách tiềm năng** (`/leads`) | Đi qua hàng đợi xác thực & kiểm tra trùng lặp trước khi tạo Lead chuẩn. |
| **Pancake POS** | **Khách hàng 360** (`/customers`) | Hiển thị ngữ cảnh đơn hàng/thanh toán/hoàn tiền dạng quan sát — **không tự động cộng vào Doanh thu đã xác thực**. |

---

## 5. Cách kết nối lại (Reconnect) và thu hồi quyền (Revoke)

1. **Kết nối lại khi token hết hạn hoặc thay đổi phạm vi quyền:**
   - Mở **Kết nối → Kết nối của tôi**, chọn **Quản lý** trên kết nối tương ứng và nhấn **Kết nối lại**.
   - Hoàn tất bước xác thực mới để hệ thống xoay vòng phiên bản bí mật (`credentialVersion`) mà **không làm mất lịch sử đồng bộ trước đó**.
2. **Thu hồi / Ngắt kết nối an toàn:**
   - Trong **Kết nối → Kết nối của tôi → Quản lý → Cài đặt & Thu hồi**, nhấn **Thu hồi kết nối** (hoặc **Thu hồi luồng** tại tab **Lịch sử đồng bộ**).
   - North Start lập tức dừng mọi lượt gọi ra nền tảng nguồn nhưng **giữ nguyên toàn bộ lịch sử khách hàng, hội thoại, Lead và báo cáo đã đồng bộ**.
   - Để thu hồi triệt để phía nhà cung cấp, hãy xóa hoặc vô hiệu hóa System User Token / Page Access Token / quyền truy cập ứng dụng tại cổng quản trị của Meta, TikTok, Google hoặc Pancake.

---

## 6. Dành cho Quản trị hạ tầng (Chi tiết kỹ thuật & Vận hành)

Phần này chứa các tham số vận hành và giao thức kỹ thuật được ẩn khỏi giao diện người dùng thông thường:

| Hạng mục | Chi tiết kỹ thuật |
|---|---|
| **Bật/tắt gọi ra nền tảng bên ngoài** | Biến môi trường `PROVIDER_EXECUTION_MODE`: `disabled` (khóa gọi ra, giao diện hiển thị trạng thái tạm khóa kèm nút *Kiểm tra lại trạng thái*), `synthetic` (môi trường cách ly kiểm thử), hoặc `live` (vận hành thực tế). |
| **Địa chỉ gọi lại OAuth tin cậy** | Biến `PUBLIC_BASE_URL` quyết định origin tin cậy cho toàn bộ Callback URL. Giao diện không cho phép người dùng tự sửa origin gọi lại để chống redirect forgery. |
| **Giao thức OAuth** | OAuth 2.0 Authorization Code + PKCE S256 (khi nền tảng hỗ trợ), OAuth 2.1 + Auto-DCR cho TikTok MCP, state chống CSRF có hạn ngắn, đổi mã và lưu token hoàn toàn phía máy chủ. |
| **Giao thức MCP** | Streamable HTTP / JSON-RPC 2.0 chỉ gọi các công cụ thuộc danh sách chỉ đọc được phép (read-only allowlist), hỗ trợ header `X-Pancake-Page-Access-Token` cho Pancake Chat MCP (`https://mcp.pancake.biz/mcp`) và `X-Api-Key` cho Pancake POS MCP (`https://mcp-pos.pancake.biz/mcp`). |
| **Lưu trữ bí mật** | Mã hóa AES-256-GCM theo phạm vi workspace (`workspace_id`), hỗ trợ xoay vòng (credential version) và thu hồi độc lập. |
| **Thu hồi quyền** | Ngắt kết nối trong North Start (`Quản lý kết nối → Cài đặt & Thu hồi`), đồng thời thu hồi token/ứng dụng tại cổng quản trị của nhà cung cấp. |
