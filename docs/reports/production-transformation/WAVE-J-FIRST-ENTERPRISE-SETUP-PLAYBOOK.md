# NORTH START — SỔ TAY VẬN HÀNH DOANH NGHIỆP ĐẦU TIÊN (WAVE J PLAYBOOK)

> Áp dụng cho doanh nghiệp đầu tiên (`Công ty cổ phần Losa247` / triển khai nội bộ HTTPS) trên nền tảng North Start sau Wave J.

---

## 1. Quy trình sao lưu & nâng cấp an toàn (Bảo toàn 100% dữ liệu Losa247)

**Tuyệt đối không chạy `docker compose down -v` trên môi trường đang có dữ liệu doanh nghiệp.**

1. **Sao lưu cơ sở dữ liệu trước mọi lần nâng cấp:**
   ```powershell
   docker exec ns-prod-qual-pg sh -lc 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /backups/losa247-pre-upgrade-$(date +%Y%m%d-%H%M%S).dump'
   ```
2. **Xây dựng image bất biến theo đúng commit SHA:**
   ```powershell
   $SHA = git rev-parse HEAD
   docker build --build-arg APP_BUILD_SHA=$SHA -f product/infra/production/Dockerfile -t north-start-api:wave-j .
   ```
3. **Chạy migration tăng dần (không phá hủy dữ liệu) và khởi động lại API + Worker:**
   ```powershell
   $env:NORTH_START_IMAGE = 'north-start-api:wave-j'
   docker compose --env-file product/infra/production/qualification/.runtime-qual/.env.qual -f product/infra/production/qualification/docker-compose.qualification.yml run --rm --no-deps qual-migrate
   docker compose --env-file product/infra/production/qualification/.runtime-qual/.env.qual -f product/infra/production/qualification/docker-compose.qualification.yml up -d --no-deps qual-api qual-worker
   ```
4. **Kiểm tra sức khỏe sau nâng cấp:**
   - Truy cập `https://app.qual.localhost:3595/v1/app/`
   - Kiểm tra `GET /v1/auth/session` khớp đúng `runtime.buildSha`
   - Kiểm tra dữ liệu kết nối Meta Ads, TikTok Ads, Pancake của `Công ty cổ phần Losa247` còn nguyên vẹn và sync dài > 60 giây không còn báo `LEASE_EXPIRED`.

---

## 2. Cấu hình doanh nghiệp & 8 nhóm vai trò nghiệp vụ (Không tạo canonical role mới)

Truy cập **Cài đặt → Thành viên & Tổ chức** (`#/settings?tab=members`):

1. **Tạo cơ cấu tổ chức:** Tạo Chi nhánh → Phòng ban → Đội nhóm (ví dụ: `Chi nhánh Hà Nội` → `Phòng Kinh doanh`, `Phòng Marketing`, `Phòng CSKH`).
2. **Thiết lập chức danh & chính sách mời:**
   - Bật **Giới hạn tên miền email** (ví dụ: `losa247.vn`) nếu muốn chỉ cho phép mời nhân sự dùng email doanh nghiệp.
   - Gán phòng ban, chức danh và quản lý trực tiếp cho từng nhân sự (hệ thống tự chặn vòng lặp báo cáo).
3. **Gán gói quyền chức năng & tùy chỉnh từng quyền (tab Ma trận phân quyền & Ủy quyền):**
   - `workspace_admin` (trần `admin`): Quản trị viên hệ thống.
   - `sales_manager` (trần `manager`): Trưởng phòng Kinh doanh (duyệt chiết khấu vượt trần, xem tải nhóm, thu hồi Lead).
   - `sales_rep` (trần `sales`): Chuyên viên Kinh doanh (chăm sóc Lead được phân công, tạo báo giá/đơn hàng).
   - `marketing_manager` (trần `manager`): Quản lý Marketing & Ads (xem & tối ưu Ads, bị chặn duyệt chiết khấu và đối soát sao kê).
   - `ops_manager` (trần `manager`): Quản lý Vận hành & CSKH (điều phối SLA, quy trình tự động hóa).
   - `cskh_agent` (trần `sales`): Chuyên viên CSKH (hội thoại, phiếu hỗ trợ, consent; bị chặn tạo báo giá/đơn).
   - `finance_reviewer` (trần `admin`): Kế toán đối soát (chỉ đối soát sao kê & đọc sổ doanh thu; bị chặn quản trị IAM, kill-switch và sửa CRM).
   - `executive_viewer` (trần `viewer`): Lãnh đạo chỉ đọc báo cáo & hỏi Trợ lý AI.
   - Dùng nút **`+Cấp` / `Chặn`** ngay trên từng dòng năng lực để tinh chỉnh cho từng cá nhân (từ chối tường minh luôn ưu tiên; cấp bổ sung không bao giờ vượt trần vai trò chuẩn ADR-006).
