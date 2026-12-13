# North Start R2 — Tổng hợp checkpoint và evidence

**Ngày:** 13/12/2026 ICT  
**Candidate:** `candidate/strategic-epx-rcx-r1`  
**HEAD kiểm tra:** `f209fcffc522a63c30734ebf950e18c9000e141c`  
**Remote candidate:** `origin/candidate/strategic-r2-operational` tại cùng SHA  
**Evidence class:** engineering/WIP và fixture được kiểm tra cục bộ. Chưa có live provider, Owner UAT hoặc production authorization.

## 1. Tình trạng hiện tại

Candidate sạch tại thời điểm kiểm tra. Checkpoint WIP secret-free là `734fe6fd46408371896781aed85f234504031bed`, remote ref `checkpoint/r2-operational-20261213`. Checkout gốc có cherry-pick dở được giữ nguyên ngoài candidate.

Hosted CI run [49081739293](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49081739293) đã hoàn tất thành công trên đúng SHA `f209fcf`. Product, browser operator, frontend build/contract và focused J02/Ads PostgreSQL đều xanh. Kết quả này chỉ áp dụng cho SHA `f209fcf`, không gộp kết quả của SHA cũ `53038f1`, `2371785` hoặc snapshot WIP trước đó vào gate của ứng viên hiện tại.

## 2. Storage và runtime

- Còn khoảng **20.80 GiB** trên C và **25.25 GiB** trên D.
- Docker Desktop đã được Owner bật. Dung lượng Docker ghi nhận qua `docker system df` là image 36.36 GB, container 1.341 GB và build cache 5.101 GB, trong đó phần reclaimable chỉ được ghi nhận, chưa tự động dọn.
- Các container North Start `ns-op-pg-55460` và `ns-op-kc-keycloak-1` đã được khởi động lại sau khi kiểm tra ownership, volume, image và port. API/worker listener được khởi động sau đó trên 3000.
- Không tạo worktree mới. Có 145 worktree cũ được giữ nguyên.
- Hai `node_modules` khoảng 739,190,721 byte và hai thư mục build khoảng 19,120,131 byte. Chưa xóa vì chúng phục vụ build/gate hiện tại.
- PostgreSQL dump đã được đọc kiểm tra bằng PostgreSQL 16.16. Restore rehearsal `north_start_op_pre056.dump` thành công trên cluster tạm, ICU và truy vấn “Đà Nẵng” hoạt động. Cluster tạm đã dừng.

Runtime Owner đã được phục hồi ở trạng thái local operational, không phải production hoặc live-provider qualification. API `127.0.0.1:3000` trả readiness và `/v1/app/` HTTP 200, Keycloak discovery `north-start` HTTP 200, PostgreSQL đúng `127.0.0.1:55460/north_start_op` với 56 migration, và managed sync worker heartbeat đang tươi. Hiệu lực runtime xác nhận `PROVIDER_EXECUTION_MODE=disabled`, credential custody `postgres-aes-256-gcm`, session custody PostgreSQL và digest keyring durable. Artifact backend/frontend cùng SHA `f209fcf`, frontend 67 assets, `index.html` SHA-256 `c9fdeb59bf44bffb1f47f3e12221a432748afbf76c3f273a373b89b0bd7483fb`.

Runtime status đầu tiên của code SHA `f209fcf` đã được lọc secrets và lưu tại [r2-runtime-status-f209fcf.json](r2-runtime-status-f209fcf.json). Snapshot `c89abce` tại [r2-runtime-status-c89abce.json](r2-runtime-status-c89abce.json) là evidence trung gian sau docs-only commit. Sau commit tài liệu cuối của checkpoint, artifact được rebuild lại đúng SHA hiện hành và kiểm tra `matchesHead=true`. Các file status chỉ giữ identity, readiness, artifact digest, migration, custody mode, worker và endpoint status.

## 3. Engineering evidence

| Khu vực | Evidence hiện có | Mức kết luận |
|---|---|---|
| Provider/route authority | Commit `3e72535`, schedule/dispatcher kiểm tra connector, resource, credential version, quyền sync và lease; Ads reporting synthetic tách khỏi conversation intake | Implemented + protocol/PG fixture verified. ECD-02 vẫn mở |
| Ads reporting | `PgLiveAdsAuthority` và `PgLiveAdsReportingAdapter` ghi observation/delivery/revision theo transaction, fixture có replay, revision và revoke | Fixture verified cho bounded Meta shape |
| Pancake scheduling | HTTP controller + PostgreSQL custody + loopback REST emulator ghi receipt, revoke chặn request tiếp theo | Fixture/protocol verified |
| Native CRM / CCX W1 | Browser fixture tạo Product, tìm sau reload, kiểm PostgreSQL ID/giá; Sales chỉ đọc và workspace khác không thấy | UI fixture verified, chưa phải Owner runtime |
| Restore/locale | PostgreSQL 16.16 ICU, dump `pre056`, tìm “Đà Nẵng” | Restore rehearsal verified |

