# NORTH START — WAVE J OWNER DECISION QUEUE (TRACK B & TRACK C)

> **Trạng thái hiện tại của toàn bộ 17 Owner Gates:** `17/17 HOLD`
>
> **Quyết định phát hành Production:** `NO-GO` (chờ phê duyệt rõ ràng từng cổng dưới đây)
>
> **Nguyên tắc an toàn bắt buộc:** Không dán token, khóa bí mật hoặc mật khẩu vào khung chat. Mọi chứng thực kết nối được nhập trực tiếp qua trình duyệt vào kho mã hóa AES-256-GCM hoặc biến môi trường bảo mật.

---

## Tổng hợp 9 quyết định cần Owner phê duyệt (chỉ mở từng cổng khi sẵn sàng)

| Cổng | Phạm vi & Tài nguyên mục tiêu | Ngân sách / Giới hạn | Điều kiện dừng (Stop Condition) | Phục hồi / Rollback | Trạng thái |
|---|---|---|---|---|---|
| **`O-CRED`** | Kiểm tra lưu ký chứng thực (AES-256-GCM keyring), tách biệt mật khẩu môi trường Qualification vs Production, xoay khóa HKDF `CONTENT_DIGEST_MASTER_KEYS_JSON` (`hkdf-v1` → `hkdf-v2`). | 0 yêu cầu live; chỉ xoay khóa & đối soát lưu ký. | Mọi lỗi giải mã hoặc lộ khóa ra log → dừng ngay. | Giữ khóa cũ trong `keys[]` để xác minh 100% digest lịch sử. | **HOLD** |
| **`O-PAN`** | Nghiệm thu đọc dữ liệu Pancake có giới hạn (1 Page được chọn trong `Công ty cổ phần Losa247`), cửa sổ lịch sử 30–365 ngày qua REST API (không ghi ngược, không kích hoạt lịch tự động). | Tối đa 500 request, 50 MB metadata JSON, hết hạn sau 24 giờ. | HTTP 401/403 (thu hồi token), 429 liên tục > 5 lần, hoặc sai lệch nguồn > 1%. | Chạy `pg_dump` trước nghiệm thu; tạm dừng connection ngay nếu bất thường. | **HOLD** |
| **`O-META`** | Nghiệm thu đọc dữ liệu Meta Ads (1 Ad Account đại diện trong 7 tài khoản đã kết nối của Losa247), đối chiếu chiến dịch/nhóm/mẫu quảng cáo & chi tiêu theo đơn vị tiền tệ gốc. | Tối đa 300 request, 25 MB JSON, hết hạn sau 24 giờ. | Sai lệch chi tiêu > 0.5% so với Meta Ads Manager hoặc lỗi token. | Giữ nguyên snapshot cũ; xóa job lỗi không ảnh hưởng sổ doanh thu. | **HOLD** |
| **`O-TIK`** | Nghiệm thu đọc dữ liệu TikTok Ads (1 Advertiser đại diện trong 8 tài khoản đã kết nối của Losa247), kiểm tra ổn định với cơ chế gia hạn lease heartbeat (180s TTL + renew 60s) vừa vá ở Wave J. | Tối đa 400 request, 30 MB JSON, hết hạn sau 24 giờ. | `LEASE_EXPIRED` tái diễn hoặc vượt quá giới hạn rate-limit TikTok. | Dừng sync job; bảo toàn toàn bộ observation đã nhập. | **HOLD** |
| **`O-MEDIA`** | Nghiệm thu tải nhị phân media Pancake (avatar, ảnh, audio, video, tài liệu) **chỉ sau khi** `O-PAN` đối soát xong tham chiếu media. | Tối đa 50 tệp mẫu, tổng dung lượng ≤ 100 MB, hết hạn sau 24 giờ. | Phát hiện MIME không hợp lệ, lỗi quyền truy cập hoặc vượt dung lượng. | Thu hồi quyền truy cập media (`/v1/media/:id/revoke`) và giữ metadata gốc. | **HOLD** |
| **`O-SYNC`** | Phê duyệt kích hoạt lịch đồng bộ định kỳ (recurring schedule) trên `ns-prod-qual-worker` cho các kết nối đã nghiệm thu. | Chu kỳ tối thiểu 15 phút / kết nối; có kill-switch dừng khẩn cấp. | 3 lần lỗi liên tiếp hoặc `REAUTHORIZATION_REQUIRED` → tự động pause. | Tắt schedule từng kết nối mà không mất dữ liệu lịch sử & checkpoint. | **HOLD** |
| **`O-AI`** | Phê duyệt chạy **EVAL-09 Track B** (đánh giá mô hình LLM có phí / hosted provider trên tập 30 ca mù & tập holdout đã ẩn danh — không gửi PII khách hàng thật ra ngoài). | Chỉ định rõ: Provider, Model ID, trần chi phí (VD: ≤ \$5 USD), tối đa 200 lượt gọi, chính sách zero-retention. | Vượt ngân sách, rò rỉ dữ liệu ngoài phạm vi, hoặc bất kỳ vi phạm I-03/I-09 nào. | Giữ `MODEL_PROVIDER_MODE=disabled` mặc định; bật kill-switch AI tức thì. | **HOLD** |
| **`O-PILOT`** | Phê duyệt mở phiên **Human UAT chính thức với 6 vai trò nghiệp vụ** (Quản trị viên, Quản lý Thương mại, Kinh doanh, Marketing, CSKH, Lãnh đạo chỉ đọc) theo thang điểm đã đóng băng. | Thời lượng 3–5 ngày làm việc trên môi trường riêng biệt. | Tỷ lệ hoàn thành < 85% hoặc bất kỳ lỗi P0 an toàn/phân quyền nào. | Ghi nhận vào Sổ phản hồi & sửa đúng SHA trước khi mở lại UAT. | **HOLD** |
| **`O-PROMOTE`** | Phê duyệt cắt chuyển sang hạ tầng Production HTTPS/TLS thật (tên miền thật, SMTP doanh nghiệp thật thay Mailpit, Keycloak realm production không còn `localhost`, backup định kỳ & diễn tập DR). | Chỉ kích hoạt sau khi `O-CRED`, `O-PILOT` và các cổng tích hợp mục tiêu đạt PASS. | Thiếu SMTP thật, thiếu sao lưu ngoài máy chủ, hoặc chưa hoàn tất diễn tập phục hồi. | Giữ nguyên nhánh `main` và môi trường ổn định cũ; rollback bằng tag image bất biến. | **HOLD** |

---

## Trạng thái riêng biệt (Không gộp chung)

1. **Kỹ thuật & Runtime nội bộ (L0–L4 + Wave J):** Đạt chuẩn ứng viên kỹ thuật trên exact-SHA (Local Production Qualification 12/12 PASS; chờ xác nhận cuối từ Hosted CI 4/4 sau khi đẩy nhánh và Independent QA PASS).
2. **Dữ liệu thật (Live Provider Qualification):** `HOLD` chờ `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-SYNC` (ngoại trừ các thao tác do chính Owner trực tiếp thực hiện trên workspace `Công ty cổ phần Losa247`).
3. **Chất lượng trí tuệ AI (AI Quality Qualification):**
   - Track A (offline deterministic + E5/mMARCO semantic sidecar): đã hoàn tất & xuất hồ sơ ẩn danh cho SME chấm điểm độc lập.
   - Track B (hosted LLM): `HOLD` chờ `O-AI` (\$0 chi phí phát sinh).
4. **Nghiệm thu người dùng (Human UAT 6 vai trò):** `PENDING` chờ `O-PILOT`.
5. **Phát hành Production:** `NO-GO` chờ hoàn tất các cổng trên và `O-PROMOTE`.
