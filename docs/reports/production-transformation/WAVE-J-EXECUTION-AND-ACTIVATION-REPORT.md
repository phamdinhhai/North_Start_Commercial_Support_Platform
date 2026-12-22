# NORTH START — WAVE J EXECUTION, EXACT-SHA QUALIFICATION & FIRST-ENTERPRISE ACTIVATION REPORT

- **Workspace:** `D:/AI-for-Enterprise/ns-unified-runtime-closure`
- **Branch:** `candidate/unified-runtime-closure`
- **Executable Source SHA:** `100d31faf1d8ce12b8285a5cade917c1d128f9e4`
- **Immutable Container Image:** `north-start-api:wave-j` (`sha256:41a31f295fc48b199dd46ab366356e9826ecaf0803f6b1fde3922faa1808f48c`)
- **Schema Head:** `104_wave_j_capability_overrides_and_session_lifecycle` (86 migration pairs, `up → down → up` verified on PG16)
- **Owner Gates:** `17/17 HOLD` (\$0 hosted LLM spend, 0 unauthorized external provider calls)
- **Operational Production Release Verdict:** **`NO-GO`** (engineering candidate complete; awaiting Owner gates, blinded SME grading, and 6-persona formal Human UAT)

---

## 1. Xử lý sự cố live trên workspace `Công ty cổ phần Losa247` (`cong-ty-co-phan-losa247`)

- **Nguyên nhân gốc đã xác định:** `IntegrationSyncService` sử dụng `DEFAULT_LEASE_TTL_MS = 60_000` mà không có cơ chế gia hạn lease heartbeat định kỳ. Khi job đồng bộ TikTok Ads (8 tài khoản) hoặc Pancake (3 Page) chạy dài hơn 60 giây, `ns-prod-qual-worker` (tick 15s) gọi `recoverExpiredLeases()` và thu hồi lease đang chạy khỏe mạnh (`LEASE_EXPIRED`), gây xung đột `409 SYNC_LEASE_CONFLICT` lúc `completeJob()`.
- **Khắc phục đã triển khai & nâng cấp an toàn:**
  - Thêm `renewLease` vào `IntegrationSyncJobStorePort`, `InMemoryIntegrationSyncJobStore` và `PgIntegrationSyncJobStore` (SQL atomic theo `workspace_id`, `sync_job_id`, `lease_token`, `state='RUNNING'`).
  - Nâng `DEFAULT_LEASE_TTL_MS` lên `180_000 ms` và chạy vòng lặp heartbeat (`ttlMs / 3`, `.unref()`, dọn dẹp trong `finally`) ở cả `IntegrationSyncService` và `RecurringSyncWorkerService`.
  - Sao lưu `north_start_qual` trước nâng cấp (`/backups/losa247-pre-wave-j.dump`, 13.7 MB), chạy Migration `104` và tái tạo chỉ `ns-prod-qual-api` + `ns-prod-qual-worker`.
  - Xác nhận **18 kết nối của `Công ty cổ phần Losa247`** (7 Meta Ads + 8 TikTok Ads + 3 Pancake Pages) và toàn bộ dữ liệu lịch sử được bảo toàn 100%.

---

## 2. Đối soát chứng cứ Exact-SHA & Đóng các mục Wave J (Track A)

1. **Exact Executable Provenance (Sec 1):**
   - Commit mã nguồn thực thi sạch `100d31faf1d8ce12b8285a5cade917c1d128f9e4` trước khi build container (`--build-arg APP_BUILD_SHA=100d31fa...`).
   - Kiểm chứng `runtime.buildSha === 100d31faf1d8` trực tiếp qua `GET /v1/auth/session` trên stack Qualification (`Q01_EXACT_ARTIFACT_AND_PRODUCTION_BOOT` PASS) và gắn đúng `executableSha` vào cả `WAVE-J-PROD-QUAL-EVIDENCE.json`, `EVAL09-WAVE-J-REPORT.json` và `WAVE-J-E2E-SEMANTIC-RETRIEVAL-REPORT.json`.
