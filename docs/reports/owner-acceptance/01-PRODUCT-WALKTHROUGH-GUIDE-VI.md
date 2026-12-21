# North Start — Hướng Dẫn Trải Nghiệm & Nghiệm Thu 16 Phân Hệ Sản Phẩm (Dành Cho Owner)

> **Bản dựng nghiệm thu:** Executable SHA `68112ed6e5eb563dca1c6ad4f85ffbd7c44a4d18` · Governance HEAD `403226ba8655e02464a5c8e7c78cdf52235030d7` · Schema `102`
> **Môi trường xem trước cô lập:** `http://127.0.0.1:3590/v1/app/` · DB riêng `north_start_owner_preview` (`127.0.0.1:55514`)
> **Nhãn dữ liệu:** Toàn bộ bản ghi trong bản xem trước là **Dữ liệu giả lập (SYNTHETIC)** — không gọi API nền tảng thật (`O-PAN`/`O-META`/`O-TIK` `HOLD`), không tải media ngoài (`O-MEDIA` `HOLD`), không tiêu tốn chi phí AI trực tuyến (`O-AI` `HOLD`, `$0`), không gửi tin nhắn ra ngoài (`O-ACTIONS` `HOLD`).

---

## Cách đăng nhập & chuyển đổi 6 chân dung nghiệp vụ (không cần thao tác kỹ thuật)

1. Mở trình duyệt tới **`http://127.0.0.1:3590/v1/app/`** → hệ thống tự chuyển tới màn hình chọn chân dung (`http://127.0.0.1:3591`).
2. Chọn 1 trong 6 chân dung nghiệp vụ (ánh xạ đúng 4 vai trò RBAC chuẩn, không tạo vai trò mới):
   - **`preview-admin`** (`admin`) — Quản trị viên không gian làm việc
   - **`preview-manager`** (`manager`) — Quản lý thương mại & SLA
   - **`preview-sales`** (`sales`) — Nhân viên Kinh doanh 1 (Trần Minh Đức) *(kèm `preview-sales-2` để kiểm chứng tách quyền Sales)*
   - **`preview-marketing`** (`manager`) — Chuyên viên Marketing & Quảng cáo
   - **`preview-cskh`** (`sales`) — Chuyên viên Chăm sóc Khách hàng & Hộp thư đa kênh
   - **`preview-viewer`** (`viewer`) — Người xem chỉ đọc
3. Để đổi chân dung: bấm avatar góc trên phải → **Đăng xuất** → đăng nhập lại và chọn chân dung khác.

---

## Hướng dẫn trải nghiệm chi tiết 16 phân hệ (100% thao tác trên giao diện)

### 1. Tổng quan (`/`) — Overview
- **Mục đích thương mại:** Bảng điều khiển tức thì về phễu kinh doanh, công việc cần xử lý, độ phủ nguồn dữ liệu và tình trạng doanh thu đối soát.
- **Chân dung nên thử:** `preview-manager`, `preview-sales`, `preview-viewer`.
- **Dữ liệu mẫu nổi bật:** 5 Lead, 4 cơ hội (`63.000.000 VND` tổng dự kiến), doanh thu đã đối soát `12.500.000 VND` tách biệt khoản chờ đối soát `6.500.000 VND`, 4 nguồn kết nối giả lập.
- **Kịch bản nghiệm thu:** Kiểm tra KPI khớp số liệu thực khi bấm điều hướng sang Lead / Pipeline / Doanh thu; với `preview-viewer` xác nhận không có lỗi đỏ hay lỗi `403`.
- **Giới hạn đã biết:** Không tự cộng doanh thu dự kiến vào doanh thu thực thu; các nguồn live vẫn đang ở trạng thái giả lập cho tới khi ký L5.

### 2. Hộp thư đa kênh (`/#/inbox`) — Omnichannel Inbox
- **Mục đích thương mại:** Tập trung hội thoại đa trang (Pancake/TikTok/Facebook), theo dõi hạn phản hồi SLA và liên kết sang Hồ sơ Khách hàng 360 mà không tự gửi tin ra ngoài.
- **Chân dung nên thử:** `preview-cskh`, `preview-sales`, `preview-manager`.
- **Dữ liệu mẫu nổi bật:**
  - `Nguyễn Minh Quân` (`IELTS Master Hà Nội`) — **32 tin nhắn** lịch sử liên tục + **ảnh PNG lộ trình** & **file PDF đề cương** tải thật qua `/v1/media/:id/stream` (cache giả lập nội bộ).
  - `Nguyễn Minh Quân` (`IELTS Master TP.HCM`) — kiểm chứng **nhãn phân biệt trùng tên khác Trang** (không tự gộp khách hàng `I-06`).
  - `Khách hàng chưa rõ tên` — kiểm chứng hiển thị thân thiện thay cho mã `conversationId` thô.
  - `Trần Thu Hà` — hội thoại hỗ trợ thuần túy (**0 Lead** giả mạo).
  - Tab **Theo dõi phản hồi**: 3 nghĩa vụ SLA (`Quá hạn`, `Đang theo dõi`, `Đã đóng`).
