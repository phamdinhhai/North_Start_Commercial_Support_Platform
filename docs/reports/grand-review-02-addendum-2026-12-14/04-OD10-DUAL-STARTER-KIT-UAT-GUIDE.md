# OD-10 — Tài Liệu Chuẩn Bị UAT & Pilot Adoption Cho Cả 2 Starter Kits (General Sales & Education/Telesales)

- **Ngày lập:** 2026-12-14 ICT · **Phạm vi phê duyệt:** Owner đã chốt triển khai chuẩn bị cho **CẢ HAI Starter Kits** (`General Sales` và `Education/Telesales`) trong 2 workspace sạch tách biệt.
- **Guardrails bắt buộc (giữ nguyên 100%):**
  - **KHÔNG** tạo tài khoản người dùng thật, **KHÔNG** gửi lời mời Keycloak, **KHÔNG** nhập dữ liệu khách hàng thật trước khi Owner điền đủ chi tiết tại Mục 3.
  - **KHÔNG** tái sử dụng workspace tổng hợp `acceptance-general-9d39aa63` (có `1,252` WorkItem trùng đang giữ `OD-03`) hay `acceptance-education-9d39aa63` làm pilot thật.
  - Chính sách SLA/Distribution (`OD-05`) **KHÔNG** tự động kế thừa sang workspace mới; mặc định tắt tự động hóa/SLA chưa phê duyệt cho đến khi có phê duyệt `OD-05` riêng cho tên workspace mới.
  - **Native CRM độc lập hoàn toàn với live provider (`OD-04` = `0/17` HOLD) và AI trả phí (`OD-06` = DISABLED).**

---

## 1. Kiến trúc 2 Workspace Sạch Đề Xuất (Chưa Tạo — Chờ Owner Xác Nhận Tên)

| Thuộc tính | Cohort 1 — General Sales | Cohort 2 — Education / Telesales |
|---|---|---|
| **Tên Workspace đề xuất** | `pilot-sales-2026q4` | `pilot-edu-2026q4` |
| **Starter Kit Profile** | `general_sales` (Bán hàng phổ thông) | `education_telesales` (Giáo dục / Tư vấn tuyển sinh) |
| **Thuật ngữ & Pipeline mặc định** | Pipeline bán hàng chuẩn (Tiếp nhận → Tư vấn → Báo giá → Chốt đơn) | Pipeline giáo dục (`L0..L8` trình bày, lớp/khóa học, chi nhánh/cơ sở, học thử) |
| **Danh mục mẫu** | Sản phẩm / gói dịch vụ bán hàng (giá VND/USD tách biệt, lịch sử giá bất biến) | Khóa học / chương trình đào tạo (`KAIWA`, `JLPT`, `IELTS`, học phí + lịch sử giá bất biến) |
| **Tính năng W1 khả dụng** | Khách hàng 360 → Đơn hàng trực tiếp (`W1-1`), Dòng sản phẩm & snapshot giá (`W1-2`), Báo giá theo phiên bản (`W1-3`) | Học viên 360 → Ghi danh trực tiếp / Đơn hàng chi tiết / Báo giá học phí theo phiên bản |

---

## 2. Kịch Bản UAT Tiếng Việt Theo Vai Trò (Áp Dụng Cho Cả 2 Starter Kits)

| Vai trò RBAC | Mapping Persona | Kịch bản thao tác UAT chuẩn (UI-only) | Kết quả kỳ vọng |
|---|---|---|---|
| **`admin`** | Chủ doanh nghiệp / Quản trị hệ thống | 1. Đăng nhập Keycloak OIDC, chuyển workspace.<br>2. Rà soát Cấu hình doanh nghiệp, Danh mục sản phẩm/khóa học, sửa giá để kiểm tra Lịch sử giá bất biến.<br>3. Rà soát Trung tâm tích hợp (xác nhận live provider ở trạng thái tắt an toàn). | Hiển thị đúng cấu hình từng Starter Kit; sửa giá sinh revision mới không làm thay đổi đơn/báo giá cũ; không gọi outbound live. |
| **`manager`** | Quản lý Sales / Quản lý CSKH | 1. Mở Bảng điều khiển Quản lý & Công việc hằng ngày.<br>2. Tiếp nhận Lead mới, phân giao cho Sales, theo dõi handoff.<br>3. Đối soát chứng từ thanh toán (`corroborate`) cho đơn hàng và kiểm tra Báo cáo doanh thu xác minh. | Chỉ chứng từ đã đối soát mới tính vào doanh thu xác minh; đơn chưa đối soát giữ `UNKNOWN`; phân quyền đúng workspace. |
| **`sales`** | Nhân viên Sales / Tư vấn viên / CSKH | 1. Tìm kiếm Khách hàng bằng tên tiếng Việt có/không dấu (`đ/Đ`), SĐT (`0xx`/`84xx`), email.<br>2. Xử lý Lead được giao, tạo Deal và chuyển bước pipeline.<br>3. Từ **Khách hàng 360** → bấm **"Đơn hàng & Báo giá"** tạo Đơn hàng trực tiếp (`W1-1/W1-2`) hoặc Báo giá nháp → Phát hành → Chấp thuận → Chuyển đơn (`W1-3`).<br>4. Ghi nhận chứng từ thu tiền (`claimed`). | Chỉ nhìn thấy Khách hàng/Deal/Đơn thuộc phạm vi phụ trách (không thấy dữ liệu Sales khác); không tạo Lead giả khi mua trực tiếp; lịch sử giá hiển thị chỉ-đọc. |
| **`viewer`** | Quan sát viên / Lãnh đạo xem báo cáo | 1. Truy cập Khách hàng, Danh mục (xem lịch sử giá chỉ-đọc), Báo cáo.<br>2. Thử truy cập/bấm thao tác tạo mới hoặc sửa đổi. | Xem được dữ liệu đọc hợp lệ; mọi nút tạo/sửa/đối soát đều ẩn và API trả `403 FORBIDDEN`. |