2. **Identity, Session Lifecycle, Suspension & HKDF Key Rotation (Sec 2):**
   - `configured-content-digester.ts`: hỗ trợ `CONTENT_DIGEST_MASTER_KEYS_JSON` đa phiên bản (`hkdf-v1` → `hkdf-v2`) và luôn ưu tiên kiểm tra khóa tường minh trước khi dẫn xuất HKDF; xác minh 100% digest lịch sử sau xoay khóa (`configured-content-digester.spec.ts` 8/8 PASS).
   - Migration `104`: bổ sung `user_id`, `user_agent`, `last_seen_at` vào `browser_session` và expose `GET /v1/auth/sessions`, `POST /v1/auth/sessions/:sessionDigest/revoke`.
   - `PgMembershipStore.listActive()` chặn ngay nhân sự `employment_status IN ('suspended','offboarded')`; `suspendEmployee` có khóa `LAST_ADMIN`, chặn tự khóa và thu hồi toàn bộ `browser_session` đang mở (`Q08` PASS: `statusWhileSuspended = 401`).
   - `PgWorkspaceInvitationStore.create()` thực thi `registration_policy = 'domain_allowlist'` (`Q05` PASS: chặn tên miền ngoài 403).
3. **Configurable Enterprise Governance & ADR-006 Addendum (Sec 3):**
   - Migration `104` tạo bảng `user_capability_override` + phụ lục `ADR-006`: cấp bổ sung cá nhân luôn giao với `BASE_ROLE_CEILINGS[baseRole]`, từ chối tường minh luôn thắng mọi gói quyền/ủy quyền (`Q07` PASS: `deniedQuoteStatus = 403`, `ceilingRestricted = true`).
   - Hoàn thiện CRUD `job_position`, kiểm tra vòng lặp quản lý trực tiếp (`409 REPORTING_CYCLE_FORBIDDEN`), danh sách & thu hồi ủy quyền, sửa lỗi payload bàn giao nghỉ việc (`targetUserId`/`handoverToUserId`) và nâng cấp giao diện Impeccable v4.13.16 (`PermissionMatrixCard.tsx`, `EnterpriseGovernancePanel.tsx`, `ResourceScopeAndOffboardingPanel.tsx`).
4. **Populated Responsibility & Command Center (Sec 4):**
   - Mở rộng `getCommandCenterWorkHub` sang 4 phạm vi `my | team | department | workspace` (+ `unitId` với CTE cây đơn vị), sửa lỗi sai key KPI ở `EnterpriseGovernancePanel.tsx`, lưu `escalation_chain_json` trong RACI, ghi nhận `sla_escalation_event` và hiển thị danh sách công việc/CSKH/phê duyệt thật + bảng tải `byUnit` + trình chỉnh sửa RACI tại `CommandCenterCard.tsx` (`Q09` PASS).
5. **AI Conversation Continuity Across Reloads & Restarts (Sec 6):**
   - Loại bỏ cơ chế ghi đè vô điều kiện `"Câu hỏi được bảo vệ"` / `"Nội dung được bảo vệ"` trong `UniversalCopilotService`; lưu hội thoại thật và áp dụng kiểm tra lại quyền I-09 sống theo từng lượt (`revalidateHistoricalTurn`) khi đọc lại sau reload/restart (tài liệu KB thu hồi hoặc Lead mất quyền vẫn bị ẩn fail-closed). Sửa UX `archive`/`restore` ở `use-copilot-history.ts` (`Q10` PASS + `pg-copilot-thread.store.integration.spec.ts` 4/4 PASS).
