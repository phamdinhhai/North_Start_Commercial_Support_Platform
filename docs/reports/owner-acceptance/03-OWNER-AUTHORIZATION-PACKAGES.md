# North Start — Bộ Hồ Sơ Đề Xuất Phê Duyệt Có Phạm Vi Cho Owner (Tất Cả 17 Cổng Đang `HOLD`)

> **Tách biệt cấp độ (Tuyệt đối không đánh đồng):**
> 1. **Candidate Preview Preparation (ĐÃ SẴN SÀNG):** Bản xem trước cô lập tại `http://127.0.0.1:3590/v1/app/` trên dữ liệu giả lập (`68112ed6`, CI `50744648824` 4/4 `SUCCESS`).
> 2. **Formal Human UAT (`L6` — `PENDING`, cổng `O-PILOT`):** Phiên nghiệm thu 6 chân dung người thật (19 tác vụ) có giám sát độc lập; Playwright tự động KHÔNG thay thế được UAT người thật.
> 3. **Live Provider Qualification (`L5` — `HOLD`, cổng `O-CRED` → `O-PAN`, `O-META`, `O-TIK`, `O-MEDIA`):** Kết nối đọc giới hạn với 1 tài nguyên thật và đối chiếu nguồn gốc.
> 4. **Model Reasoning Qualification (`L5` — `HOLD`, cổng `O-AI`):** Chấm mù SME cho `EVAL-09` Track A (đã sẵn sàng không tốn phí) và chạy Track B với LLM hosted nếu Owner phê duyệt.
> 5. **Operational Promotion & Production (`NO-GO`, cổng `O-SYNC`, `O-ACTIONS`, `O-MAIN`, `O-PROMOTE`, `O-PROD`):** Khóa cứng cho tới khi L5 và L6 hoàn tất.

---

## Gói 1 — `O-CRED`: Đóng Sự Cố & Xác Nhận Lưu Ký Credential (Bắt buộc trước `O-PAN` & TikTok MCP)
- **Trạng thái hiện tại:** `HOLD` (`decision_ref: null`)
- **Phạm vi phê duyệt:** Xác nhận phía nhà cung cấp đã thu hồi/xoay vòng các khóa liên quan sự cố `CRED-2026-12-17-MCP-01`, đã rà soát nhật ký truy cập và phát hành khóa API trực tiếp mới lưu trong kho mã hóa HKDF+AES-256-GCM (`enc:v1:*`).
- **Hồ sơ chi tiết:** `docs/reports/business-depth-transformation/05-BOUNDED-LIVE-QUALIFICATION-PACKETS.md` (§0).
- **Ký quyết định:** Ghi `decision_ref` cho `O-CRED` trong `OWNER_DECISION_QUEUE.json`.

## Gói 2 — `O-PAN`: Kiểm Định Đọc Giới Hạn 1 Pancake Page (Packet 1)
- **Trạng thái hiện tại:** `HOLD` · Phụ thuộc: `O-CRED` đã đóng · Trạng thái offline: `FIXTURE_VERIFIED` (`0` request live)
- **Phạm vi cứng:** **1 Pancake Page** duy nhất · khung **<= 14 ngày ICT** · **<= 40 `GET`** · **<= 25 hội thoại** · **<= 300 tin nhắn** · **<= 10 MB** · **<= 4 req/s** · **concurrency = 1** · **0 tải media nhị phân** · **0 gửi tin / 0 bật lịch định kỳ**.
- **Lệnh sinh mẫu phiếu cấp phép JSON:** `node product/scripts/qualification/run-pancake-bounded-qualification.mjs --emit-grant-template`
- **Điều kiện dừng & Rollback:** Tự dừng tức thì khi gặp `HTTP 401/403/429`, lỗi API hoặc chạm trần ngân sách; rollback vô hiệu hóa kết nối staging, giữ nguyên nhật ký kiểm toán (`I-05`) và khôi phục snapshot staging DB.

## Gói 3 — `O-META`: Kiểm Định Đọc Giới Hạn 1 Tài Khoản Meta Ads (Packet 3)
- **Trạng thái hiện tại:** `HOLD` · Trạng thái offline: `FIXTURE_VERIFIED` (`0` request live)
- **Phạm vi cứng:** **1 tài khoản `act_<id>`** · **<= 7 ngày** theo múi giờ & tiền tệ gốc · **<= 30 `GET`** · **<= 15 MB** · **<= 100 chiến dịch** · **<= 250 dòng/ngày** · **<= 3 req/s** · **0 Lead Form PII** · **0 lệnh `POST`**.
- **Đối chiếu nguồn:** File CSV xuất từ Meta Ads Manager (khớp chính xác BigInt `1e-9` qua `native-export-reconciler.js`, giữ nguyên tách biệt `actionsByType`).
- **Lệnh sinh mẫu phiếu cấp phép JSON:** `node product/scripts/qualification/run-meta-bounded-qualification.mjs --emit-grant-template`