### Mẫu Phiếu Phản Hồi UAT Nhanh (Cho Từng Người Tham Gia)
- **Người thực hiện & Vai trò:** `[Họ tên — admin/manager/sales/viewer — General/Education]`
- **Tác vụ hoàn thành / thất bại:** `[Ghi mã kịch bản]`
- **Thời gian thao tác thực tế (giây) & điểm vướng UI/nghiệp vụ:** `[Ghi cụ thể]`
- **Mức độ sẵn sàng cho vận hành hằng ngày (1–5) & góp ý ưu tiên:** `[Điểm + nhận xét]`

---

## 3. Bộ Chỉ Số Đo Lường Khớp Cặp 5 Ngày Baseline vs 5 Ngày Sau (G9)

> **Quy tắc trung thực:** Thiếu dữ liệu phải ghi **`UNKNOWN`** hoặc **`NOT_MEASURED`** (tuyệt đối không thay bằng `0`, không lấy kết quả fixture làm bằng chứng adoption).

| Chỉ số | Định nghĩa & Mẫu số | 5 ngày Baseline | 5 ngày Pilot |
|---|---|---|---|
| Thời gian tiếp nhận → nhận xử lý Lead (`p50`/`p90`) | `accepted_at - created_at` trên tổng Lead hợp lệ | `NOT_MEASURED` | `NOT_MEASURED` |
| Thời gian phản hồi đầu tiên bởi nhân sự (`p50`/`p90`) | `first_human_reply - intake_at` trong lịch làm việc | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ quá hạn / leo thang | Số Lead/WorkItem quá ngưỡng / tổng số mở | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ hoàn thành công việc hằng ngày | WorkItem hoàn thành có bằng chứng / tổng WorkItem đến hạn | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ tìm kiếm khách hàng thành công | Lượt tìm đúng khách (tiếng Việt/SĐT/email) / tổng lượt tìm | `NOT_MEASURED` | `NOT_MEASURED` |
| Chất lượng bàn giao (Handoff) | Số handoff đủ ngữ cảnh / tổng handoff Manager→Sales | `NOT_MEASURED` | `NOT_MEASURED` |
| Độ khớp đối soát đơn hàng & thu tiền | Đơn có chứng từ đối soát khớp / tổng đơn phát sinh | `NOT_MEASURED` | `NOT_MEASURED` |
| Thời gian hoàn thành tác vụ chính (time-on-task) | Đo trung vị thao tác tạo đơn, cập nhật pipeline, tìm khách | `NOT_MEASURED` | `NOT_MEASURED` |

### 3.1 Bộ Chỉ Số UAT Cho AI & Tự Động Hóa (Bổ Sung H1 — Giữ Trung Thực `NOT_MEASURED` / `UNKNOWN`)

> **Quy tắc trung thực:** Kết quả offline `EVAL-01` (`140` tình huống giả lập) là cổng kỹ thuật, **KHÔNG** thay thế đo lường người dùng thật. Mọi chỉ số dưới đây giữ nguyên `NOT_MEASURED` cho tới khi cohort `OD-10` vận hành.