4. **Kiểm soát phiên & tạm khóa nhân sự:**
   - Dùng nút **Tạm khóa** trên danh sách nhân sự để lập tức thu hồi toàn bộ phiên đăng nhập (`browser_session`) và chặn truy cập API/UI mà không mất dữ liệu lịch sử.
   - Khi nhân sự nghỉ việc, dùng **Bàn giao & Thu hồi** để chuyển toàn bộ Lead mở, công việc, phiếu CSKH sang người kế nhiệm trong một giao dịch duy nhất.

---

## 3. Vận hành Trung tâm Điều phối (Command Center) & RACI

Mở tab **Trung tâm Điều phối & RACI**:
- Chuyển phạm vi giữa **Việc của tôi / Đội nhóm / Phòng ban / Toàn doanh nghiệp**.
- Theo dõi danh sách công việc mở, SLA sắp quá hạn, phiếu CSKH, yêu cầu phê duyệt và đề xuất AI chờ duyệt.
- Tạo quy tắc RACI theo từng quy trình (`lead_intake`, `lead_to_order`, `post_sale_service`) kèm thời hạn SLA và cấp leo thang.

---

## 4. Xoay khóa mật mã HKDF & Chuyển đổi Email doanh nghiệp (Trước `O-PROMOTE`)

1. **Xoay khóa HKDF không mất dữ liệu lịch sử (ADR-009 / Wave J):**
   - Chuyển từ `CONTENT_DIGEST_MASTER_KEY_BASE64` sang `CONTENT_DIGEST_MASTER_KEYS_JSON`:
     ```json
     {
       "activeKid": "hkdf-v2",
       "keys": [
         { "kid": "hkdf-v1", "secretBase64": "<khóa-v1-cũ-giữ-lại-để-xác-minh>" },
         { "kid": "hkdf-v2", "secretBase64": "<khóa-v2-mới-32-byte-base64>" }
       ]
     }
     ```
   - Mọi bản ghi mới được ký bằng `hkdf-v2`, trong khi 100% biên nhận lịch sử ký bằng `hkdf-v1` tiếp tục xác minh hợp lệ.
2. **Email doanh nghiệp thật (thay Mailpit):**
   - Trong Keycloak Admin Console (`Realm Settings → Email`), cấu hình máy chủ SMTP doanh nghiệp thật (STARTTLS/SSL, xác thực tài khoản gửi thư có SPF/DKIM/DMARC). Mailpit chỉ dành cho Qualification.
3. **Triển khai nội bộ / mạng riêng (Private/Internal Topology):**
   - Sử dụng `product/infra/production/docker-compose.production.yml` với chứng chỉ nội bộ hoặc reverse proxy mạng riêng; không bắt buộc phơi bày công khai ra Internet nếu doanh nghiệp chỉ vận hành qua VPN/LAN nội bộ.

---

## 5. Checklist nghiệm thu Human UAT 6 vai trò (Chờ `O-PILOT`)

1. **Workspace Admin:** Tạo phòng ban, giới hạn domain email, mời nhân sự, cấu hình override quyền, tạm khóa & mở khóa lại tài khoản.
2. **Commercial Manager:** Duyệt chiết khấu vượt trần, xem Command Center cấp phòng ban, thiết lập RACI và đánh giá tải nhân sự.
3. **Sales:** Nhận Lead, tạo báo giá theo danh mục, ghi nhận thanh toán, hỏi Trợ lý AI nhiều lượt và tải lại trang xác nhận lịch sử hội thoại giữ nguyên.
4. **Marketing:** Xem báo cáo Meta/TikTok Ads theo tiền tệ gốc, tạo sáng kiến tối ưu, xác nhận bị chặn 403 khi thử truy cập chức năng Kế toán/Chiết khấu.
5. **Customer Service (CSKH):** Xử lý hội thoại Inbox, mở phiếu CSKH, ghi nhận Opt-out và xác nhận hệ thống chặn chào bán thêm.
6. **Read-only Viewer:** Xem Tổng quan, Doanh thu, hỏi Trợ lý AI tra cứu chính sách và xác nhận không thể chỉnh sửa dữ liệu thương mại.