- **Thao tác UI:** Mở hội thoại 32 tin → bấm **Tải tin nhắn cũ hơn** → mở tệp đính kèm → bấm **Nguồn** để xem đối chiếu provenance → mở **Ghi chú nội bộ** & **Gợi ý AI cho hội thoại này** → chuyển sang tab **Theo dõi phản hồi**.
- **Giới hạn đã biết:** Nút gửi tin ra ngoài bị khóa cứng (`Chỉ đọc · Gửi tin bị khóa`) theo `O-ACTIONS HOLD`.

### 3. Khách hàng 360 (`/#/customers`) — Customer 360
- **Mục đích thương mại:** Hồ sơ hợp nhất toàn diện khách hàng (tách biệt với Lead `I-01`), dòng thời gian tương tác, báo giá/đơn hàng, hỗ trợ sau bán, quyền riêng tư và hàng đợi rà soát định danh.
- **Chân dung nên thử:** `preview-sales`, `preview-cskh`, `preview-manager`, `preview-viewer`.
- **Dữ liệu mẫu nổi bật:** 6 khách hàng (`Nguyễn Minh Quân` có cờ **Tái mua**, 2 cơ hội, 1 đơn đã thanh toán, 1 phiếu hỗ trợ đang mở; `Võ Khánh Linh` có **ứng viên trùng SĐT** trong mục **Rà soát định danh**; `Đặng Thùy Dương` đã gắn cờ từ chối nhận tin tiếp thị).
- **Thao tác UI:** Tìm `Nguyễn Minh Quân` → kiểm tra thanh `Tiến độ bán hàng` nằm ngay đầu hồ sơ → duyệt các tab `Tổng quan`, `Báo giá & Đơn`, `Hỗ trợ sau bán`, `Triển khai & Tái mua`, `Quyền riêng tư` → mở **Rà soát định danh** ở danh bạ để xem đề xuất trùng SĐT của `Võ Khánh Linh`.
- **Giới hạn đã biết:** Không tự động gộp khách hàng trùng SĐT/tên (`I-06`); khách chưa có Deal sẽ không hiển thị thanh tiến độ bán hàng giả.

### 4. Quản lý Khách tiềm năng (`/#/leads`) — Lead Management
- **Mục đích thương mại:** Tiếp nhận, lọc, tìm kiếm và theo dõi chi tiết từng hồ sơ Lead độc lập với Customer.
- **Chân dung nên thử:** `preview-sales`, `preview-sales-2` (kiểm chứng tách quyền Sales — mỗi Sales chỉ thấy Lead mình phụ trách), `preview-manager`.
- **Dữ liệu mẫu nổi bật:** 5 Lead (`Nguyễn Minh Quân — IELTS 8.0`, `Lê Hoàng Nam — JLPT N2`, `Công ty TNHH Minh Quang — Gói B2B`, `Trần Thu Hà — Gia hạn & Hỗ trợ`, và `Phạm Quang Khải` đang ở Kho Lead chung).
- **Thao tác UI:** Mở chi tiết `Nguyễn Minh Quân — IELTS 8.0` → xem lịch sử liên hệ **Zalo cá nhân** & lịch hẹn test đầu vào → thử ghi nhận thêm một lượt liên hệ mới → bật/dừng chăm sóc tự động (Nurture).
- **Giới hạn đã biết:** Các lượt liên hệ Zalo cá nhân là tự khai báo (`manual_declared`), không tự đồng bộ nội dung chat Zalo cá nhân.

