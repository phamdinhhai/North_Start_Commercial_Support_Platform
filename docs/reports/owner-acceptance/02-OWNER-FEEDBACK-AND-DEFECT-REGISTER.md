# North Start — Sổ Ghi Nhận Phản Hồi & Lỗi Nghiệm Thu Của Owner (Owner Feedback & Defect Register)

> **Quy tắc vận hành sổ lỗi:**
> 1. Chỉ ghi nhận lỗi/phát hiện thực tế từ phiên trải nghiệm trực tiếp của Owner hoặc phiên UAT người thật — **không** mở chiến dịch viết lại diện rộng nếu chưa có phát hiện cụ thể.
> 2. **Ưu tiên số 1:** Lỗi quy trình nghiệp vụ, sai lệch số liệu thương mại, lỗi phân quyền/bảo mật và điểm nghẽn thao tác của nhân sự thực tế (ưu tiên cao hơn các chỉnh sửa thẩm mỹ đơn thuần).
> 3. **Bắt buộc Impeccable v4.13.16:** Mọi chỉnh sửa giao diện phát sinh từ sổ lỗi này BẮT BUỘC áp dụng skill **Impeccable v4.13.16** và bối cảnh thiết kế lâu dài tại `docs/design-system/IMPECCABLE-DESIGN-CONTEXT.md`.
> 4. **Đóng lỗi bằng bằng chứng exact-SHA:** Không đóng bất kỳ mục nào chỉ vì "đã sửa code" — bắt buộc có ảnh chụp/video kiểm chứng lại trên exact SHA mới và xác nhận từ Owner/QA độc lập.

---

## 1. Quy ước mức độ nghiêm trọng (Severity)

| Mức | Định nghĩa | Ảnh hưởng cổng nghiệm thu |
|---|---|---|
| **P0 — Blocker** | Sai lệch sự thật thương mại (doanh thu, tiền tệ, gộp sai định danh), lỗ hổng RBAC/rò rỉ dữ liệu, lỗi mất dữ liệu hoặc treo luồng chính không thể thao tác | **Chặn cứng L6 & mọi bước thí điểm** |
| **P1 — Major** | Luồng nghiệp vụ cốt lõi khó dùng, thiếu nút hành động, thông báo khó hiểu/rò rỉ mã kỹ thuật, lệch trạng thái giữa các màn hình | **Phải xử lý & kiểm thử lại trước khi ký `O-PILOT`** |
| **P2 — Minor** | Bất tiện nhỏ về bố cục, sắp xếp cột, bộ lọc phụ có cách đi vòng rõ ràng | Ghi nhận xử lý trong đợt tinh chỉnh kế tiếp |
| **P3 — Suggestion** | Đề xuất tính năng mới ngoài phạm vi hiện tại | Đưa vào backlog sau khi ổn định pilot |

---

## 2. Sổ ghi nhận hiện tại (Khởi tạo sạch tại Executable SHA `68112ed6e5eb563dca1c6ad4f85ffbd7c44a4d18`)

> Tệp dữ liệu cấu trúc song hành: `docs/reports/owner-acceptance/02-OWNER-FEEDBACK-AND-DEFECT-REGISTER.json`

| Mã lỗi | Phân hệ & Luồng | Hành vi kỳ vọng (Nghiệp vụ) | Hành vi quan sát được | Các bước tái hiện | Bằng chứng (Ảnh/Video) | Mức độ & Tác động | Nguyên nhân gốc, Hướng xử lý (Impeccable v4.13.16 nếu là UI) & Bằng chứng kiểm thử lại (Exact SHA) | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| *(Trống — chờ phiên trải nghiệm trực tiếp của Owner)* | — | — | — | — | — | — | — | `OPEN_FOR_OWNER_SESSION` |

---

## 3. Mẫu ghi nhận nhanh cho Owner khi gặp vấn đề

Khi gặp bất kỳ điểm chưa hài lòng nào trên `http://127.0.0.1:3590/v1/app/`, Owner chỉ cần cung cấp ngắn gọn:
1. **Đang dùng chân dung nào & màn hình nào** (VD: `preview-cskh` tại `/#/inbox`).
2. **Đang muốn làm việc gì** (Hành vi nghiệp vụ kỳ vọng).
3. **Thấy gì bị sai / khó dùng** (Hành vi quan sát được + ảnh chụp màn hình nếu có).
4. **Mức độ ưu tiên theo góc nhìn kinh doanh** (`P0` / `P1` / `P2` / `P3`).
