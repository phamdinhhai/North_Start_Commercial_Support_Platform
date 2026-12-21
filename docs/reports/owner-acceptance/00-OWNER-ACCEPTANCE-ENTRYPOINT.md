# NORTH START — CỔNG VÀO PHIÊN NGHIỆM THU SẢN PHẨM CỦA OWNER (SINGLE ENTRYPOINT)

> **Bản dựng kỹ thuật đã nghiệm thu L0–L4:** Executable SHA `68112ed6e5eb563dca1c6ad4f85ffbd7c44a4d18` · Governance HEAD `403226ba8655e02464a5c8e7c78cdf52235030d7` · Hosted CI [`50744648824`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50744648824) (**4/4 `SUCCESS`**) · Schema `102`
> **Trạng thái tách biệt:** Engineering `L0–L4 PASS` · Candidate Preview `READY` · Formal Human UAT `L6 PENDING` · Live Provider Qualification `L5 HOLD` · Model Reasoning `PENDING / O-AI HOLD` · **Production `NO-GO`**

---

## 1. Địa chỉ truy cập Bản Xem Trước Cô Lập (Persistent Isolated Owner Preview)

| Thành phần | Giá trị chính xác |
|---|---|
| **URL Ứng dụng (Trình duyệt)** | **`http://127.0.0.1:3590/v1/app/`** |
| **Cổng đăng nhập OIDC cục bộ** | `http://127.0.0.1:3591` (tự động chuyển hướng khi mở ứng dụng) |
| **Cơ sở dữ liệu cô lập (PG16)** | `north_start_owner_preview` @ `127.0.0.1:55514` (`owner-preview-68112ed6`) |
| **Môi trường bảo vệ (100% nguyên vẹn)** | Commercial Stable `:3000`, `north_start_op` `:55460`, AI Lab `:3100`, Owner UAT `:3500` / `north_start_owner_uat`, nhánh `main` |
| **Khóa an toàn đang bật** | `PROVIDER_EXECUTION_MODE=disabled` · `MODEL_PROVIDER_MODE=disabled` (`$0`) · `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false` · `WORKFLOW_AUTOMATION_WORKER_ENABLED=false` |

---

## 2. Lệnh Khởi động, Dừng, Khởi động lại & Đặt lại dữ liệu mẫu

Chạy từ thư mục `D:\AI-for-Enterprise\ns-unified-runtime-closure` trong PowerShell:

```powershell
# Kiểm tra trạng thái đang chạy
powershell -ExecutionPolicy Bypass -File product/scripts/preview/manage-owner-preview.ps1 -Action status

# Khởi động (giữ nguyên dữ liệu hiện có trong north_start_owner_preview)
powershell -ExecutionPolicy Bypass -File product/scripts/preview/manage-owner-preview.ps1 -Action start

# Khởi động lại
powershell -ExecutionPolicy Bypass -File product/scripts/preview/manage-owner-preview.ps1 -Action restart

# Đặt lại sạch toàn bộ dữ liệu mẫu giả lập về trạng thái ban đầu
powershell -ExecutionPolicy Bypass -File product/scripts/preview/manage-owner-preview.ps1 -Action reset

# Dừng hoàn toàn bản xem trước
powershell -ExecutionPolicy Bypass -File product/scripts/preview/manage-owner-preview.ps1 -Action stop
```

---

## 3. Quy trình Đăng nhập 6 Chân dung Nghiệp vụ (4 Vai trò RBAC Chuẩn)

1. Mở **`http://127.0.0.1:3590/v1/app/`** → bấm đăng nhập (hoặc tự động chuyển tới `http://127.0.0.1:3591`).
2. Chọn 1 chân dung trong danh sách rồi bấm **Tiếp tục đăng nhập**:

| Chân dung nghiệp vụ | Tài khoản đăng nhập | Vai trò RBAC gốc | Phạm vi kiểm thử trọng tâm |
|---|---|---|---|
| **Workspace Admin** | `preview-admin` | `admin` | Cài đặt, Nhân sự/Offboarding, Tích hợp, Kho tri thức, Toàn hệ thống |
| **Commercial Manager** | `preview-manager` | `manager` | Điều hành & SLA, Duyệt chiết khấu 10% (SoD), Ngoại lệ, Doanh thu |
| **Sales** | `preview-sales` *(và `preview-sales-2`)* | `sales` | Công việc ngày, Leads, Pipeline, Báo giá (bị chặn >5%), Kho Lead chung |
| **Marketing** | `preview-marketing` | `manager` | Quảng cáo 3 Tab (Meta VND / TikTok USD), Creative, Tối ưu & Quy bổ |
| **Customer Service (CSKH)** | `preview-cskh` | `sales` | Hộp thư đa kênh (32 tin + PNG/PDF + trùng tên), SLA, Hỗ trợ sau bán |
| **Read-Only Viewer** | `preview-viewer` | `viewer` | Kiểm chứng chỉ đọc toàn cảnh, `0` lỗi đỏ / `403`, mọi nút ghi đều khóa |

---

## 4. Hướng dẫn Trải nghiệm 16 Phân hệ (Tiếng Việt)

