# Hướng dẫn kết nối nền tảng (Integration Connection Guide)

Tài liệu này hướng dẫn Quản trị viên không gian làm việc (Workspace Admin) và Quản trị hạ tầng (Platform Operator) cách chuẩn bị, kích hoạt và vận hành các kết nối nền tảng bên ngoài trong **North Start** theo mô hình chỉ đọc, an toàn và minh bạch.

---

## 1. Nguyên tắc kết nối an toàn

- **Chỉ đọc theo mặc định (Read-Only):** North Start chỉ đọc dữ liệu báo cáo quảng cáo, biểu mẫu lead, hội thoại và ngữ cảnh đơn hàng. Hệ thống không tự động gửi tin nhắn, không chỉnh sửa chiến dịch quảng cáo và không ghi đè dữ liệu ngược về nền tảng nguồn.
- **Tách biệt không gian làm việc:** Mọi bí mật truy cập (Client Secret, Access Token, API Key) đều được mã hóa trên máy chủ theo từng không gian làm việc (AES-256-GCM), không bao giờ hiển thị lại trên trình duyệt và không lưu vào `localStorage`/`sessionStorage`.
- **Ngắt kết nối an toàn:** Khi thu hồi hoặc ngắt kết nối, North Start dừng thu thập dữ liệu mới nhưng **giữ nguyên toàn bộ lịch sử khách hàng, hội thoại và CRM đã đồng bộ**.

---

## 2. Hướng dẫn theo từng nền tảng ưu tiên

### 2.1 Meta Ads & Meta Lead Forms