## 4. Provider readiness

| Provider | Method ưu tiên | Evidence cao nhất hiện tại | Trạng thái còn thiếu |
|---|---|---|---|
| Pancake Chat | Page Access Token REST một Page, MCP là phương án đủ điều kiện sau đó | Loopback REST/MCP fixture, Page binding, Inbox receipt và local revoke | OD-04, runtime đủ điều kiện, authorized read, retained history, provider revoke |
| Meta Ads | Official Ads MCP hoặc qualified native Marketing API | PostgreSQL fixture cho một ngày, replay/revision/revoke | Bounded backfill, timezone/currency, scheduled recovery, live account |
| TikTok Ads | Official Business MCP Layered/Flat, DCR/PKCE hoặc qualified direct token | OAuth/discovery fixture | Durable grant/refresh, reporting adapter, pagination/chunking, Ads readback |
| Google Ads | Native REST OAuth fallback hoặc supervised operator-hosted MCP sidecar | REST discovery/MCC fixture và MCP adapter fixture | Pinned sidecar, health/restart/egress, Cloud Project entitlement, authorized customer |

Tất cả bốn provider hiện có evidence cao nhất là `IMPLEMENTED`, `FIXTURE_VERIFIED` hoặc `RUNTIME_COMPOSED` tùy capability. `LIVE_AUTHORIZED`, `LIVE_READ_VERIFIED`, `LIVE_SYNC_VERIFIED`, `OWNER_ACCEPTED` đều chưa đạt. MarCom-OS live claims không được chuyển sang North Start.

## 5. UI, RCX và CCX

Catalog, disabled banner, Ads readback và Inbox readback là fixture hoặc snapshot lịch sử. Chúng chưa chứng minh UI-only connect → resource select → sync → destination readback trên runtime Owner. G3 Pancake emulator journey còn phải chạy và lưu receipt, ảnh sanitized, repeat, pause/rotate/reconnect và revoke.

Manager/Sales và Product Catalog có browser fixture evidence. Bảy persona, Customer Care hậu mãi, dashboard semantic reconciliation, Quote/Order/Collection semantics và các OD liên quan vẫn chưa đạt acceptance đầy đủ.

## 6. Blocker và hành động kế tiếp

1. Giữ run 49081739293 làm engineering convergence evidence của `f209fcf`. Release vẫn cần residual register và quyết định merge hữu hạn.
2. Giữ local Owner runtime chạy với outbound disabled, bổ sung runtime screenshot/readback và xác minh restart/stop an toàn.
3. Chạy G3 Pancake UI-only trên emulator trong database riêng.
4. Hoàn thiện ECD-02 residual matrix gồm retained-history access, multi-page/in-flight fencing, hard stop và exact connector/resource/credential generation.
5. Chuẩn bị từng gói OD-04 cho Pancake hoặc Meta trước khi dùng credential thật. Không đưa credential vào chat, source, log, screenshot hoặc report.
6. TikTok reporting, Google managed sidecar, Meta backfill, RCX bảy persona và CCX successor slices tiếp tục độc lập.

## 7. Tài liệu nguồn

- [00 — Tổng hợp báo cáo và bằng chứng](00-bao-cao-va-bang-chung.md)
- [01 — Integrated execution/recovery register](01-execution-recovery-register.md)
- [02 — EPX backend/provider matrix](02-epx-backend-and-provider-matrix.md)
- [03 — RCX seven-persona matrix](03-rcx-7-persona-matrix.md)
- [04 — CCX domain RFC](04-ccx-domain-rfc.md)
- [05 — MarCom-OS absorption register](05-marcom-os-absorption-register.md)
- [06 — Provider intelligence and currency register](06-provider-intelligence-and-currency-register.md)
- [07 — ECDOE activation and live pilot package](07-ecdoe-activation-and-live-pilot-package.md)
- [Evidence manifest](evidence-manifest.json)