### 5. Tiến độ bán hàng (`/#/pipeline`) — Sales Pipeline
- **Mục đích thương mại:** Quản lý cơ hội kinh doanh theo từng giai đoạn (Kanban & Danh sách), kiểm soát trường bắt buộc khi chuyển giai đoạn và tách biệt dự báo với doanh thu thực thu.
- **Chân dung nên thử:** `preview-sales`, `preview-manager`, `preview-viewer`.
- **Dữ liệu mẫu nổi bật:** 4 cơ hội trải trên 4 giai đoạn (`Tiếp nhận mới`, `Đủ điều kiện tư vấn`, `Đã gửi đề xuất`, `Chốt thành công`) đều hiển thị tên khách hàng thật (không còn mã `#shortId`).
- **Thao tác UI:** Chuyển đổi giữa **Kanban** và **Danh sách** → mở `Khóa Luyện Thi JLPT N2 — Lê Hoàng Nam` → chuyển sang giai đoạn `Đủ điều kiện tư vấn` → kiểm tra ràng buộc trường `expected_budget` khi chuyển từ `Đã gửi đề xuất` sang `Chốt thành công`.

### 6. Thực thi Bán hàng & Công việc hàng ngày (`/#/tasks`) — Sales Execution & Daily Work Center
- **Mục đích thương mại:** Danh sách việc ưu tiên trong ngày của từng Sales/CSKH (quá hạn, hôm nay, sắp tới), kết hợp tóm tắt ưu tiên đầu ngày từ AI.
- **Chân dung nên thử:** `preview-sales`, `preview-sales-2`, `preview-cskh`.
- **Dữ liệu mẫu nổi bật:** Công việc **quá hạn 4 giờ** (`Gửi bảng giá JLPT N2 — Lê Hoàng Nam`) cho `preview-sales` và công việc sắp tới (`Theo dõi duyệt chiết khấu 10% — Minh Quang`) cho `preview-sales-2`.
- **Thao tác UI:** Lọc tab Quá hạn / Hôm nay → hoàn thành hoặc dời lịch công việc → chạy **Tóm tắt ưu tiên ngày (AI)**.

### 7. Điều hành & SLA (`/#/operations`) — Operations & SLA
- **Mục đích thương mại:** Trung tâm điều phối dành cho Quản lý: duyệt ngoại lệ chiết khấu (SoD), xử lý ngoại lệ vận hành, sơ loại ứng viên thành Lead, quản lý Kho Lead chung và quy trình phê duyệt nhiều bước.
- **Chân dung nên thử:** `preview-manager`, `preview-admin`, `preview-sales` (nhận Lead từ Kho chung).
- **Dữ liệu mẫu nổi bật:**
  - Tab **Phê duyệt nghiệp vụ**: Yêu cầu chiết khấu **10% (> hạn mức 5%)** cho gói B2B Công ty Minh Quang do `Sales 2` gửi lên (chờ `preview-manager` phê duyệt).
  - Tab **Ngoại lệ vận hành**: 2 ngoại lệ (`Quá hạn SLA Lê Hoàng Nam`, `Bàn giao B2B Minh Quang`).
  - Tab **Sơ loại, Kho Lead chung & Quy trình**: 2 ứng viên chờ xác nhận thành Lead, 1 Lead (`Phạm Quang Khải`) đang ở **Kho Lead chung** sẵn sàng nhận, và 1 quy trình `WF-B2B-DISCOUNT-REVIEW` đang chạy.
- **Thao tác UI:** Đăng nhập `preview-manager` → duyệt/từ chối yêu cầu chiết khấu 10% → nâng hạng 1 ứng viên thành Lead → đăng nhập `preview-sales` nhận Lead từ Kho chung.

### 8. Danh mục Sản phẩm & Dịch vụ (`/#/products`) — Product Catalog
- **Mục đích thương mại:** Quản lý bảng giá chuẩn và làm nguồn dữ liệu duy nhất cho Báo giá & Đơn hàng.
- **Chân dung nên thử:** `preview-admin`, `preview-manager`.
- **Dữ liệu mẫu nổi bật:** 4 sản phẩm (`IELTS-800`, `IELTS-FND`, `JLPT-N2`, `CRM-B2B-25`).
- **Thao tác UI:** Xem danh sách, thêm mới hoặc cập nhật giá 1 sản phẩm và xem lịch sử giá.