- **Tài khoản cần có:** Quyền quản trị Tài khoản quảng cáo (Ad Account) hoặc Trang Facebook trong Meta Business Manager.
- **Cách kết nối khuyến nghị (Đăng nhập bằng Meta):**
  1. Tạo hoặc mở ứng dụng tại [Meta for Developers](https://developers.facebook.com/apps/).
  2. Sao chép **URL gọi lại (Callback URL)** chỉ đọc từ North Start và dán vào mục *Valid OAuth Redirect URIs* của Meta App.
  3. Nhập **App ID (Client ID)** và **App Secret (Client Secret)** một lần trong trình hướng dẫn kết nối (hoặc mục *Quản lý ứng dụng OAuth (Quản trị)*).
  4. Nhấn **Tiếp tục với Meta**, cấp quyền đọc (`ads_read` cho Meta Ads; `leads_retrieval`, `pages_read_engagement` cho Meta Lead Forms), chọn tài khoản/trang và bắt đầu đồng bộ.
- **Cách kết nối khác (không cần tạo ứng dụng OAuth):** Dùng **Meta System User Token** từ Meta Business Settings hoặc dịch vụ **Meta Ads Remote MCP** chính thức (`https://mcp.facebook.com/ads`).

### 2.2 TikTok Ads

- **Tài khoản cần có:** Tài khoản TikTok for Business có quyền đọc Advertiser mục tiêu.
- **Cách kết nối khuyến nghị:** Chọn **TikTok Ads** và nhấn **Kết nối TikTok Ads**. North Start kết nối tới dịch vụ chính thức của TikTok (`https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer`) với cơ chế đăng ký tự động (OAuth 2.1 + Dynamic Client Registration / Auto-DCR) nên không cần tạo ứng dụng thủ công.
- **Cách kết nối khác:** Nhập trực tiếp **TikTok MCP Bearer Token** (chỉ đọc) hoặc cấu hình ứng dụng doanh nghiệp TikTok Marketing API tại [TikTok for Business Portal](https://business-api.tiktok.com/portal/apps).

### 2.3 Google Ads

- **Tài khoản cần có:** Tài khoản Google Ads (Customer ID 10 chữ số) hoặc tài khoản quản lý MCC cùng **Google Ads Developer Token** (mức Basic/Standard).
- **Cách kết nối khuyến nghị (Đăng nhập bằng Google):**
  1. Tạo OAuth 2.0 Client trong Google Cloud Console và bật Google Ads API.
  2. Sao chép **URL gọi lại** chỉ đọc từ North Start vào *Authorized redirect URIs*.
  3. Lưu **Client ID**, **Client Secret** (và tùy chọn lưu sẵn **Developer Token**) trong bước thiết lập.
  4. Nhấn **Tiếp tục với Google Ads**, chọn tài khoản cần đồng bộ và chạy lượt đồng bộ đầu tiên.
- **Cách kết nối khác:**
  - **Service Account** (dành cho hạ tầng doanh nghiệp nội bộ).
  - **Google Ads MCP (Self-hosted Sidecar):** Google không cung cấp Remote MCP công khai cho Google Ads; tổ chức cần tự triển khai sidecar FastMCP qua HTTPS nội bộ được phê duyệt, sau đó nhập URL và Bearer Token chỉ đọc.

### 2.4 Pancake Chat & Pancake POS

- **Không cần tạo ứng dụng OAuth.**
- **Pancake Chat (Page Access Token — khuyến nghị):**
  1. Mở trang quản trị [Pancake](https://pancake.vn/) hoặc [Pancake Developers](https://developer.pancake.biz/) để lấy **Page Access Token** (hoặc Account Token có quyền đọc danh sách Trang).
  2. Dán mã truy cập vào bước **1. Kết nối**, nhấn khám phá danh sách Trang (nếu dùng Account Token) hoặc nhập **Page ID**.
  3. Nhấn **Kiểm tra kết nối** để xác minh quyền chỉ đọc và bắt đầu đồng bộ hội thoại vào **Hộp thư đa kênh**.
- **Pancake POS:** Nhập **Shop ID** và **POS API Key** từ cửa hàng Pancake POS để đưa ngữ cảnh đơn hàng vào **Khách hàng 360** (không tự động ghi nhận doanh thu xác thực từ dữ liệu POS thô).
- **Cách kết nối khác:** Dịch vụ Remote MCP chính thức của Pancake Chat (`https://mcp.pancake.vn/mcp`) và Pancake POS (`https://mcp-pos.pancake.biz/mcp` dùng header `X-Api-Key`).

### 2.5 Các nền tảng mở rộng

- **Zalo Official Account (Zalo OA):** Cần OA đã xác thực doanh nghiệp và kích hoạt API hội thoại trên [Zalo Developers](https://developers.zalo.me/apps). Hỗ trợ đăng nhập OAuth (PKCE) hoặc nhập OA Access Token dự phòng.
- **Zalo cá nhân (Giới hạn chính sách):** Zalo không cung cấp API chính thức cho tài khoản cá nhân. Chỉ sử dụng khi có phê duyệt ngoại lệ rủi ro và chạy **Local Companion** trên máy trạm được cấp phép; máy chủ North Start không lưu mật khẩu cá nhân.
- **HubSpot CRM (Tùy chọn · Hoãn):** North Start là hệ thống CRM gốc và vận hành đầy đủ Lead, Khách hàng 360, Pipeline mà không cần HubSpot. Chỉ dùng HubSpot Private App Token hoặc OAuth khi cần di trú/đối chiếu dữ liệu từ HubSpot.

---

## 3. Dành cho Quản trị hạ tầng (Chi tiết kỹ thuật & Vận hành)

Phần này chứa các tham số vận hành và giao thức kỹ thuật được ẩn khỏi giao diện người dùng thông thường:

| Hạng mục | Chi tiết kỹ thuật |
|---|---|
| **Bật/tắt gọi ra nền tảng bên ngoài** | Biến môi trường `PROVIDER_EXECUTION_MODE`: `disabled` (khóa gọi ra, giao diện hiển thị trạng thái tạm khóa nhẹ nhàng), `synthetic` (môi trường cách ly kiểm thử), hoặc `live` (vận hành thực tế). |
| **Địa chỉ gọi lại OAuth tin cậy** | Biến `PUBLIC_BASE_URL` quyết định origin tin cậy cho toàn bộ Callback URL. Giao diện không cho phép người dùng tự sửa origin gọi lại để chống redirect forgery. |
| **Giao thức OAuth** | OAuth 2.0 Authorization Code + PKCE S256 (khi nền tảng hỗ trợ), state chống CSRF có hạn ngắn, đổi mã và lưu token hoàn toàn phía máy chủ. |
| **Giao thức MCP** | Streamable HTTP / JSON-RPC 2.0 chỉ gọi các công cụ thuộc danh sách chỉ đọc được phép (read-only allowlist) và kiểm tra allowlist tên miền máy chủ MCP. |
| **Lưu trữ bí mật** | Mã hóa AES-256-GCM theo phạm vi workspace (`workspace_id`), hỗ trợ xoay vòng (credential version) và thu hồi độc lập. |
| **Thu hồi quyền** | Ngắt kết nối trong North Start (`Quản lý kết nối → Cài đặt & Thu hồi`), đồng thời thu hồi token/ứng dụng tại cổng quản trị của nhà cung cấp. |
