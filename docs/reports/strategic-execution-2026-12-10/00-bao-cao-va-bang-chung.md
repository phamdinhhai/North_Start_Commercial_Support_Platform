# North Start — Tổng hợp báo cáo và bằng chứng

**Ngày tổng hợp:** 13/12/2026 ICT · **Phạm vi:** Master Leader Execution Directive 2.0 và các mốc triển khai liên quan.

## Trạng thái để Owner rà soát

Ứng viên `candidate/strategic-epx-rcx-r1` có HEAD `53038f1b3c1e3c48ec5a792351cf93fb0bd9c214` và thay đổi WIP đã được kiểm thử cục bộ. CRM native có bằng chứng Chromium cho bàn giao Manager → Sales, phân quyền và dữ liệu bền vững. Runtime Owner chưa xác minh lại. Bốn provider chiến lược còn chờ cấp quyền đọc theo phạm vi và kiểm chứng live qua OD-04. Production đang NO-GO. [Execution register](01-execution-recovery-register.md) · [Gói OD-04](07-ecdoe-activation-and-live-pilot-package.md)

| Năng lực | Bằng chứng gần nhất | Việc còn mở |
| --- | --- | --- |
| Pancake Chat → Inbox | WIP giới hạn readback theo workspace, credential, phương thức, Page và provenance. Fixture xác minh Page/User Token, header chỉ đọc, Page binding, sync và thu hồi nội bộ. | Xác minh lịch sử hội thoại, độ đầy đủ, egress và thu hồi phía provider trên runtime được cấp quyền. |
| Meta Ads → Advertising & Campaigns | Fixture PostgreSQL xác minh báo cáo campaign một ngày đã hoàn tất theo múi giờ tài khoản, dữ liệu vào Ads, replay, revision và thu hồi. | Backfill, ad set/ad, scheduled recovery và dữ liệu tài khoản được ủy quyền. |
| TikTok Ads | Fixture DCR/PKCE và discovery. Job chưa có adapter báo cáo trả `FAILED/SYNC_NOT_SUPPORTED`. | Durable grant/refresh, báo cáo Layered/Flat và Ads readback. |
| Google Ads | REST OAuth bỏ yêu cầu Developer Token, có discovery/MCC trên fixture. MCP sidecar có adapter fixture. | Khởi chạy sidecar được pin và giám sát, kiểm chứng Cloud Project entitlement và service-account. |
| CRM và Commercial Core | Chromium thực hiện workflow Manager/Sales và kiểm RBAC. PostgreSQL kiểm Deal, Lead và Customer khi tạo đơn. | Nghiệm thu bảy persona trên ứng viên, kiểm riêng Customer Care hậu mãi và chốt RFC Quote, Order, Collection theo các OD liên quan. |

[Chi tiết EPX hiện hành](01-execution-recovery-register.md) · [Ma trận persona](03-rcx-7-persona-matrix.md) · [Commercial Core RFC](04-ccx-domain-rfc.md)

## Tài liệu theo mục đích

| Muốn kiểm tra | Tài liệu |
| --- | --- |
| Baseline, exact SHA, QA, rủi ro, quyết định và checklist theo lane | [Integrated execution register](01-execution-recovery-register.md) |
| Vì sao workspace báo kết nối chưa bật | [Chẩn đoán ECD-01 trong register](01-execution-recovery-register.md) · [Audit eligibility EPX R1](02-epx-backend-and-provider-matrix.md) |
| Phương thức, auth, hosting, nguồn chính thức và contract drift | [Provider Intelligence & Currency](06-provider-intelligence-and-currency-register.md) |
| Code và evidence đã khảo sát từ MarCom-OS, disposition và phần cần port | [MarCom-OS Absorption](05-marcom-os-absorption-register.md) |
| Quyền của bảy persona và các luồng General Sales/Education | [RCX role and journey matrix](03-rcx-7-persona-matrix.md) |
| Catalog, báo giá, đơn hàng, công nợ, fulfillment và quyết định domain | [CCX domain RFC](04-ccx-domain-rfc.md) |
| WorkItem trùng, fingerprint, backup/restore và rollback | [P0 integrity và rehearsal OD-03](01-p0-integrity-and-repair-rehearsal.md) |
| Điều kiện dùng thông tin xác thực, giới hạn đọc, quy trình sync, stop và revoke | [Gói kích hoạt OD-04](07-ecdoe-activation-and-live-pilot-package.md) · [Hướng dẫn kết nối](../../guides/integration-connection-guide.md) |
| Tình trạng PR #8, mốc CP-01/02/03, phạm vi release hữu hạn | [PR #8 decision package](../controlled-pilot-02/00-pr8-merge-decision-package.md) · [CP-03 release convergence](../controlled-pilot-03/00-release-convergence-qualification.md) |
| Những finding và backlog đã có trước Directive 2.0 | [Grand Review](../grand-review-2026-12-08/00-04-13-15-17-19-executive-review-and-roadmap.md) · [Backlog đã đối chiếu](../grand-review-2026-12-08/18-reconciled-implementation-backlog.md) · [Báo cáo tháng 10](../bao-cao-tien-do-tong-hop.md) |