## Gói 4 — `O-TIK`: Kiểm Định Đọc Giới Hạn 1 Nhà Quảng Cáo TikTok (Packet 4A Direct / 4B MCP)
- **Trạng thái hiện tại:** `HOLD` · Trạng thái offline: `FIXTURE_VERIFIED` (`0` request live)
- **Phạm vi cứng:** **1 `advertiser_id`** · **<= 7 ngày** · **<= 25 `GET`** · **<= 15 MB** · **<= 100 chiến dịch** · **<= 200 dòng/ngày** · **<= 3 req/s** · tách bạch tuyến **Direct OAuth v1.3** vs **MCP** (tuyến MCP bắt buộc `O-CRED` đóng + chỉ cho phép `advertiser_info_get`, `campaign_get`, `report_integrated_get`; cấm tự động chuyển tuyến).
- **Lệnh sinh mẫu phiếu cấp phép JSON:** `node product/scripts/qualification/run-tiktok-bounded-qualification.mjs --emit-grant-template --route=direct-oauth` (hoặc `--route=mcp`).

## Gói 5 — `O-MEDIA`: Kiểm Định Tải Nhị Phân Media Có Thời Hạn (Packet 2 — Chạy Sau `O-PAN`)
- **Trạng thái hiện tại:** `HOLD` · Phụ thuộc tuần tự: có biên lai `--packet1-receipt` từ `O-PAN` · Trạng thái offline: `DRY_RUN_READY`
- **Phạm vi cứng:** **<= 10 tham chiếu media** từ đúng Page đã kiểm định ở Packet 1 (`image`, `audio`, `video`, `application/pdf` + 1 mẫu hết hạn/thu hồi) · **<= 15 `GET`** · **<= 5 MB/tệp** · **<= 25 MB tổng** · kiểm tra magic-bytes MIME + chống SSRF pinned-IP · **TTL tạm 24 giờ** + xóa cache khi rollback.
- **Lệnh sinh mẫu phiếu cấp phép JSON:** `node product/scripts/qualification/run-media-bounded-qualification.mjs --emit-grant-template`

## Gói 6 — `O-AI`: Đánh Giá Suy Luận Mô Hình Blinded (`EVAL-09` Track A Đã Sẵn Sàng · Track B Chờ Duyệt)
- **Trạng thái hiện tại:** `HOLD` (`$0` chi phí hosted đã phát sinh)
- **Gói chấm mù Track A đã xuất sẵn (0 đồng):**
  - Tệp dành cho Chuyên gia nghiệp vụ (SME) chấm độc lập thang `0–3` (**30 tình huống unseen**, đã xóa sạch `providerId`/`modelId`/`generationMode`/`latencyMs`): `docs/reports/owner-acceptance/04-EVAL09-TRACK-A-BLINDED-SME-PACKET.json`.
  - Khóa giải mã niêm phong (CHỈ mở sau khi khóa toàn bộ điểm SME): `docs/reports/owner-acceptance/04B-EVAL09-SEALED-UNBLINDING-KEY.json`.
- **Phạm vi phê duyệt Track B (nếu muốn so sánh mù với LLM hosted):** Chỉ định rõ `(provider, official HTTPS endpoint, immutable modelId)`, chính sách dữ liệu **`synthetic_only_zero_retention`** (0 PII thật, không huấn luyện), trần chi phí **`<= $5.00 / lần chạy`**, **`<= 250 request`**, lưu log tối đa **`<= 30 ngày`**, giữ cứng nguyên tắc nháp `I-03`/`I-04`/`I-08`/`I-09`.
- **Hồ sơ chi tiết:** `docs/reports/pilot-readiness/07-AI-EVALUATION-AUDIT-AND-BLINDED-PROTOCOL.md`.

## Gói 7 — `O-PILOT`: Phiên Nghiệm Thu Người Thật Chính Thức 6 Chân Dung (`L6`)
- **Trạng thái hiện tại:** `HOLD` (`PENDING_HUMAN_EXECUTION`)
- **Phạm vi phê duyệt:** Chỉ định 6 người tham gia thật (Admin, Manager, Sales, Marketing, CSKH, Viewer) + 1 giám sát viên độc lập thực hiện 19 tác vụ trên bản xem trước cô lập `http://127.0.0.1:3590/v1/app/`.
- **Ngưỡng đạt đóng băng:** `TCR >= 90%` tự hoàn thành · `100%` 7 tác vụ an toàn trọng yếu · `<= 1` bước quay lui/tác vụ · `0` lỗi ngữ nghĩa/cụt đường · `100%` chính xác nghiệp vụ · `SUS >= 75` · `SEQ >= 5.5/7` · `0` lỗi P0/P1 chưa xử lý.
- **Hồ sơ chi tiết:** `docs/reports/pilot-readiness/03-CANDIDATE-UAT-MANIFEST-AND-5-USER-SCRIPT.md` · `docs/reports/pilot-readiness/05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json`.

---

## Các Cổng Vận Hành & Production Còn Lại (10 Cổng — Giữ Nguyên `HOLD` / `NO-GO`)
`O-EXTRA`, `O-SYNC`, `O-REPAIR`, `O-ACTIONS`, `O-FIN`, `O-FUL`, `O-CLEANUP`, `O-MAIN`, `O-PROMOTE`, `O-PROD` giữ nguyên trạng thái **`HOLD` (`decision_ref: null`)** trong `docs/program/OWNER_DECISION_QUEUE.json`. Production duy trì **`NO-GO`**.
