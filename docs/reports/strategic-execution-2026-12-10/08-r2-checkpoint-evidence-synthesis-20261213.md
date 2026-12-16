# North Start R3 — Tổng hợp R2 và checkpoint G3

**Ngày kiểm tra:** 13/12/2026 ICT
**Candidate code baseline:** `9441b9707b10bb831bb88f5d0617363c676b6f8a`
**Remote R2:** `candidate/strategic-r2-operational`
**R2 CI:** [49086747900](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49086747900)
**Evidence class:** engineering convergence, local operational runtime và synthetic G3. Chưa có live provider, Owner UAT hay production approval.

## Baseline và runtime

- Recovery checkpoint secret-free là `734fe6fd46408371896781aed85f234504031bed` tại `checkpoint/r2-operational-20261213`.
- Checkout gốc có cherry-pick dở vẫn được giữ nguyên. Không tạo worktree mới và không chạm 145 worktree cũ.
- R2 CI xanh ở Product, Browser operator, Frontend build/contract và Focused J02/Ads PostgreSQL.
- Runtime Owner chạy với source và artifact cùng SHA `9441b9707b10bb831bb88f5d0617363c676b6f8a`.
- API `127.0.0.1:3000`, Keycloak realm `north-start` trên `127.0.0.1:8081`, PostgreSQL `127.0.0.1:55460/north_start_op` và worker heartbeat sẵn sàng.
- PostgreSQL có 56 migration, mới nhất `056_automation_occurrence_integrity`. `PROVIDER_EXECUTION_MODE=disabled`, paid AI disabled.
- Dung lượng mới nhất C khoảng 13.5 GiB và D khoảng 25.25 GiB. Không chạy full suite, package restore hoặc cleanup Docker diện rộng khi C ở mức này.

## G3 Pancake Chat fixture journey

G3 PASS trên database riêng `qa_browser_r3_pancake`, sau đó database được drop. Script `npm run test:external-browser` chạy với provider/model disabled.

- Browser-only setup, method selection, fixture authentication và resource selection đạt.
- Pancake conversation receipt đạt `1`, repeat không tạo duplicate receipt.
- OAuth fixture read/revoke đạt và sống qua process restart.
- Foreign workspace bị từ chối, governed tag check đạt.
- `synthetic=true`, `liveProviderCalls=0`, `liveCredentialUsed=false`.
- Sanitized result tại `product/.runtime-local/r3-20261213-g3-pancake.json`, là ignored runtime evidence và không chứa credential.

G3 chỉ chứng minh UI/lifecycle với emulator. Chưa chứng minh provider authentication, live readback, G4, G5 hoặc Owner acceptance.

## ECD-02 focused security progress

Patch `67104cc` đã được tạo trên nhánh `candidate/strategic-r3-security` và đẩy lên remote riêng.

- Scoped pilot grant bắt buộc `expiresAt` hợp lệ, fail closed với expiry thiếu/null.
- Retained Pancake conversation access tách khỏi predicate credential active/expiry/ciphertext trong historical read path.
- Acquisition eligibility vẫn yêu cầu connection, credential và capability hợp lệ.
- Typecheck và focused provider/source tests đạt 37 tests.
- PostgreSQL source-intake integration chưa chạy local vì thiếu `TEST_DATABASE_URL`, nên ECD-02 vẫn OPEN.
- Pending MCP OAuth grant vẫn process-local. Durable pending grant là residual bắt buộc trước OAuth live paths.
- Local revoke sau connection revoke cần tiếp tục kiểm tra semantics retained history theo RBAC và retention.

## Provider readiness

| Provider | Highest evidence | Next bounded step | Live state |
|---|---|---|---|
| Pancake Chat | G3 synthetic browser journey, receipt, restart, revoke, isolation | ECD-02 selected-path closure rồi chuẩn bị OD-04 cho một Page | `LIVE_AUTHORIZED` chưa đạt |
| Meta Ads | PostgreSQL fixture bounded report, replay, revision, revoke | Bounded completed-day backfill và native Ads readback | `LIVE_AUTHORIZED` chưa đạt |
| TikTok Ads | OAuth/discovery fixture | Reporting adapter, durable grant và Ads readback | `LIVE_AUTHORIZED` chưa đạt |
| Google Ads | REST discovery/MCC fixture và MCP adapter fixture | Managed sidecar health, read allowlist và customer qualification | `LIVE_AUTHORIZED` chưa đạt |

Không chuyển live status từ MarCom-OS sang North Start. Không provider nào được gọi thật trong G3.

## RCX và CCX

- Manager/Sales, Native CRM, Inbox và Product Catalog có browser fixture evidence.
- G3 không phải Owner UAT. Bảy persona, Customer Care hậu mãi, Marketing acquisition quality và Viewer read-only vẫn cần authorized-session evidence.
- Product Catalog đã chứng minh create/search/reload và role isolation trên fixture. Price history, order/customer/deal invariants và idempotent financial commands vẫn là successor slices.
- WorkItem remediation vẫn chờ OD-03, fresh fingerprint, backup/restore và audited cancellation. Không xóa hoặc giả lập hoàn tất.

## Tài liệu nguồn

- [Integrated execution register](01-execution-recovery-register.md)
- [EPX backend/provider matrix](02-epx-backend-and-provider-matrix.md)
- [RCX persona matrix](03-rcx-7-persona-matrix.md)
- [CCX domain RFC](04-ccx-domain-rfc.md)
- [MarCom-OS absorption register](05-marcom-os-absorption-register.md)
- [Provider intelligence register](06-provider-intelligence-and-currency-register.md)
- [ECDOE activation package](07-ecdoe-activation-and-live-pilot-package.md)
- [R2 runtime snapshot trung gian](r2-runtime-status-c89abce.json)

## Verdict hiện tại

- Engineering R2: **PASS** trên SHA `9441b97` và CI `49086747900`.
- Operational local product: **PASS**, outbound disabled.
- Pancake G3 fixture: **PASS**.
- ECD-02: **OPEN**, patch focused đã có nhưng chưa đủ PG integration và durable OAuth.
- Pancake G4/G5: **BLOCKED_EXTERNAL**, chưa có OD-04 hoặc credential thật.
- Owner UAT: **PENDING**.
- Production: **NO-GO**.

## R3.1 finite checkpoint

- Current successor candidate: `7475650e3a80bb8bb5a8f04620d72696092feb44` on `candidate/strategic-r31-pancake`.
- Previous code candidate `3e92379` passed hosted CI `49100384517`, including PostgreSQL integration and coverage. The current docs-only successor CI is [49101770416](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49101770416), green across all four jobs.
- I-05 root cause and fix are recorded in the execution register. Pancake REST acquisition and retained-history predicates are separated. G4 is `AWAITING_OWNER_AUTHORIZATION` and no live credential or provider request has been used.
- The earlier coverage failure at `49093145098` remains historical evidence. It is not combined with the green candidate result.