Đọc trạng thái gần nhất trong execution register và provider register. Ma trận EPX R1 và các hồ sơ CP lưu kết quả theo mốc. Ví dụ, endpoint Pancake Chat MCP và Google OAuth trong snapshot cũ đã được cập nhật trong WIP ngày 13/12. [Đối chiếu contract](06-provider-intelligence-and-currency-register.md)

## Bằng chứng chạy và đọc dữ liệu

| Lần kiểm tra | Kết quả đã ghi | Phạm vi kết luận |
| --- | --- | --- |
| Hosted CI theo SHA lịch sử | Main, CP-01, CP-02, CP-03 và strategic R1 có run riêng. | Xác nhận gate của từng commit đó. WIP trên `53038f1` đang chờ hosted CI. |
| Build sạch `53038f1` | PostgreSQL 16 ICU có 56 migration. Browser CRM UI-only 1/1. Ba lượt chẩn đoán PostgreSQL tách biệt đạt 84 suite/333 test với timeout Windows điều chỉnh. | Rehearsal trên commit sạch. Gate PostgreSQL mặc định cần chạy lại trên SHA hội tụ. |
| WIP trên `53038f1` | Backend ngoài nhóm PostgreSQL integration 2.460 test qua 332 file. Contract frontend 98/98. Build, typecheck, lint và strict architecture đạt. PostgreSQL focus 17/17. | Kết quả cục bộ của snapshot WIP. Các nhóm test có thể giao nhau. |
| Runtime kiểm thử WIP | PG16.16, 56 migration trên mỗi DB browser, OIDC fixture. CRM UI-only 1/1, Inbox 3/3. HTML phục vụ khớp SHA-256 manifest, 67 asset. | Chứng minh luồng browser với dữ liệu kiểm soát. Chưa đo Keycloak, worker và provider policy trên runtime Owner. |
| Kiểm tra dữ liệu WorkItem lịch sử | Dry-run ghi 1.252 item khớp và rehearsal giữ 3, hủy 1.249 trên DB disposable. | Cần đọc lại fingerprint và có OD-03 trước khi apply trên DB vận hành. |

[Baseline và kết quả chi tiết](01-execution-recovery-register.md) · [Manifest SHA-256](evidence-manifest.json) · [CI strategic R1](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48497358255)

| Ảnh chụp artifact | Mốc và nội dung |
| --- | --- |
| [Catalog WIP](../../../product/.runtime-local/wip-20261213-53038f1/connections-catalog.png) · [Pancake WIP](../../../product/.runtime-local/wip-20261213-53038f1/pancake-connect.png) | Chromium trên WIP ngày 13/12, đăng nhập Admin fixture. Catalog bốn provider và trạng thái Pancake chưa được bật với thao tác kiểm tra lại. |
| [Catalog audit](../../../product/.runtime-local/audit-20261213-53038f1/01-provider-catalog.png) · [TikTok disabled](../../../product/.runtime-local/audit-20261213-53038f1/02-tiktok-disabled.png) | Rehearsal trên SHA sạch `53038f1`, provider disabled. |
| [Ads readback](../../../product/.runtime-local/audit-20261213-53038f1/03-ads-synthetic-readback.png) · [Inbox readback](../../../product/.runtime-local/audit-20261213-53038f1/04-inbox-synthetic-readback.png) | Dữ liệu mẫu đã hiển thị tại hai đích native. Dữ liệu lấy từ fixture và nhập bằng API hỗ trợ. |
| [Meta R1](../../../product/.runtime-local/acceptance-r1/r1-epx-meta-calm.png) · [Viewer Ads R1](../../../product/.runtime-local/acceptance-r1/r1-viewer-ads.png) | Ảnh nghiệm thu lịch sử từ runtime local R1. |
| [Form Pancake CP-03](../../../product/.runtime-local/acceptance-cp03/cp03-epx-pancake-direct-form.png) · [TikTok CP-03](../../../product/.runtime-local/acceptance-cp03/cp03-epx-tiktok-mcp-inline.png) | Form token và MCP ở mốc CP-03. |
| [General Sales](../../../product/.runtime-local/acceptance-20261209/general-sales-pilot.png) · [Education/Telesales](../../../product/.runtime-local/acceptance-20261209/education-telesales-pilot.png) | Hai profile CRM trên dữ liệu nghiệm thu lịch sử. |

## Phạm vi hồ sơ đóng gói

ZIP giữ cây thư mục của repository cho các báo cáo được chọn, hướng dẫn tích hợp, ảnh đã rà soát và manifest SHA-256. Tham chiếu mã nguồn và tài liệu sâu hơn mở từ checkout. JSON gốc của runtime lưu cục bộ vì có định danh phiên nghiệm thu hoặc dữ liệu gắn với tài khoản. Gói chỉ dùng các ảnh đã rà soát cùng số đo trích trong báo cáo. Provider live, Owner UAT và inspection runtime Owner là các bằng chứng còn thiếu. [Điều kiện và phạm vi kiểm chứng live](07-ecdoe-activation-and-live-pilot-package.md)