### 9. Quảng cáo & Chiến dịch (`/#/ads`) — Marketing & Ads Intelligence (3 Tab Chuẩn SaaS)
- **Mục đích thương mại:** Theo dõi hiệu suất đa nền tảng tách tiền tệ gốc, drill-down 3 cấp, phân tích Creative/Video và quản lý hàng đợi tối ưu & nhật ký thí nghiệm.
- **Chân dung nên thử:** `preview-marketing`, `preview-manager`, `preview-admin`.
- **Dữ liệu mẫu nổi bật:** Meta Ads (`VND`: `IELTS Intensive Q4 2026` CTR cao + `IELTS Retargeting` CTR thấp `0.51%`, đủ 3 cấp Chiến dịch → Nhóm QC → Quảng cáo) & TikTok Ads (`USD`: `CRM SaaS B2B Q4`, 3 cấp), 2 mẫu Creative (có thumbnail cache nội bộ cho `Video Lộ Trình IELTS 8.0`), 1 Chiến dịch tổng hợp & 1 Thí nghiệm tối ưu.
- **Thao tác UI:**
  - **Tab 1 — Hiệu suất Quảng cáo:** Bấm `Xem Nhóm QC` → `Xem Quảng cáo` kiểm chứng drill-down + breadcrumb; tách biệt thẻ tổng tiền `VND` vs `USD`.
  - **Tab 2 — Nội dung quảng cáo:** Lọc/sắp xếp Creative theo Chi tiêu/CTR; xác nhận thông báo không suy diễn nhân quả.
  - **Tab 3 — Tối ưu & Thí nghiệm:** Kiểm tra Hàng đợi tối ưu (`Cần xử lý: 1`, `Cơ hội mở rộng: 2`), bấm **Lập thí nghiệm** để điền sẵn vào form, chạy **Trợ lý Phân tích Quảng cáo**.
- **Giới hạn đã biết:** Chỉ phân tích và ghi nhận thí nghiệm nội bộ; không tự bật/tắt quảng cáo hay tăng ngân sách trên Meta/TikTok (`O-ACTIONS HOLD`).

### 10. Doanh thu, Thanh toán & Quy bổ (`/#/intelligence` & `/#/reports`) — Revenue & Attribution
- **Mục đích thương mại:** Tách bạch rạch ròi **Doanh thu đã đối soát sao kê** với **Tổng đơn hàng** và **Khoản khách mới báo miệng**, đồng thời hiển thị quy bổ First-Touch / Last-Touch.
- **Chân dung nên thử:** `preview-manager`, `preview-admin`, `preview-sales`, `preview-viewer`.
- **Dữ liệu mẫu nổi bật:** Tổng đơn `27.500.000 VND`, **Doanh thu xác thực `12.500.000 VND`** (`Nguyễn Minh Quân` đã đối soát sao kê), khoản chưa đối soát **`6.500.000 VND`** (`Lê Hoàng Nam`).
- **Thao tác UI:** Kiểm tra thẻ tổng doanh thu kỳ theo tiền tệ `VND`; thử tạo Báo giá chiết khấu `10%` bằng `preview-sales` để thấy hệ thống chặn cứng `403` yêu cầu Quản lý phê duyệt trước.

### 11. Chăm sóc Sau bán, Triển khai & Giữ chân (`/#/customers` → Tab `Hỗ trợ sau bán`, `Triển khai & Tái mua`, `Quyền riêng tư`) — Customer Success
- **Mục đích thương mại:** Quản lý phiếu hỗ trợ, lộ trình bàn giao sau mua, kiểm soát lịch tái mua/gia hạn và tự động chặn tiếp thị khi khách có khiếu nại mở hoặc từ chối nhận tin.
- **Chân dung nên thử:** `preview-cskh`, `preview-manager`.
- **Dữ liệu mẫu nổi bật:** Trên hồ sơ `Nguyễn Minh Quân`, phiếu hỗ trợ đổi lịch đang mở **tự động tạm chặn** lịch chăm sóc bán thêm (`TỰ ĐỘNG TẠM CHẶN`); trên `Đặng Thùy Dương`, quyền riêng tư đang ở trạng thái **Đã từ chối nhận tin tiếp thị**.
- **Thao tác UI:** Mở hồ sơ `Nguyễn Minh Quân` → vào tab `Hỗ trợ sau bán` ghi nhận phản hồi/đóng phiếu → kiểm tra trạng thái `Triển khai & Tái mua` → kiểm tra tab `Quyền riêng tư` trên `Đặng Thùy Dương`.