| Chỉ số AI & Automation | Định nghĩa & Mẫu số | 5 ngày Baseline | 5 ngày Pilot |
|---|---|---|---|
| Tỷ lệ bản nháp AI Copilot hữu ích (`AIX-01`) | Lượt Sales chấp nhận hoặc chỉnh sửa nhẹ / tổng lượt gọi Copilot | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ trích dẫn đúng tài liệu KB đã duyệt (`KB-01`) | Bản nháp trích đúng tài liệu hiệu lực (0 rò rỉ bản nháp/hết hạn) / tổng lượt trích dẫn | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ kiềm chế (abstention) khi thiếu tri thức | Lượt trả `NO_SUPPORTED_KNOWLEDGE` đúng ngữ cảnh / tổng câu hỏi ngoài phạm vi KB | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ sử dụng bản tóm tắt Quản lý (`AG-03`), Khách hàng 360 (`AG-04`) & Tri thức (`AG-09`) | Số phiên có hành động tiếp theo của người dùng sau khi xem tóm tắt / tổng lượt mở | `NOT_MEASURED` | `NOT_MEASURED` |
| Độ chính xác cảnh báo Tự động hóa (`AUT-01` / `AUT-T01..03`) | Cảnh báo / WorkItem thực sự cần xử lý (0 trùng lặp) / tổng WorkItem sinh từ Automation | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ phê duyệt & thực thi đề xuất AI (`AIP-05` / `AG-06` / `AUT-T03`) | Đề xuất được Manager duyệt & chuyển thành `PilotWorkItem` / tổng đề xuất sinh ra | `NOT_MEASURED` | `NOT_MEASURED` |
| Tỷ lệ khuyến nghị sai (false recommendations) | Số đề xuất bị từ chối vì sai ngữ cảnh / tổng đề xuất AI | `NOT_MEASURED` | `NOT_MEASURED` |
| Mức độ tin cậy của nhân sự & khả năng khôi phục quy trình (1–5) | Khảo sát sau 5 ngày Pilot trên cả 2 Starter Kits + tỷ lệ xử lý thành công khi gặp lỗi/409 | `NOT_MEASURED` | `NOT_MEASURED` |

### 3.2 Kịch Bản Hướng Dẫn AI Center, Embedded AI & Khôi Phục Quy Trình (Bổ Sung H2 — §12)
- **Sales / Tư vấn viên (`AG-06` Embedded + Copilot):**
  1. Mở **Trung tâm công việc (`#/tasks`)** → bấm **"Tạo tóm tắt chăm sóc"** trong thẻ `SalesDailyIntelligenceCard` → kiểm tra danh sách Lead chưa có việc theo dõi/quá hạn và mã chạy bền vững (`runId`).
  2. Mở hồ sơ Lead → chạy **AI Sales Copilot**, kiểm tra nguồn trích dẫn KB đã duyệt và thử gửi bản hiệu chỉnh (xác nhận không làm đổi trạng thái Lead).
- **Manager / Admin (`AI Center` + `AUT-T03` Review & Recovery):**
  1. Mở **Trung tâm AI (`#/ai-center`)** → kiểm tra Danh mục Agent (`AG-03`, `AG-04`, `AG-06`, `AG-09`) và trạng thái model (`DETERMINISTIC_RULES` / `MODEL_PROVIDER_MODE=disabled`).
  2. Mở tab **Hộp thư duyệt đề xuất** → Phê duyệt 1 đề xuất `AG-06` → bấm **"Tạo WorkItem chính thức"** → mở tab **Lịch sử chạy bền vững** kiểm tra dấu vết từng bước (`agent_step`).
  3. Diễn tập khôi phục: thử bấm duyệt lại trên phiên cũ (kiểm tra cảnh báo xung đột phiên bản `409` tự động tải lại) và xác nhận `Viewer` không thấy nút thao tác / nhận `403`.
- **Quy trình hỗ trợ & xử lý sự cố Pilot (Support & Incident Escalation):**
  - Mức 1 (Hướng dẫn thao tác / lỗi phân quyền): Liên hệ Support Owner của workspace; kiểm tra vai trò Keycloak và lịch sử kiểm toán `audit_record`.
  - Mức 2 (Cảnh báo trùng lặp hoặc bất thường Automation): Bật ngay **Global Kill-Switch** tại **Điều hành & SLA → Tự động hóa** để tạm dừng phát hành cảnh báo mà không ảnh hưởng dữ liệu CRM.
  - Mức 3 (Sự cố runtime cục bộ): Chụp mã `buildSha` tại `/v1/auth/session` và `/health/readiness`; có sẵn bản release rollback bất biến `D:\ns-runtime\releases\307ab0e90738\`.

---

## 4. Phiếu Xác Nhận Chi Tiết Cohort Còn Thiếu Từ Owner (1 Lần Duy Nhất)

Để mở cohort người dùng thật cho `G9`, Owner chỉ cần chốt các thông tin cụ thể sau (không cần duyệt lại việc chọn 2 Starter Kits):
1. **Tên workspace chính thức:** General Sales = `[...]` · Education/Telesales = `[...]`
2. **Danh sách người tham gia & vai trò cụ thể** (email để mời qua Keycloak, không dùng tài khoản chung): `admin`, `manager`, `sales`, `viewer` cho từng workspace.
3. **Phạm vi dữ liệu thực được phép dùng & quy tắc tối giản PII:** Nguồn dữ liệu (nhập mới hay tập khách chọn lọc), thời hạn lưu trữ, người chịu trách nhiệm xóa/thu hồi sau pilot.
4. **Người phụ trách hỗ trợ (Support Owner)** & **Cửa sổ 5 ngày làm việc Baseline + 5 ngày làm việc After** (cùng lịch làm việc).
5. **Chính sách SLA/Distribution (`OD-05`):** Xác nhận giữ mặc định tắt trên 2 workspace mới, hoặc phê duyệt `OD-05` riêng nếu muốn bật `600/900s` cho tên workspace cụ thể.
