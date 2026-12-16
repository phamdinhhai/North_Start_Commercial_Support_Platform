# H0 Promotion Package, Runtime Isolation, H1 Integrated Acceptance & OD-06 Benchmark Decision Packet

- **Ngày lập:** 2026-12-15 ICT · **Phạm vi:** Post-H0 Continuation & H1 Integrated Commercial Intelligence (`candidate/gr02-trains-ad-batch3`, Draft PR #9).
- **Trạng thái cổng quản trị:**
  - `OD-02B` (Merge lên `main`): **HOLD** (PR #9, #8, #2 giữ nguyên `DRAFT`).
  - Promotion Migration `067` lên `north_start_op`: **CHƯA THỰC THI** — chờ Owner phê duyệt chính thức gói Promotion tại Mục 2.
  - `OD-03` (Sửa 1,252 WorkItem trùng lịch sử), `OD-04` (`0/17` live providers), `OD-06` (External LLM), `OD-07-W2`, `OD-08`, `OD-09` (`Production NO-GO`), HubSpot (`DEFERRED`): **GIỮ NGUYÊN HOLD**.

---

## 1. P0 — Cách Ly Runtime Độc Lập Khỏi Development Worktree (Đã Hoàn Thành & Xác Thực Live)

### Nguyên nhân gốc trước đó
API runtime `307ab0e` chạy trực tiếp trong worktree phát triển `D:\AI-for-Enterprise\ns-integrated-candidate`. Khi nhánh phát triển thêm migration `067`, hàm `loadMigrations()` đọc động thư mục `product/migrations` và khiến `/health/readiness` báo `migrations: not_ready` dù `north_start_op` đang hoàn toàn khớp baseline `307ab0e` (`65` migrations, head `066`).

### Giải pháp kiến trúc bất biến đã triển khai
1. **Runtime Live Hiện Tại (Baseline `307ab0e` — Không đụng DB vận hành):**
   - Đã đóng gói bản phát hành bất biến tại `D:\ns-runtime\releases\307ab0e90738\` gồm: `product/dist`, `frontend/dist`, `product/migrations` (đúng `65` file trích xuất bằng `git archive 307ab0e`), `.runtime-local/runtime.env`.
   - Khởi động lại API (`:3000`) và `sync-worker.js` từ release bất biến.
   - **Xác thực trực tiếp:** `GET http://127.0.0.1:3000/health/readiness` trả **`200 OK`** (`store: postgres durable`, `migrations: ok`), `GET /v1/auth/session` báo đúng `sha: 307ab0e90738`, `providerExecutionMode: disabled`, `modelProviderMode: disabled`.
2. **Đóng gói bất biến trong pipeline build cho H0/H1 trở đi:**
   - `product/scripts/write-build-identity.mjs` sao chép toàn bộ migrations của commit vào `dist/migrations/`, tạo `dist/migrations-manifest.json` (SHA-256 từng file) và ghi `migrationsCount`, `migrationHead`, `migrationsManifestSha256` vào `dist/build-identity.json`.
   - `product/src/infra/postgres/migrator.ts` (`resolveMigrationsDir()`) ưu tiên `NORTH_START_MIGRATIONS_DIR` -> `dist/migrations/` (khi có `dist/migrations-manifest.json`) -> `DEFAULT_MIGRATIONS_DIR`, loại bỏ vĩnh viễn sự phụ thuộc vào source worktree khi vận hành.

---

## 2. Gói Quyết Định Promote H0/H1 (Migration `067`) Lên Local Operational Runtime

| Hạng mục kiểm định | Bằng chứng & Điều kiện | Trạng thái |
|---|---|---|
| **H0 Verified Anchor** | `6e55a38a33524895723487f90638141a2901ae04` — Hosted CI Push `49465864078` (4/4 PASS) + PR #9 `49465869996` (4/4 PASS) | **PASS** |
| **H1 Successor Candidate** | Commit mới nhất trên `candidate/gr02-trains-ad-batch3` (cập nhật Draft PR #9, Hosted CI 4/4 PASS) | **ĐANG XÁC THỰC CI** |
| **Migration `067` Compatibility** | `067_ai_budget_and_automation_action_index` chỉ tạo mới 2 bảng additive (`ai_model_budget_reservation`, `workflow_governed_action_state`) + index GIN `kb_chunk`; không sửa/xóa bảng cũ | **ADDITIVE / SAFE** |
| **Restore & Table Coverage** | `npm run test:backup` kiểm tra 100% bảng mới (`RESTORE_TABLES`) + disposable PG16 restore rehearsal trong CI (`pg-integration`) | **PASS** |
| **Rollback Plan** | Bản sao lưu `D:\ns-backups\od02c-20261214\` + chụp `pg_dump` mới ngay trước promote; bản release bất biến `D:\ns-runtime\releases\307ab0e90738\` sẵn sàng trỏ ngược tức thì kèm `067.down.sql` nếu cần | **READY** |
| **Capacity Preflight** | Ổ `C:` `~40 GB` trống, ổ `D:` `~25 GB` trống; `ns-op-pg-55460` & `ns-op-kc-keycloak-1` healthy | **PASS** |
| **Phê duyệt Owner** | Cần Owner xác nhận `APPROVE PROMOTE H1 -> LOCAL RUNTIME (067)` trước khi chạy `migrate` lên `north_start_op` | **AWAITING OWNER** |

---

## 3. Tóm Tắt Nghiệm Thu H1 Integrated Commercial Intelligence

1. **`AIP-04` Commercial Tool/Skill Registry:** 7 tool định kiểu (`R0_READ` / `R1_PROPOSAL`) bọc trực tiếp dịch vụ hiện hữu (`PilotLoopService`, `NativeCrmService`, `RevenueContinuityService`, `WorkflowAutomationService`, `KnowledgeService`) với kiểm tra RBAC thời điểm thực thi, cấm ghi đè `workspaceId`/`tenantId`/`role`, allowlist tham số, giới hạn timeout (`504`) và dung lượng đầu ra.
2. **3 Hành trình Agent hoàn chỉnh (Backend + UI + Chromium/PG16 E2E + Negative RBAC):**
   - **`AG-03/08` Manager Operations Copilot:** `POST /v1/copilot/manager-brief` + `ManagerOpsCopilotCard.tsx` trên Operations Center (Admin/Manager; Sales/Viewer nhận `403`).
   - **`AG-04/05` Customer Intelligence Agent:** `POST /v1/copilot/customer-intelligence` + `CustomerIntelligenceSection.tsx` trong hộp thoại Khách hàng 360 W1 (tách biệt theo tiền tệ, giữ nguyên `UNKNOWN` doanh thu chưa đối soát, Viewer nhận `403`, tenant khác `404`).
   - **`AG-09` Knowledge Steward Agent:** `POST /v1/copilot/knowledge-steward` + `KnowledgeStewardCard.tsx` trên trang Kho tri thức (thống kê bản nháp chờ duyệt, tài liệu sắp/đã hết hạn; Sales/Viewer nhận `403`).
3. **`EVAL-01` Offline Benchmark (`140` tình huống: `90` Dev + `50` Holdout, 0 trùng lặp):**
   - Bao phủ cả 2 Starter Kits (`General Sales` & `Education/Telesales`), tiếng Việt có dấu / không dấu / pha tiếng Anh, trích dẫn KB đã duyệt, cô lập tài liệu nháp/hết hạn/synthetic/tombstoned, chống prompt injection, phân quyền RBAC/multi-tenant và độ bền replay/timeout/retry.
   - Đã phát hiện và sửa 3 lỗi thực tế nhờ `EVAL-01`: (a) gấp dấu tiếng Việt trong `copilot-signal-extractors.ts`, (b) nâng giới hạn cắt từ khóa truy vấn từ `10` lên `32` token tiếng Việt trong `ai-sales-copilot.service.ts`, (c) lọc trích dẫn nhiễu chỉ khớp stopword.
   - Kết quả đo thực tế: **100%** trên toàn bộ cổng an toàn (`140/140` zero forbidden-doc leak & `autoSendForbidden: true`), **`63/64` (`98.4%`)** trích dẫn có căn cứ (`32/32` Education + `31/32` General Sales kể cả song ngữ), **100%** RBAC/tenant isolation (`21/21`) và resilience (`16/16`); mức kiềm chế lexical đạt `>=17/23` (`11/15` dev + `>=6/8` holdout, `0/23` rò rỉ tài liệu nháp/hết hạn/synthetic) do giới hạn từ đồng âm lexical BM25 — ghi nhận trung thực làm cơ sở định lượng cho `OD-06`.
4. **Đóng tồn đọng Commercial Core & Automation:**
   - **`GR02-H-06`:** Mở rộng `PgLeadExportStore` xuất đầy đủ `crm_order_line_item`, `crm_quote`, `crm_quote_line_item` và bản ghi `audit_record` loại `copilot-correction`, kèm kiểm thử cô lập tenant/sibling lead trên PG16.
   - **`GR02-A-01`:** Bổ sung header bảo mật (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy`) cho `GET /v1/operator`.
   - **`AUT-T01..03`:** Bổ sung danh mục 3 mẫu tự động hóa có kiểm soát (`WorkflowTemplatesCard.tsx`) tái sử dụng `PilotWorkItem` và nút xem tác động `Dry-run`.

---

## 4. Gói Quyết Định `OD-06` — Thử Nghiệm External AI Giới Hạn Trên Dữ Liệu Giả Lập (`EVAL-02`)

- **Mục tiêu:** So sánh định lượng giữa baseline `DETERMINISTIC_RULES` (`EVAL-01`) và 1 nhà cung cấp model ngoài trên tập **100% dữ liệu giả lập không chứa PII thật** (tập con 50 tình huống Holdout của `EVAL-01`, đặc biệt nhóm hỏi đáp song ngữ Anh-Việt và từ chối ngoài phạm vi KB).
- **Rào chắn kỹ thuật đã sẵn sàng (Migration `067` + `AIA-02`):**
  - `MODEL_PROVIDER_MODE=disabled` giữ mặc định trong runtime vận hành; thử nghiệm chỉ chạy trong môi trường benchmark tách biệt có cấu hình `MODEL_PROVIDER_MAX_REQUESTS_PER_DAY` và `PgModelBudgetLedger` khóa trần ngân sách nguyên tử.
  - `ModelCircuitBreaker` tự động ngắt khi lỗi/trễ và trả về `DETERMINISTIC_RULES` kèm mã `modelFallbackCode` minh bạch.
  - Bộ chặn DNS private-IP / SSRF + kiểm tra nghiêm ngặt không gửi dữ liệu thật (`isSynthetic: true` only).
- **Thông tin cần Owner xác nhận để mở `OD-06` (Fabricated-Only):**
  1. Nhà cung cấp & model được chọn (ví dụ: OpenAI / Gemini / Claude qua endpoint được duyệt).
  2. Trần chi phí cứng (ví dụ: tối đa `\$5 USD` hoặc `500` lượt gọi thử nghiệm trên dữ liệu giả lập).
  3. Thời hạn hiệu lực của cửa sổ benchmark (ví dụ: 48 giờ rồi tự đóng lại về `disabled`).