### 12. Trung tâm AI & Đội ngũ Trợ lý (`/#/ai-center`) — AI Workspace & Workforce
- **Mục đích thương mại:** Hỏi đáp ngữ cảnh thương mại (Universal Copilot), duyệt đề xuất hành động AI, giám sát lịch sử chạy và quản trị cấu hình mô hình minh bạch.
- **Chân dung nên thử:** `preview-admin`, `preview-manager`, `preview-sales`, `preview-viewer`.
- **Dữ liệu mẫu nổi bật:** 2 đề xuất AI chờ duyệt (`Rà soát hồ sơ Lê Hoàng Nam quá hạn`, `Kiểm tra chiến dịch Retargeting CTR 0.51%`), 2 mục bộ nhớ 4 tầng, lịch chạy đội ngũ trợ lý.
- **Thao tác UI:** Đặt câu hỏi về chính sách học phí hoặc hạn mức chiết khấu trong **AI Workspace** → kiểm tra dẫn nguồn Kho tri thức → sang tab **Đề xuất chờ duyệt** phê duyệt hoặc từ chối → kiểm tra tab **Quản trị Model** xác nhận chế độ tất định an toàn (`$0` chi phí hosted).
- **Giới hạn đã biết:** Mô hình LLM trực tuyến đang tắt hoàn toàn (`O-AI HOLD`); chất lượng suy luận LLM chưa được đánh giá chính thức cho tới khi chạy chấm mù `EVAL-09`.

### 13. Studio Tự động hóa (`/#/operations` → Tab `Tự động hóa nội bộ có kiểm soát`) — Automation Studio
- **Mục đích thương mại:** Soạn quy tắc tự động hóa bằng tiếng Việt tự nhiên, chạy thử (dry-run) không tác động ngoài và có công tắc ngắt khẩn cấp (kill-switch).
- **Chân dung nên thử:** `preview-admin`, `preview-manager`.
- **Dữ liệu mẫu nổi bật:** 2 bản nháp tự động hóa (`Cảnh báo quá hạn SLA 30 phút`, `Nhắc việc quá hạn 4 giờ cho Sales`).
- **Thao tác UI:** Nhập mô tả quy tắc mới bằng tiếng Việt → bấm chạy thử (dry-run) → thử nhập yêu cầu cấm (VD: *"tự động gửi tin nhắn Facebook đòi tiền"*) để xác nhận hệ thống từ chối an toàn.

### 14. Kho Tri Thức (`/#/knowledge`) — Knowledge Base
- **Mục đích thương mại:** Nguồn sự thật chính thức duy nhất được AI dẫn nguồn; tách biệt rõ bản đã duyệt, bản nháp và tài liệu loại trừ khỏi AI.
- **Chân dung nên thử:** `preview-admin`, `preview-manager`, `preview-sales`.
- **Dữ liệu mẫu nổi bật:** 2 tài liệu **Đã duyệt** (Học phí 2026, Hạn mức chiết khấu 5%), 1 tài liệu **Bản nháp** (Ưu đãi 20% — AI không được dẫn), 1 tài liệu **Loại trừ khỏi AI** (Bảng lương nội bộ).
- **Thao tác UI:** Tạo mới 1 tài liệu nháp (kiểm chứng `Mã tài liệu` & `Tham chiếu nguồn` gọn trong mục tùy chọn mở rộng) → phê duyệt tài liệu bằng `preview-admin`.

### 15. Trung tâm Tích hợp (`/#/integrations`) — Integration Center
- **Mục đích thương mại:** Quản lý kết nối theo từng nền tảng & tài nguyên, xem đa tuyến thu thập, kiểm soát lịch đồng bộ và đề xuất bù dữ liệu.
- **Chân dung nên thử:** `preview-admin`.
- **Dữ liệu mẫu nổi bật:** 2 Pancake Pages, 1 Meta Ad Account, 1 TikTok Advertiser (tất cả gắn nhãn giả lập), 1 đề xuất đối soát bù dữ liệu ngày `2026-12-19` chờ duyệt.
- **Giới hạn đã biết:** Mọi đồng bộ thật và lịch định kỳ đều đang khóa (`O-PAN`, `O-META`, `O-TIK`, `O-SYNC` `HOLD`).

### 16. Cài đặt & Quản trị (`/#/settings`) — Settings & Governance
- **Mục đích thương mại:** Quản trị nhân sự, phân quyền theo tài nguyên (Page/Tài khoản), xem trước tác động khi nhân sự nghỉ việc (offboarding) và cấu hình trường tùy biến CRM.
- **Chân dung nên thử:** `preview-admin`.
- **Dữ liệu mẫu nổi bật:** Nhân sự CSKH đang được phân phạm vi `pg-preview-hn-01`; đủ 7 tài khoản nghiệm thu ánh xạ đúng 4 vai trò RBAC.
- **Thao tác UI:** Vào tab **Nhân sự & Phân quyền** → gán phạm vi tài nguyên → bấm **Xem trước tác động nghỉ việc (Offboarding)** cho 1 nhân sự để thấy danh sách Lead/hội thoại cần bàn giao → kiểm tra tab cấu hình Pipeline & trường tùy biến.