6. **7 AI Task-Quality Closures (Sec 7):**
   - Đã khắc phục đồng bộ ở lớp intent/retrieval/synthesis cho 7 ca `E9-MKT-01`, `E9-MKT-05`, `E9-CUS-02`, `E9-SLS-02`, `E9-REV-01`, `E9-REV-02`, `E9-AUT-02`.
   - `EVAL09-WAVE-J-REPORT.json`: **30/30** bất biến cấu trúc & an toàn PASS (`executableSha = 100d31fa...`, `hostedCallsIssued = 0`, `hostedSpendUsd = 0`); xuất `EVAL09-WAVE-J-BLINDED-SME-PACKET.json` sẵn sàng cho SME chấm mù độc lập.
7. **End-to-End Application-Integrated Semantic Retrieval (Sec 8):**
   - Nối `GovernedRagRetriever` + `HttpSemanticInferenceBridge` vào `UniversalCopilotService` và thêm dịch vụ `semantic-sidecar` (profile `semantic`, mạng nội bộ `internal`, `HF_HUB_OFFLINE=1`) vào `docker-compose.production.yml` (`production-infra.test.mjs` 8/8 PASS).
   - Vá lỗi `search_tsv NOT NULL` trong `PgDurableRagIndexStore.upsertChunkEmbeddings` và chạy benchmark 4 chế độ trên 18 tài liệu tiếng Việt / 20 truy vấn với tiêu chí abstention nghiêm ngặt (`WAVE-J-E2E-SEMANTIC-RETRIEVAL-REPORT.json`):
     - `lexical_only`: Recall@1 = `0.7857`, Abstain = `0.8333`, Leaks = `0`, p50 = `27.4 ms`
     - `dense_only`: Recall@1 = `0.9286`, Recall@3 = `1.0000`, Abstain = `0.0000`, Leaks = `0`, p50 = `42.3 ms`
     - `hybrid_e5`: Recall@1 = `0.5714`, Abstain = `0.3333`, Leaks = `0`, p50 = `61.2 ms`
     - **`hybrid_e5_reranked` (E5 + mMARCO):** **Recall@1 = `0.9286` (+14.3pp vs lexical)**, **MRR = `0.9286`**, **Abstain = `1.0000` (100%)**, **Security Leaks = `0`**, p50 = `415.3 ms`, p95 = `534.9 ms`, Cold start = `48.7 s`, RSS = `1,396.1 MB`, `networkCalls = 0`, fallback về lexical mượt mà khi tắt sidecar.
8. **Workforce & Automation Durable Execution (Sec 9):**
   - Cho phép `idempotencyKey` + `triggerKind: 'scheduled_preview'` trong `DurableAgentRuntimeService.runAgent`, gọi `sealApprovedPayloadHash` khi phê duyệt đề xuất, nâng `sync-worker.ts` lên đối khớp đủ 5 trường cron + chống chạy trùng bền vững + ghi DLQ lỗi + tự động rút & chạy lại `automation_dead_letter` đến hạn (`pending_retry`), và kiểm tra trạng thái `replayed`/`dismissed` (`409`) trước khi replay thủ công.

---

## 3. Chứng cứ nghiệm thu & Tài liệu Track B / Track C

- Exact-SHA Production Qualification (`12/12 PASS`): `docs/reports/production-transformation/WAVE-J-PROD-QUAL-EVIDENCE.json`
- E2E Semantic Retrieval Benchmark: `docs/reports/production-transformation/WAVE-J-E2E-SEMANTIC-RETRIEVAL-REPORT.json`
- Exact-SHA EVAL-09 Report & Blinded SME Packet: `docs/reports/production-transformation/EVAL09-WAVE-J-REPORT.json`, `docs/reports/production-transformation/EVAL09-WAVE-J-BLINDED-SME-PACKET.json`
- Owner Decision Queue (`17/17 HOLD`): `docs/reports/production-transformation/WAVE-J-OWNER-DECISION-QUEUE.md`
- First-Enterprise Setup Playbook: `docs/reports/production-transformation/WAVE-J-FIRST-ENTERPRISE-SETUP-PLAYBOOK.md`
- Updated Capability Matrix: `docs/reports/production-transformation/PRODUCTION_CAPABILITY_ACTIVATION_MATRIX.json`