- Tài liệu đầy đủ cho từng phân hệ (mục đích, luồng thao tác 100% trên UI, chân dung, bản ghi mẫu, giới hạn & kịch bản):
  **`docs/reports/owner-acceptance/01-PRODUCT-WALKTHROUGH-GUIDE-VI.md`**

---

## 5. Chỉ mục Kịch bản Dữ liệu Mẫu Giả Lập (SYNTHETIC)

| Kịch bản | Màn hình & Chân dung | Bản ghi mẫu cần kiểm tra ngay |
|---|---|---|
| **SC-01 · Hộp thư đa trang & Media cache** | `/#/inbox` (`preview-cskh`) | `Nguyễn Minh Quân` (32 tin + ảnh PNG & PDF), `Nguyễn Minh Quân` Page HCM (nhãn chống trùng tên), `Khách hàng chưa rõ tên`, `Trần Thu Hà` (0 Lead), 3 SLA (`Quá hạn`/`Đang theo dõi`/`Đã đóng`) |
| **SC-02 · Định danh & Khách hàng 360** | `/#/customers` (`preview-sales`, `preview-cskh`) | `Nguyễn Minh Quân` (tái mua, phiếu hỗ trợ đang **tạm chặn** retention), `Võ Khánh Linh` (chờ rà soát trùng SĐT), `Đặng Thùy Dương` (đã từ chối nhận tin tiếp thị) |
| **SC-03 · Pipeline, Hạn mức 5% & Duyệt SoD** | `/#/pipeline` & `/#/operations` (`preview-sales` → `preview-manager`) | 4 cơ hội trên 4 giai đoạn; yêu cầu chiết khấu **10%** cho `Công ty TNHH Minh Quang` chờ `preview-manager` duyệt; thử tạo báo giá >5% không duyệt bị chặn `403` |
| **SC-04 · Sơ loại, Kho Lead & Công việc** | `/#/operations` & `/#/tasks` (`preview-manager` → `preview-sales`) | 2 ứng viên chờ nâng hạng, 1 Lead (`Phạm Quang Khải`) trong Kho chung sẵn sàng nhận, công việc quá hạn 4h của `Lê Hoàng Nam`, 2 ngoại lệ vận hành |
| **SC-05 · Quảng cáo 3 Tab & Creative** | `/#/ads` (`preview-marketing`) | Meta `VND` (`IELTS Intensive Q4` + `Retargeting CTR 0.51%`) & TikTok `USD` (`CRM SaaS B2B`) đủ 3 cấp drill-down, 2 Creative (có thumbnail cache nội bộ), Hàng đợi tối ưu & Trợ lý phân tích |
| **SC-06 · Doanh thu đối soát vs Chờ xác thực** | `/#/intelligence` (`preview-manager`) | Tổng đơn `27.500.000 VND`, **Doanh thu xác thực `12.500.000 VND`** tách riêng khoản mới báo **`6.500.000 VND`** |
| **SC-07 · AI, Kho Tri Thức & Tự động hóa** | `/#/ai-center`, `/#/knowledge`, `/#/operations` (`preview-admin`) | 2 đề xuất AI chờ duyệt, 4 tài liệu KB (2 đã duyệt / 1 nháp / 1 loại trừ AI), 2 bản nháp tự động hóa; kiểm chứng chặn yêu cầu tự gửi tin |
| **SC-08 · Chỉ đọc & Cô lập quyền** | Toàn app (`preview-viewer`, `preview-sales-2`) | `preview-viewer` 0 lỗi `403`, không có nút ghi; `preview-sales-2` không xem được hồ sơ của `preview-sales` |

---

## 6. Sổ Ghi Nhận Phản Hồi & Lỗi Nghiệm Thu

- **Bản đọc & hướng dẫn:** `docs/reports/owner-acceptance/02-OWNER-FEEDBACK-AND-DEFECT-REGISTER.md`
- **Bản cấu trúc JSON:** `docs/reports/owner-acceptance/02-OWNER-FEEDBACK-AND-DEFECT-REGISTER.json`
- Mọi sửa đổi giao diện phát sinh bắt buộc tuân thủ **Impeccable v4.13.16** (`docs/design-system/IMPECCABLE-DESIGN-CONTEXT.md`) và đóng lỗi bằng bằng chứng exact-SHA.

---

## 7. Hàng Đợi Quyết Định Có Thể Hành Động Của Owner (17/17 Gates `HOLD`)

- **Bộ gói phê duyệt chi tiết (`O-CRED`, `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`, `O-AI`, `O-PILOT`):** `docs/reports/owner-acceptance/03-OWNER-AUTHORIZATION-PACKAGES.md`
- **Gói chấm mù SME `EVAL-09` Track A (30 tình huống unseen, `$0` chi phí):** `docs/reports/owner-acceptance/04-EVAL09-TRACK-A-BLINDED-SME-PACKET.json` *(khóa giải mã niêm phong tại `04B-EVAL09-SEALED-UNBLINDING-KEY.json`)*
- **Hàng đợi chính thức 17 cổng:** `docs/program/OWNER_DECISION_QUEUE.json` (tất cả `HOLD`, `decision_ref: null`). **Production: `NO-GO`.**
