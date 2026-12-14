# North Start — Integrated execution register

**Cập nhật:** 2026-12-13 ICT · **Directive:** Master Leader Execution Directive 2.0, bổ sung Strategic Execution Playbook 1.0 và R2 Operational Product Delivery.

## A. Trạng thái sản phẩm

North Start có đường vận hành CRM native đã được kiểm thử trên General Sales và Education/Telesales: quản lý Lead, Manager bàn giao, Sales nhận và xử lý việc, Customer 360, pipeline, đơn hàng gắn Lead và chứng từ thanh toán. Các lần nghiệm thu trước dùng dữ liệu kiểm soát. Host kiểm tra hiện chưa phục vụ pilot. Chưa có UAT của Owner cho candidate hiện tại và chưa tái xác minh bốn provider tới đích dữ liệu bằng kết nối live có thẩm quyền.

Ứng viên WIP đã có luồng Inbox theo phạm vi Pancake, báo cáo Meta MCP có dữ liệu vào Ads qua PostgreSQL và kiểm tra liên kết Lead, Deal, Customer khi tạo đơn. Các bước còn lại có ảnh hưởng trực tiếp đến pilot là chạy lại trên runtime Owner, hoàn thiện báo cáo TikTok MCP, OAuth grant bền vững, khởi chạy Google Ads MCP được giám sát và xác minh từng provider theo OD-04. [EPX matrix](02-epx-backend-and-provider-matrix.md) · [RCX matrix](03-rcx-7-persona-matrix.md) · [CCX RFC](04-ccx-domain-rfc.md)

## B. Baseline và evidence

| Bề mặt | Quan sát |
| --- | --- |
| Remote main | `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93`, PR #7 đã merge engineering baseline. [CI #48257731104](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48257731104) |
| CP-01 / CP-02 / CP-03 | `3db5fbaa`, `b194a315`, `2559ffe3`. CI success trên từng SHA. PR #8 là draft CP-01 → main. PR #2 là draft cũ có base khác. [PR #8](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/pull/8) · [PR #2](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/pull/2) · [CP-01 CI](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48331769524) · [CP-02 CI](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48366220873) · [CP-03 CI](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48460585830) |
| Remote strategic R1 | `77e9a6e7645acb247cc9fbb846e28f395da90f36`. Bốn job hosted CI success. Browser job có provider emulator và fixture IdP. [Hosted R1 CI](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48497358255) |
| Candidate local | `candidate/strategic-epx-rcx-r1` @ `53038f1b3c1e3c48ec5a792351cf93fb0bd9c214`, hơn R1 remote 7 commit và main remote 23 commit. Trước audit có 57 file tracked sửa và 5 untracked. Các commit local gồm policy sync admission `29d4fff`, fixture decoder `b669f83`, POS scope `f9c07b7`, worker tests `53038f1`. Chưa có hosted CI trên SHA local. |
| Recovery | Checkout gốc `main` @ `a6babf7` lệch main remote +1/−924, cherry-pick `19b3466` đang dừng với hai conflict. WIP chiến lược được giữ lại trong checkout candidate và các checkpoint `5c0ab68`, `1c697c2`. `a93ae09` và `0e6a662` cùng nhánh scoped activation chưa nằm trong ancestry candidate. `eb28fb5` là patch revoke/sync trên nền main remote. Đối chiếu hunk và test theo behavior trước khi hợp nhất. |
| Runtime hiện hành | API 3000, PG `127.0.0.1:55460/north_start_op` và Keycloak 8081 không phản hồi. Docker engine không truy cập được. PID API và worker trong state cũ đã kết thúc. Applied migration, database identity, issuer/audience, credential broker, egress, scheduler heartbeat và policy thực tế của Owner workspace hiện là UNKNOWN. Git có 53 migration `up` trên main và 56 trên candidate. |
| Artifact lịch sử | API dist ghi SHA `585cbc8`, frontend dist ghi `77e9a6e`, hash `index.html` khớp frontend manifest trên đĩa. Runtime state ghi API R1 từng chạy ngày 10/12/2026. Kỳ nghiệm thu trước báo cáo PG16 có 56 migration và worker có heartbeat. |
| Rehearsal trên SHA sạch | Build API và frontend tại `53038f1` trong worktree tạm trên C. Artifact frontend 64 assets và 60 contract tests đạt. SHA-256 của HTML được serve khớp manifest, database fixture có 56 migration đã apply. Chromium chạy luồng CRM Manager/Sales/RBAC UI-only trên PG16 với IdP fixture, 1/1 đạt. 84 suite PostgreSQL / 333 test đạt qua ba lượt chẩn đoán tách biệt trên PG16 ICU, dùng timeout Windows 90 giây cho hook và 40 giây cho test thông qua cấu hình tạm. Run mặc định từng dừng vì hook hoặc test timeout. Lượt ICU đầu qua 38 suite, gặp assertion lease không ổn định, sau đó suite đó đạt 17/17 khi chạy riêng và 45 suite còn lại đạt. Cần chạy lại full gate mặc định trên SHA hội tụ. |
| Kiểm tra WIP | Node 22.21.0. Backend/frontend typecheck và backend lint đạt. Backend chạy 2.449 test qua 332 file khi loại PostgreSQL integration, gồm các test fixture HTTP. Sau khi đưa frontend test đặt cạnh source vào `test:contract` và sửa assertion logo theo cấu trúc wizard, 98 test đạt, 0 skip. Sau hai patch OAuth, 34 test backend tập trung và typecheck/lint đều đạt. Suite assertion-delivery đạt 17/17 trên WIP có phép đo lease mới. |
| Nghiệm thu WIP sau khi hợp nhất | Backend/frontend build và typecheck, lint, strict architecture và frontend contract 98/98. Backend 2.460 test qua 332 file ngoài PostgreSQL integration. Fixture PostgreSQL 16.16 ICU mới chạy 3 test Ads authority, 12 test source intake và 2 test commerce. Chromium CRM UI-only 1/1 và Inbox 3/3 trên hai database riêng, mỗi DB 56 migration. IdP là OIDC fixture, worker/pilot host của Owner chưa được xác minh. HTML phục vụ tại `/v1/app/` khớp SHA-256 `b6440ebecd3f4e142e74c4887e75b79621766a895ceb693a51df54d2a0308147` trong manifest, 67 assets. Build stamp ghi HEAD `53038f1`, mã build gồm thay đổi WIP. |
| Workspace sau nghiệm thu | Leader đối chiếu thay đổi build và giữ code trong ứng viên. Đã gỡ 2 worktree tạo trong phiên, còn 145 worktree từ trước. Đã dừng PostgreSQL fixture cổng 55465 theo PID và xóa thư mục dữ liệu tạm của cluster. Checkout gốc đang cherry-pick và runtime Owner được giữ nguyên. |
| R2 checkpoint và remote durability | Commit `734fe6fd46408371896781aed85f234504031bed` ghi nhận 105 path của WIP và báo cáo bằng chứng, không chứa runtime hoặc secret artifact. Đã push thành công vào `origin/checkpoint/r2-operational-20261213` và xác minh remote SHA. Hosted CI run `49075825264` của checkpoint thất bại ở một test PostgreSQL OAuth app-config do fixture cũ còn kỳ vọng Developer Token và một browser assertion strict-mode về hai ô UNKNOWN. Hai điểm đã được sửa tiếp trong working tree. Commit hội tụ sau sửa là `3e72535bff7700107645b71aa5a132e9c1592a1f`, đã push vào `origin/candidate/strategic-r2-operational`. |
| R2 capacity/runtime audit | Còn khoảng 20.8 GiB trên C và 25.25 GiB trên D. Docker CLI có nhưng daemon/WSL Docker chưa chạy, dung lượng Docker chưa xác định. Không có listener trên 3000, 55460, 8081. Không xóa node_modules, dist, runtime-local, worktree hay dump. Ba dump PostgreSQL custom archive đọc được bằng PG16.16, nhưng chưa restore vào Owner DB. |

**Phát hiện QA phục vụ G0/G1.** Với locale libc `C`, test tìm “đà nẵng” không thấy “Khách hàng Đà Nẵng”. Cùng test đạt khi dùng ICU. Verify search thực tế trên DB deploy, QA và restore. Suite assertion-delivery trên host có lần thấy hai lần gọi sink nhưng chỉ đọc được một lease token. Lượt chạy riêng qua trên SHA cũ. WIP kiểm token từ PostgreSQL `RETURNING`, assert exact assertion IDs, state DELIVERED, attempts và inbox rows. QA đạt 17/17 trên WIP ở PG16 ICU. [Search regression](../../../product/src/infra/postgres/pilot-closure.integration.spec.ts#L26) · [Fencing regression](../../../product/src/infra/governed-action/assertion-delivery.integration.spec.ts#L267)

### R2 — Kiểm tra quyền lập lịch và phân loại route

- `classifySourceConnection` tách route conversation live/synthetic khỏi các route Ads reporting. Ads reporting không còn tự rơi về `SYNTHETIC_ONLY` do thiếu tên route live. Fixture intake chỉ nhận route conversation synthetic. Unknown provider/route bị chặn ở service và PostgreSQL store.
- Schedule upsert nhận `intervalSeconds` từ UI và chuyển đổi `intervalMinutes` của client cũ. Server xác định connector từ dispatcher và credential, từ chối ID xung đột. Worker kiểm phạm vi source, quyền sync, vòng đời lịch, phiên bản credential và thời hạn lease trước dispatch. ECD-02 còn mở cho hard stop toàn tuyến, lease và credential fence trong acquisition nhiều trang, giữ lịch sử theo quyền nội bộ, cùng chính sách đồng nhất của Sync Health.
- PostgreSQL schedule integration trên PG16.16 đã chạy HTTP controller thật, connector Pancake loopback, credential broker, worker, source intake và revoke fence. Positive path ghi job và Inbox receipt. Connector conflict, workspace khác và credential revoke không tạo outbound request mới.
- Checkpoint browser assertion đã sửa để kiểm đúng cột metric UNKNOWN thay vì yêu cầu một ô duy nhất. OAuth fixture PostgreSQL đã ngừng yêu cầu Developer Token trong discovery. Hosted checkpoint trước đó vẫn được giữ nguyên như evidence failure của snapshot, không gộp vào gate mới.
- SHA `2371785a41e3f2933efed99cf89aaa5ff2db013d` đạt Browser Operator Workflow, React Frontend và Focused J02/Ads. Gate Product lộ fixture fault injection còn gắn vào `record`; adapter mới gọi `admitReportingRow`. Lượt sửa sau gắn fault vào admission nguyên tử, giữ nguyên yêu cầu partial persistence và checkpoint. [CI của 2371785](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49080294201)
- Chromium UI với IdP fixture ở SHA `2371785` xác minh Admin tạo sản phẩm dịch vụ, tìm sau reload, PostgreSQL có ID và giá đúng, Sales có quyền đọc, tài khoản workspace khác không thấy sản phẩm. API và frontend cùng SHA, HTML thực tế khớp `c9fdeb59bf44bffb1f47f3e12221a432748afbf76c3f273a373b89b0bd7483fb`. [Ảnh Catalog](../../../product/.runtime-local/r2-20261213/catalog-ui-fixture.png) · [Evidence JSON](../../../product/.runtime-local/r2-20261213/catalog-ui-fixture.json)
- Bản dump CP-03 `north_start_op_pre056.dump` phục hồi thành công vào PostgreSQL 16.16 ICU riêng, SCRAM và loopback. Đọc lại 55 migration, bảng đơn hàng và bảng credential. Kiểm tra `ILIKE` khớp “Đà Nẵng” khi tìm “đà nẵng”. Bản sao phục hồi dừng ở migration 055. Test tìm kiếm CRM trên database fixture độc lập đạt.
- Docker VHDX khoảng 56,9 GB trên C. Docker engine ngoại tuyến nên chưa xác định mức sử dụng nội bộ và chưa đối chiếu mount, restart policy của container. Cache có thể tái tạo ở candidate gồm hai `dist` tổng 19.120.131 byte và hai `node_modules` tổng 739.190.721 byte. Không có nhu cầu reclaim ở mức trống hiện tại. DB fixture mỗi cụm dùng cổng riêng, không dùng DB Owner.

## C. ECD-01 — Vì sao hiển thị “Kết nối chưa được bật cho không gian này”

1. Runtime R1 ngày 10/12 trả eligibility 200, `providerExecutionMode=disabled` và `scopedPilotActive=false` cho workspace nghiệm thu General Sales. Wizard đọc projection eligibility và hiển thị banner. Các launcher controlled cũ ghi đè provider mode thành disabled, trong khi file env được tạo bởi runtime helper có thể ghi live. Kết quả API khi chạy là bằng chứng cho effective mode lịch sử. [Ảnh lịch sử Meta R1](../../../product/.runtime-local/acceptance-r1/r1-epx-meta-calm.png)
2. Báo cáo workspace `ws-pilot-owner` riêng ghi 12 kết nối Pancake synthetic và 1 Google Ads synthetic. Catalog từng đếm các kết nối đó trong khi `operationalSourceMode=false` làm session ẩn danh sách nguồn. Không dùng hai workspace lịch sử thay thế cho phiên Owner hiện hành. [Đối chiếu scope và số kết nối](02-epx-backend-and-provider-matrix.md)
3. WIP cho phép session OIDC có quyền đọc Pancake theo phương thức mở Inbox khi provider mode toàn cục là disabled. PostgreSQL lọc theo workspace, credential còn hiệu lực, phương thức kết nối, Page và provenance trước phân trang. Context và liên kết Lead dùng cùng phạm vi. Admin có thể thu hồi nguồn live khi grant pilot hết hạn. Bản sửa cũng giữ thao tác thu hồi nguồn mẫu hoạt động khi kho credential không khả dụng. Sync Health và các phương thức ngoài Pancake cần kiểm tra tiếp. [Session](../../../product/src/api/browser-session.controller.ts#L84) · [Inbox](../../../frontend/src/modules/inbox/InboxPage.tsx#L62) · [Source gate](../../../product/src/application/source-integration/source-integration.service.ts#L136) · [Store](../../../product/src/infra/source-integration/pg-source-integration.store.ts#L183)

**Tiêu chí chốt ECD-01:** Ghi đúng SHA, authenticated workspace, actor membership/role, workspace classification, source/provider mode, policy reason theo method, callback/custody/egress readiness và trạng thái job. Tái hiện qua UI và server trên cùng runtime. Tách bất thường cấu hình khỏi thiếu provider grant/app và chọn fallback đủ điều kiện khi có.

## D. Absorption MarCom-OS

Donor local commit và remote HEAD khớp `a5418ac723d906641adc519f1b7251be5e497d8d`. Donor ghi live với Meta và TikTok trong PostgreSQL, bao gồm reporting và lịch chạy. North Start dùng evidence donor để chọn code/fixture, sau đó đánh giá implementation riêng. Khi dùng source thuộc Adport, xác minh Apache-2.0/NOTICE theo tệp và lịch sử. Các thành phần nội bộ xử lý theo quyền sở hữu và điều kiện reuse ghi trong register. [Donor delivery state](https://github.com/phamdinhhai/MarCom-OS/blob/a5418ac/docs/delivery/CURRENT_STATE.md) · [Absorption ledger](05-marcom-os-absorption-register.md)

| Donor capability | Disposition và đích North Start | Kết quả / acceptance còn lại |
| --- | --- | --- |
| Meta ads entity fallback / account filtering, `mcp-live-runner.ts` | ADAPT_AND_REUSE → official Meta MCP adapter và Ads admission | Fixture xác minh tài khoản được chọn, báo cáo campaign một ngày đã hoàn tất theo timezone tài khoản, phân trang có giới hạn, currency, PostgreSQL readback, replay, revision và revoke. Entity hierarchy, backfill và kiểm tra live còn mở. |
| TikTok DCR/PKCE, report chunking và response lỗi, `mcp-live-runner.ts`, `mcp-operations.ts`, OAuth routes | CONTRACT_REFERENCE + ADAPT_AND_REUSE → OAuth custody, TikTok adapter | Có profile/fixture. WIP dùng URL authorize/token/register khớp metadata cho hai variant, test offline đã qua. Cần Layered/Flat negative cases, token rotation và dữ liệu báo cáo đến Ads. |
| Google tool alias, hierarchy, micros, `google-ads-mcp-adapter.ts` | ADAPT_AND_REUSE → dedicated Google MCP adapter | Adapter/fixture có sẵn. Pin thực tế upstream và dependency lock, chạy sidecar giám sát và test tokenless/MCC. |
| Credential CAS/reconnect + scheduler/backoff/sync receipt, `credential-rotation.ts`, `mcp-connection-store.ts`, scheduler/tick và sync routes | CONTRACT_REFERENCE + TEST_REFERENCE → vault, PostgreSQL jobs/checkpoint/receipt hiện tại | Validate atomic grant consume, credential version, retry/race, restart, stale worker, partial receipts và independent revoke. |
| Catalog/wizard, account filters và reporting views | UX_REFERENCE → Connections, Advertising & Campaigns | WIP có recommendation, account/date filters và tổng theo currency. G3 cần test click thật và destination thực trong emulator. |

## E. Provider readiness và bước đầu của OD-04

Cả bốn route ưu tiên đang chờ xác nhận workspace eligibility và credential qua UI trên runtime được kiểm soát. Bảng ghi loại bằng chứng cao nhất hỗ trợ kết luận hiện tại. Chi tiết contract/version và ngày kiểm tra nằm tại register provider.

| Provider | Method, hosting, authorization | Đường dữ liệu / evidence | Blocker và fallback |
| --- | --- | --- | --- |
| **Pancake Chat** | Page Access Token REST trước. Official MCP tại `https://mcp.pancake.biz/mcp` dùng Page/User Access Token và `X-Pancake-Read-Only: true`. | REST có fixture PostgreSQL và Inbox. MCP fixture nối discovery, kiểm Page, credential của wizard và worker sync; worker chỉ ghi message có ID nguồn. | Live cần kiểm chứng schema, lịch sử message, độ đầy đủ, transport, retention và redaction trên runtime pilot. Chat/POS/CRM có route và credential riêng. |
| **Meta Ads** | Provider-hosted MCP, Employee System User Token với `ads_mcp_management` + `ads_read`, hoặc User Token/OAuth đủ điều kiện. OAuth cần Meta app hợp lệ. | Fixture và PostgreSQL xác minh campaign daily Ads readback, scope tài khoản, replay, revision và revoke. | Backfill, ad-set/ad hierarchy, scheduled recovery và kiểm tra live. Native Marketing API fallback cần nâng khỏi v22.0 theo lịch Marketing. |
| **TikTok Ads** | Provider-hosted official Business MCP Layered, DCR/PKCE hướng ưu tiên. Flat, đúng audience MCP Token hoặc Business API là lựa chọn theo contract | Source + fixture cho profile/DCR/discovery. Donor có live evidence độc lập. Generic MCP sync North Start chưa làm Ads report | Verify authoritative metadata, consent/registration và named advertiser; durable refresh và report paging/chunk. Không dùng token Social/Shop. |
| **Google Ads** | Operator-hosted official MCP, xác thực North Start → sidecar và sidecar → Google Ads. Cloud Project access + OAuth/ADC theo upstream. | Dedicated adapter và fixture. REST OAuth đã bỏ yêu cầu Developer Token, có fixture discovery/MCC và bind credential trước Ads admission. | Managed sidecar, dependency pin, startup/restart, entitlement và service-account path còn mở. |

[Provider intelligence và currency](06-provider-intelligence-and-currency-register.md) · [Controlled pilot runbook](07-ecdoe-activation-and-live-pilot-package.md) · [Meta MCP auth](https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-get-started/) · [Google token migration](https://developers.google.com/google-ads/api/docs/api-policy/developer-token) · [Pancake MCP](https://docs.pancake.biz/pancake/st-f12/st-p3?lang=vi)

**Receipt P0:** Meta MCP trả counts từ xử lý báo cáo. TikTok MCP trả `FAILED/SYNC_NOT_SUPPORTED` với counts bằng 0 khi chưa có adapter báo cáo. UI đọc counts từ server và thể hiện số chưa biết. Meta và Pancake MCP đối chiếu tài nguyên direct-token với discovery trước khi bind. OAuth kiểm resource thuộc grant. Pending grant còn nằm trong Map, cần consume nguyên tử và lưu refresh/expiry qua broker. [MCP service](../../../product/src/application/integration/universal-remote-mcp.service.ts#L127) · [Sync handler](../../../product/src/application/integration/universal-remote-mcp-oauth.ts#L293) · [Worker](../../../product/src/application/integration/recurring-sync-worker.service.ts#L64)

**Admission P0:** Các lối ghi của `PgAdsReportingStore` kiểm synthetic credential. Đường Meta MCP đi qua `PgLiveAdsAuthority` và `PgLiveAdsReportingAdapter.admitReportingRow` riêng. Adapter ghi observation, delivery và revision trong cùng transaction sau khi kiểm credential và binding. Fixture PG chứng minh Ads readback, replay, revision, từ chối sai tài nguyên và không gọi provider sau revoke. Kiểm tra tiếp checkpoint khi gián đoạn giữa các batch, provenance theo method và overlap giữa MCP, API trước khi tổng hợp. [PG live adapter](../../../product/src/infra/integration/pg-live-ads-reporting.adapter.ts) · [PG fixture](../../../product/src/infra/integration/pg-live-ads-authority.integration.spec.ts) · [Ads bridge](../../../product/src/application/integration/ads-connector-destination.bridge.ts)

## F. Trải nghiệm và bằng chứng trực quan

Chromium đăng nhập Admin trên runtime fixture và mở catalog, chọn Pancake Chat qua UI. Screenshot phản ánh workspace test đang disabled, có kiểm tra lại và hướng dẫn thiết lập. Chứng cứ click qua auth, chọn Page đã cấp quyền, sync và native readback trên cùng runtime live còn chờ OD-04. [Catalog WIP](../../../product/.runtime-local/wip-20261213-53038f1/connections-catalog.png) · [Pancake WIP](../../../product/.runtime-local/wip-20261213-53038f1/pancake-connect.png)

| Hành trình | Bằng chứng hiện có | Còn phải thu trên candidate mới |
| --- | --- | --- |
| Catalog, banner, chọn method | Đã chụp catalog và tái hiện banner TikTok trên build sạch `53038f1`, PostgreSQL 16 và OIDC fixture, provider disabled. [Catalog](../../../product/.runtime-local/audit-20261213-53038f1/01-provider-catalog.png) · [Banner TikTok](../../../product/.runtime-local/audit-20261213-53038f1/02-tiktok-disabled.png) · [Ảnh Meta lịch sử](../../../product/.runtime-local/acceptance-r1/r1-epx-meta-calm.png) | Eligible fallback theo method, đo số thao tác và focus/keyboard/mobile. |
| Token form / OAuth | CP-03 lịch sử có Page Token form. Browser fixture từng gọi OAuth và acquisition qua API hỗ trợ. [Ảnh CP-03](../../../product/.runtime-local/acceptance-cp03/cp03-epx-pancake-direct-form.png) | DCR/redirect resume, contextual app config một lần, expired state và fallback từ UI. |
| Resource, sync, connection management, Ads và Inbox | Browser trên SHA sạch chạy native Inbox 3/3 và external synthetic readback qua fixture API. WIP có helper recommendation và Ads reporting. [Ads Meta/TikTok/Google](../../../product/.runtime-local/audit-20261213-53038f1/03-ads-synthetic-readback.png) · [Inbox](../../../product/.runtime-local/audit-20261213-53038f1/04-inbox-synthetic-readback.png) | Một chuỗi UI-only có chọn resource, receipt DB, Ads/Inbox, refresh page, sync lặp, reconnect, pause và revoke. Inbound evidence phân loại theo nguồn. |

## G. RCX, vận hành và AI

| Persona | Hiện có / khoảng trống | Exit cho RCX-08 |
| --- | --- | --- |
| Owner / CEO | Dashboard/funnel và collections theo scope. Số liệu chưa reconciled với duplicate history và dữ liệu Ads live. | Drilldown cùng filter, currency và nguồn. Phân biệt due, collected, attributed và UNKNOWN. |
| Manager | Manager→Sales, triage, SLA có evidence fixture. | Đề xuất/bàn giao, theo dõi acceptance, counts khớp drilldown, active policy xác thực 600/900 giây theo OD-05. |
| Marketing | Persona hiện dùng viewer có giới hạn. Ads fixture chưa chứng minh acquisition-to-sales. | Đọc Ads/sources/freshness đúng quyền. Đánh dấu quality và attribution chưa xác minh. Nếu thiếu capability hợp lệ, chuyển decision hiện có thay vì nâng quyền. |
| Sales | Daily loop và Customer 360 có browser fixture. | Nhận việc, liên hệ, cập nhật pipeline/action, xem lịch sử/đơn hợp lệ, kiểm role/direct URL, reload. |
| Customer Care | Dùng lại một phần luồng Sales. | Chứng minh conversation continuity và handoff hậu mãi theo customer scope, tách trách nhiệm hỗ trợ khỏi ownership cơ hội. |
| Administrator | Có evidence lịch sử về Keycloak/invite/setup. | Invite, đổi workspace và cấu hình connector đúng role, không có dữ liệu workspace khác. |
| Viewer | Navigation đã giảm quyền và bỏ revenue card. | Phiên Keycloak được cấp quyền xem hợp lệ. Deny ghi, route trực tiếp và API ngoài scope. |

Chạy hai profile General Sales và Education/Telesales. Tái diễn việc bàn giao bằng tài khoản thật được cấp role phù hợp. Đo thao tác, khả năng phục hồi sau refresh, báo lỗi và cách ly workspace.

`INT-01/02`: rehearsal trước ghi 1.252 mục khớp quy tắc trên 3 Lead, đề xuất giữ 3 và cancel 1.249. Đọc lại dry-run theo fingerprint trong DB runtime xác thực. Tính counts từ DB theo union và danh mục loại trừ rõ ràng, dashboard đang suy ra một bucket bằng phép trừ các nhóm chồng lấn. SLA dùng trạng thái policy persisted cùng workspace gate. `INT-03` cần OD-03 cho yêu cầu cancel audit append-only. [P0 rehearsal](01-p0-integrity-and-repair-rehearsal.md)

`AI-01/02`: draft-only, grounding và per-call estimate có source. Tiếp tục offline chất lượng, PII/citation, scope và durable pre-call reservation/circuit-breaker. Paid LLM thuộc OD-06. EPX sử dụng deterministic connector execution.

## H. CCX

Hiện có catalog cơ bản, order gross Lead-scoped, payment evidence và vòng lặp repeat/renewal. W0 RFC mô tả mở rộng, chưa có migration 057 trong candidate. Catalog UI và UX gắn Deal/Customer đang ở WIP.

- **P0 nếu đưa order WIP vào release:** API chấp nhận tùy chọn `dealId`/`customerId` sau khi kiểm Lead. Ràng buộc workspace và liên hệ với đúng Lead ở server/PG, kiểm atomic failure và tương thích các bản ghi hiện hữu. [Service](../../../product/src/application/revenue/revenue-continuity.service.ts#L115) · [Migration 049](../../../product/migrations/049_revenue_orders_payments_attribution.up.sql)
- **W1:** Catalog CRUD và read-only theo role trên contract hiện có, tiếp theo price snapshot/version. Sau OD-01/07 khi có semantic delta, quote tùy chọn và order lines, gross legacy tương thích. Direct customer order giữ đúng identity và không tạo Lead giả.
- **W2–W4:** OD-07 cho receivables, allocation, adjustment và Finance SoD. OD-08 cho goods/service fulfillment và inventory theo nhu cầu. Customer Care, commitments và renewal tiếp tục theo authority của customer/order.
- **G6/G7:** E2E Sales→Finance hoặc Manager, exact money/currency, price history, idempotency, no leakage, legacy backfill và rollback. Frozen invariants và open decisions theo canonical. [CCX RFC](04-ccx-domain-rfc.md)

## I. Decisions và rollback

Tại SHA candidate, canonical register đã ghi supersession có lịch sử cho CE-1/2, MM-1, ID-1/2, PM-1 và LG-1. Áp dụng các ADR đã duyệt, gồm phạm vi Native CRM và optional connected mode theo ADR-010, gắn với CAP-2026-12-08. Đây là hồ sơ lineage đã có. Business approval mới cho OD-01/07 phải ghi đúng phần CCX mở rộng vượt phạm vi đó. [Canonical decision register](../../canonical/OPEN_DECISIONS.md)

| ID | Tình trạng / hành động |
| --- | --- |
| OD-01 / 07 / 08 | Chốt semantic expansion, direct order, Finance SoD và fulfillment/inventory theo vertical slice. Catalog compatible tiếp tục. |
| OD-02 | Giữ #8 ở CP-01. Chuẩn bị candidate superseding có exact SHA, diff được review và mandatory CI. Protected merge và xử lý #8 cần quyết định Owner. Rollback deploy về build/DB tương thích đã xác minh. |
| OD-03 | Chỉ áp dụng khi có quyết định cho dry-run fingerprint cập nhật, backup/restore rehearsal, giám sát worker và cancellation append-audited. |
| OD-04 | Một package bốn provider với approve độc lập từng row, exact workspace, actor, method, resource, operations, time/window, retention, stop/revoke. Pancake-first cho lần thử đầu nếu đủ điều kiện. Rollback tắt scoped grants, revoke credential ở hai phía, fencing worker và giữ audit. |
| OD-05 | Scoped 600/900 được ghi nhận lịch sử ở workspace nghiệm thu General Sales. Xác minh evidence của phê duyệt và policy runtime trước khi tái dùng. |
| OD-06 / 09 / 10 | Paid LLM disabled. Production NO-GO. Cohort thực cần representative workspace, role, scope và feedback window đã xác nhận. Outbound provider mutations chưa có thẩm quyền. HubSpot deferred. |

## J. Checklist triển khai và giao việc

| Ưu tiên và lane | Việc thực thi kế tiếp | Điều kiện nghiệm thu / phụ thuộc |
| --- | --- | --- |
| P0 · L0/L2/L9 | Định danh runtime Owner và phục hồi scoped pilot. Áp dụng cùng effective policy cho Sync Health, eligibility và các đường job. | Xác nhận exact runtime/DB/Keycloak, membership và provider reason. Chạy lại deploy/restart và revoke assay trên workspace đã ghi scope. |
| P0 · L3b/L2 | TikTok MCP báo cáo campaign thực từ advertiser đã bind. Lưu OAuth grant và refresh phiên bản hóa. | Fixture Layered/Flat với phân trang và provider errors, receipt và Ads readback. Test consent live theo OD-04. |
| P0 · L3c | Compose sidecar Google Ads upstream đã pin và giám sát. | Startup/health/restart, read-only tools, egress, hai lớp xác thực và Cloud Project access. Native OAuth chạy độc lập. |
| P0 · L3a/L3d | Hoàn tất Meta backfill từng ngày và Pancake history/revoke. | Fencing khi gián đoạn, ID/row/receipt có provenance, repeat sync, rate limit, data freshness, browser readback. |
| P1 · L1/L4/L6 | Chạy đủ journey bảy persona, nghiệm thu giới hạn Sales/Viewer và cắt lát Quote → Order → Collection. | Tách vai trò khỏi persona, chạy General Sales và Education/Telesales, giữ RFC của commercial semantics mở tới khi được phê duyệt. |

Dùng mã backlog và gate sẵn có. ECD là tham chiếu yêu cầu mở rộng. Trạng thái kiểm thử engineering, usability, provider authorization, live, operations và UAT được ghi riêng.

| Phase / lane | Task đã giao hoặc bước tiếp theo | Dependency và acceptance |
| --- | --- | --- |
| **0. Baseline / L0, L9** · P0 | REL-01/02, OPS-01, ECD-01/03. Audit Git/CI/worktree hoàn tất. Runtime còn mở. Review hunk WIP so với checkpoint, chọn candidate hữu hạn với scope và receipt cần thiết. | Clean exact SHA, manifest API/UI, readiness, Keycloak, DB identity và 56 applied migrations, vault, worker, off-host restore theo scope. Engineering G0/G1 có thể tiến song song G3–G5. |
| **1. Policy & custody / L2** · P0 | EPX-03/04/05/06/12/17, OPS-02, ECD-02/03/12/13/14. Một owner cho shared contracts + migrations. | Actor/workspace/method/operation/credential/resource parity, callback reuse/replay/expiry, DB-scoped pagination, worker race/revoke, fixtures isolated. Exact sync receipt không suy từ discovery. |
| **2a. Pancake / L3d** · P0 | EPX-11/12/13, ECD-10/12/13. REST Page Token → conversation/messages → Inbox, MCP parity riêng. | G3 Page verify, provenance, chrono, replay, secure query logging và revoke. G4 chỉ sau OD-04 và PH4 gate phù hợp. |
| **2b. Meta / L3a** · P0 | EPX-08/12/14, ECD-04/05/07/12/13/19. Official MCP read reports, qualified native fallback. | Donor context/fields/queryability, dimensions/currency/timezone, no write tools, durable Ads readback. Marketing lifecycle regression. |
| **2c. TikTok / L3b** · P0 | EPX-09/12/15, ECD-04/05/08/12/13. Official DCR/PKCE, advertiser binding, report adapter. | Metadata Layered/Flat đã xác minh. Qualify authorize/registration/refresh, scope/audience, provider payload errors, reporting windows, native readback. Business API fallback riêng. |
| **2d. Google / L3c** · P0 | EPX-10/12/16, ECD-05/09/12/13/19. Managed sidecar và REST capability. | Pin commit and lock, MCP tool allowlist, trusted operator endpoint, no obsolete Developer Token, MCC/resource isolation, health/restart. |
| **3. EPX journey / L1, L9** · P0/P1 | EPX-01/02/04–07/18/19, ECD-06/11/15–20. Ba stage, authoritative recommendation, chọn data, connection lifecycle, Ads/Inbox entrypoints, user guides. | Per-method G3 UI-only with emulator. Kiểm fallback, resource scope, receipt, pause/retry/rotate/revoke, mobile/keyboard và accurate status/counts. |
| **3. RCX và integrity / L4, L5** · P0/P1 | INT-01–05, RCX-01–09. Luồng Manager/Sales và counts/SLA trước, sau đó Viewer, Care và Marketing. | G2 cả hai profile, bảy persona, exact role/workspace scope và ngữ nghĩa zero/disabled. Cancel lịch sử chỉ khi OD-03. |
| **3. CCX và AI / L6–L8** · P1 | CCX-01–08, RCX-10, AI-01/02. Catalog compatible, order association integrity, W1 RFC và deterministic eval. | No semantic changes ngoài scope ratified. G6/G7 theo wave CCX. AI gate G8 theo phase. |
| **4. Live qualification / L3, L9** · P0 từng provider | EPX-13–17, ECD-03/07–10/12–14. Bounded business resource, WIP một provider không chặn lane khác. | OD-04, G4 actual authorization → bind → initial data → product destination → revoke. G5 repeat schedule/restart/refresh/recovery. G9 Owner UAT/cohort. |
| **5. Convergence / L0, L9** | REL-02/03. So sánh scope và regression, 4/4 hosted CI đúng SHA, locale/collation PostgreSQL có hỗ trợ tiếng Việt, restore rehearsal, exact deployed identity. | OD-02 protected merge. Production chỉ khi G10 và OD-09. |

### Điều chỉnh áp dụng cho Master Directive

- Bản 1.0 là chiến lược và định nghĩa gate. Directive 2.0 ưu tiên cách thực hiện EPX. Sửa baseline và checklist tại register này bằng timestamp/SHA, cập nhật contract tại 05/06 và runbook tại 07. Dùng 02 cho registry capability/activation/lifecycle, 03 cho RCX, 04 cho CCX và bộ 07 của playbook cho decision IDs. Người phụ trách cập nhật đúng nguồn khi một task đổi trạng thái.
- Đưa ECD-12/13/14 lên đường găng chung. Chỉ đề xuất method theo business capability và workspace khi auth, runtime, resource và destination thực thi được. Tách preference MCP khỏi trạng thái setup/eligible/operational. Đặt mức post-callback durability theo restart và topology đã chứng minh.
- Giữ WIP theo ownership và rebase bằng chứng theo commit. Mỗi handoff có task ID, baseline, paths, diff, test, limitations, blocker, next action. Leader đối chiếu nguồn và QA độc lập trước khi mở gate. Khi thiếu credential, lane chuyển sang fixture, runbook hoặc phần độc lập.
- Workspace repo và workspace nghiệp vụ cần theo dõi riêng. Ổ D có khoảng 231 MiB trống sau checks và 145 worktree đăng ký trước lượt audit. 31 dirty, 38 clean có HEAD là ancestor của origin/main, 76 clean ngoài ancestry. Cả 38 có ignored paths cần kiểm tra trước khi reclaim. Lúc đo, máy còn khoảng 5,6 GiB RAM trống trên tổng 15,7 GiB. Bottleneck trước mắt là dung lượng ổ D. 60 thư mục dependency product và 21 frontend. Clean Git vẫn có thể chứa artifact/backup/runtime ignore cần giữ. Ưu tiên phân loại 38 để reclaim sau khi xác minh owner, process, ignored data và archive. Dùng một worktree tạm trên C cho build/DB/browser verification. Lưu bốn ảnh đã rà soát, sau đó dọn worktree và các database scratch. Giới hạn một writer mỗi worktree và đặt budget cho mỗi build/DB download trước khi mở lane.
- Ba subagent ban đầu kiểm tra (1) activation/runtime, (2) provider/donor và (3) RCX/CCX/AI. Lane (3) review CI, cập nhật frontend QA, review độc lập patch ECD-12 và ổn định phép đo concurrent lease trong integration test. Lane (1) thực hiện patch đối chiếu tài nguyên OAuth, 16 test tập trung và typecheck đạt. Lane (2) cập nhật 05/06, đối chiếu lịch sử donor, phát hiện fence synthetic đang chặn Ads live và sửa fallback TikTok theo metadata đã xác minh. Leader xác minh test và hợp nhất findings vào register. Các task kế tiếp trong bảng là trách nhiệm triển khai đã xác định theo lane, trạng thái thực thi ghi theo checkpoint.

### Nơi lưu các deliverable còn lại

| Chủ sở hữu | Nguồn hiện có | Bổ sung vào lần đóng gate |
| --- | --- | --- |
| L2 / L9 | [EPX backend matrix](02-epx-backend-and-provider-matrix.md), registry, credential broker và job contract | Effective policy theo operation, architecture lifecycle, sync contract và readback evidence theo từng Ads/Inbox method. Cập nhật sau ECD-02/12–14. |
| L3 / Provider Intelligence | [Absorption](05-marcom-os-absorption-register.md), [Provider register](06-provider-intelligence-and-currency-register.md) | Exact adopted commit, licenses/notice, contract drift dates và live evidence tier theo method. |
| L1 | [Connection guide](../../guides/integration-connection-guide.md) và 02 | UX recovery và tài liệu người dùng theo provider. Trình bày nơi lấy credential, data sync, phương thức thay thế, reconnect/revoke và đích dữ liệu sau G3. |
| L4 / L6 | [RCX](03-rcx-7-persona-matrix.md), [CCX RFC](04-ccx-domain-rfc.md) | Link hai profile và evidence từng persona, domain slice và authority. |
| L0 / L9 | Register này, [activation runbook](07-ecdoe-activation-and-live-pilot-package.md) và [CP-03 release package](../controlled-pilot-03/00-release-convergence-qualification.md) | Một Owner decision package khi đã có candidate và deployment scope để xác minh. Thêm exact SHA, scoped checks, rollback và kết luận từng gate. |

## Checkpoint 2026-12-11

Phần dưới lưu nguyên snapshot phục hồi trước audit. Các số liệu và trạng thái ở trên phản ánh lần quan sát ngày 13/12.


# Strategic Execution 2026-12-10 — Execution Recovery Register

**Document ID:** `01-execution-recovery-register`
**Prepared:** 2026-12-11
**Purpose:** Preserve an auditable recovery boundary for the strategic execution candidate. This is a register, not an approval, release declaration, or live-pilot proof.

## 1. Authoritative snapsho

| Item | Evidence / status |
|---|---|
| Candidate repository | `D:\AI-for-Enterprise\ns-integrated-candidate` |
| Candidate branch | `candidate/strategic-epx-rcx-r1` |
| Candidate `HEAD` | `77e9a6e7645acb247cc9fbb846e28f395da90f36` (`fix(epx,rcx): trigger calm unavailable view in disabled dev mode, remove viewer revenue card, strip md trailing spaces`) |
| Candidate working tree | **WIP / uncommitted: 56 dirty paths** at inspection. No source or canonical path was changed by this recovery task. |
| Comparison anchor | `origin/main` at `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93`; comparison anchor only, not a claim that candidate is releasable. |
| Isolated `a93ae09` | `a93ae097a5bb27908837e7efe00b8636b601faf0`, `fix(ecd-02): scope disabled provider activation`, branch `fix/ecd-02-scoped-live-activation`; registered in an isolated worktree. **Merge/rebase/integration status: UNKNOWN / BLOCKED pending owner verification.** |
| Runtime / live status | **UNKNOWN / BLOCKED.** Repository reads cannot establish running service, database state, credentials, provider reachability, pilot approval, or live verification. Existing registers explicitly state North Start `LIVE_VERIFIED = 0/17` until independently credentialed and verified. |

### Known commit chain and boundaries

The candidate history contains the recent strategic delivery chain `e12ac10` (EPX/RCX/CCX/P0 delivery), `e3fb5d4`, `452e6e0`, and `77e9a6e`. The isolated fix `a93ae09` is **not represented as an integrated commit in candidate `HEAD`** merely because its worktree exists. Treat it as a separate lane until a human owner records an integration commit and validation evidence. The earlier controlled-pilot baseline is `be8000c`; it is not evidence that the current dirty candidate or `a93ae09` is production-ready.

## 2. Dirty-tree reconciliation (preservation ledger)

The 56 paths are intentionally preserved as WIP and must not be discarded, reset, stashed, squashed, or selectively copied without the owning lane's approval.

- **50 tracked modifications:** integration connection guide; app shell/layout and design-system navigation/test; Ads pages/reporting; Education pipeline; integration connect wizard, steps, field input, guide drawer, integrations page, provider catalog, universal MCP panel, EPX eligibility/profiles/tests, MCP helper/tests; lead orders; governed MCP read; Google Ads/Pancake/POS/source-integration/universal MCP controllers; OAuth lifecycle E2E; ads protocol helpers/tests and connector registries/services; Google OAuth and service-account tests; integration eligibility; official MCP profiles; Pancake token/connector; provider-scoped activation; TikTok connector tests; universal remote MCP helpers/OAuth/service/tests; source-integration service.
- **6 untracked additions:** `docs/reports/strategic-execution-2026-12-10/05-marcom-os-absorption-register.md`, `06-provider-intelligence-and-currency-register.md`; Ads reporting helper/test; CRM `ProductCatalogPage.tsx`; EPX recommendation helper/test.

This grouped ledger is reconciled against the read-only `git status --short` count of 56. The exact machine-readable path list remains the candidate worktree's status output; this document does not claim that any dirty path is tested, reviewed, merged, or safe to delete.

## 3. Lane ownership and handoff

| Lane | Ownership boundary | Current evidence | Next owner action | Gate |
|---|---|---|---|---|
| **Lane 1 — MARCOM-ABSORB-CURRENCY (`ECD-04`, `ECD-05`, `ECD-19`)** | Provider contracts, currency/reporting truth, MarCom-OS absorption decisions. | Registers `05` and `06` are source/official-doc audited; candidate live verification remains `0/17`. | Integration owner must implement or explicitly defer each remediation; provider owner must independently test with North Start custody. | No donor live status, vault, customer data, or credentials may cross this boundary. |
| **Lane 2 — EPX / RCX** | EPX eligibility, provider connection UX, truthful unavailable/blocked states, RCX operator surfaces. | `e12ac10` and `77e9a6e`; loopback/regression evidence only. | UX/integration owner reconciles dirty changes, runs required tests, and records exact result. | Do not label synthetic/loopback evidence as live. |
| **Lane 3 — CCX / MarCom absorption** | Product/catalog and commercial-context research absorption. | `04-ccx-domain-rfc.md` and untracked `ProductCatalogPage.tsx` indicate WIP scope. | CCX owner decides additive vs owner-gated semantic changes; preserve canonical boundaries. | No canonical semantic mutation or open-decision resolution. |
| **Lane 4 — P0 repair / integrity rehearsal** | Duplicate work-item dry-run and governed repair evidence. | `01-p0-integrity-and-repair-rehearsal.md` says dry-run/read-only and OD-03 is required before apply. | Ops/data owner preserves dry-run fingerprint and obtains explicit authorization before any apply. | No mutation against `north_start_op` from this task. |
| **ECD-02 isolated lane (`a93ae09`)** | Disabled-provider activation scope fix. | Commit exists in separate worktree; candidate integration is not established. | Owner reports clean status, review, cherry-pick/merge decision, and targeted tests. | Treat as isolated WIP; no implicit promotion. |

Owners here are **lane roles**, not invented individual assignees. Assignment identity, pilot permission, and transition authority remain owner-controlled/open where not evidenced.

## 4. Preservation and non-escalation rules

1. Preserve candidate `77e9a6e` and all 56 dirty paths as an explicit WIP snapshot. Do not overwrite, reset, clean, or rebase the candidate to make this register fit.
2. Preserve `a93ae09` as a separate isolated status until its owner proves ancestry, clean/dirty state, review result, and tests. Do not infer merge status from a branch/worktree listing.
3. Do not modify `docs/canonical/**`, source code, migrations, credentials, vaults, database volumes, or runtime configuration. This task creates this report only.
4. Keep raw/immutable evidence and provenance. Do not fabricate provider rows, currencies, attribution, live accounts, successful OAuth, or runtime health. `UNKNOWN` is a valid surfaced result.
5. Keep AI draft-only and commercial actions governed. No autonomous activation, mutation, repair apply, credential entry, or provider write is authorized by this register.
6. Donor MarCom-OS evidence is reference/absorption evidence only. Never copy secrets, vaults, customer data, or donor `LIVE_VERIFIED` claims into North Start.
7. Open decisions and frozen invariants remain unchanged. This register does not decide CE-1, CE-2, MM-1, ID-1, ID-2, PM-1, or LG-1.

## 5. Exact evidence boundary

**Read-only repository evidence supports:** candidate branch/commit identity; the count and categories of dirty paths; commit subjects/statistics; existence of the isolated `a93ae09` worktree/branch; the scope and evidence-class statements already present in registers `01`–`06`.

**This task does not establish:** clean working trees for other worktrees; whether `a93ae09` has been cherry-picked or merged; CI or local test/build success; running process health; PostgreSQL contents or migration state; credentials; provider endpoint reachability; OAuth completion; live Ads/Pancake/TikTok/Google data; pilot authorization; production readiness; or business outcomes. These are **UNKNOWN / BLOCKED** until independently evidenced by the responsible lane owner using approved, read-only or explicitly authorized procedures.

**Evidence class:** repository/source-audited recovery register only. The timestamp is preparation time, not a runtime observation time.

## R3.1 checkpoint — I-05 and Pancake REST selected path

- Candidate `3e9237928e442b7f82b0e6bfce28e9940ca5efe1` contains the I-05 in-memory attribution ordering fix and the selected Pancake retained-history authority closure. R2 rollback remains `9441b9707b10bb831bb88f5d0617363c676b6f8a`.
- Hosted CI [49100384517](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49100384517) passed all four jobs, including PostgreSQL integration and coverage. The previous `49093145098` coverage failure is retained as historical evidence and is not relabeled.
- I-05 root cause was equal `computedAt` timestamps combined with UUID tie-breaking in the in-memory attribution history. The fix preserves append order for equal timestamps. Focused revenue and PostgreSQL store tests pass. PostgreSQL hosted integration and coverage pass on the candidate.
- Pancake acquisition remains strict on active connection, active credential, expiry, capability and live mode. Retained reads use durable connection/Page/connector and authorized non-synthetic envelope provenance, with workspace and actor/Lead RBAC. Expiry, pause and local revoke deny new acquisition while authorized retained history remains readable through service and browser session projection.
- Pancake G3 remains synthetic-only evidence. G4 is `AWAITING_OWNER_AUTHORIZATION` and requires the exact OD-04 row in the activation package. No provider credential or live request has been used.
- Runtime must be rebuilt once after the final evidence/docs commit. Until then, any served artifact from `7fcbfec` is historical runtime evidence and must not be labeled as the current candidate.

## R3.2 pilot enforcement — 2026-12-13

- Candidate `10cae910edf59effd1840c122bf1ef6dd7a5ea11` adds exact conversation transport enforcement for the proposed Pancake row. Targeted sync requires one conversation ID and a message cap from 1 through 20.
- Targeted reads use the conversation-specific endpoint before admission. The implementation rejects foreign Page/conversation/message identities and provider responses exceeding the approved message bound. The page list endpoint is not used for targeted reads.
- Focused Pancake tests pass 11/11. Hosted CI [49126535947](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49126535947) passed Product PostgreSQL/coverage, Browser, Frontend and Focused J02/Ads jobs.
- This closes the previously identified local-filter-after-list gap for the implemented transport. G4 remains `BLOCKED_ENGINEERING` until the exact current official contract and OD-04 are recorded. No live credential or provider request was used.
- Durable PG attribution ordering remains an open semantic successor. The accepted in-memory I-05 fix is not described as durable ordering closure.

## R2 checkpoint update — 2026-12-13 runtime recovery

- Candidate `candidate/strategic-epx-rcx-r1` is clean at `f209fcffc522a63c30734ebf950e18c9000e141c`. Remote `candidate/strategic-r2-operational` points to the same SHA. Secret-free recovery checkpoint `734fe6fd46408371896781aed85f234504031bed` remains at `checkpoint/r2-operational-20261213`.
- Hosted CI run [49081739293](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49081739293) completed successfully. Product, browser operator, frontend build/contract and focused J02/Ads PostgreSQL jobs are green for this SHA only.
- Owner Docker Desktop was enabled after explicit confirmation. Only the owned North Start containers `ns-op-pg-55460` and `ns-op-kc-keycloak-1` were started after inspection. PostgreSQL identity is `127.0.0.1:55460/north_start_op`, PostgreSQL 16.15, 56 applied migrations. Keycloak issuer discovery is HTTP 200 at the configured `north-start` realm.
- Exact candidate artifacts were rebuilt at code SHA `f209fcffc522a63c30734ebf950e18c9000e141c`. After the docs-only evidence commit `c89abced39b2f14f33dc6e6e7443907cfded418e`, backend and frontend were rebuilt again so the running local artifact identity matches the current exact HEAD. Frontend remains 67 assets with `index.html` SHA-256 `c9fdeb59bf44bffb1f47f3e12221a432748afbf76c3f273a373b89b0bd7483fb`.
- Local Owner runtime is operational with outbound provider execution explicitly disabled. API readiness and `/v1/app/` return HTTP 200. Managed sync worker heartbeat is fresh. Credential custody and browser session custody report PostgreSQL-backed modes.
- This establishes engineering convergence and local operational product evidence. It does not establish live provider authorization, live readback, recurring live sync, Owner acceptance or production authorization.


## R3 checkpoint — G3 Pancake và ECD-02 focused patch (2026-12-13)

- G3 Pancake fixture browser journey PASS trên DB riêng qa_browser_r3_pancake, đã drop sau test. Receipt, repeat, restart, revoke và foreign-workspace denial đạt; liveProviderCalls=0, liveCredentialUsed=false. Evidence sanitized bị ignore tại product/.runtime-local/r3-20261213-g3-pancake.json.
- Security successor 67104cc và docs checkpoint 845b28a đã được đẩy lên candidate/strategic-r3-security. CI 49092004049 xanh cả Product, Browser operator, Frontend và Focused J02/Ads.
- Scoped expiry fail-closed và retained Pancake history predicate đã có focused coverage. ECD-02 vẫn OPEN do PostgreSQL source-intake integration chưa chạy với TEST_DATABASE_URL, pending MCP grant còn process-local, và local revoke/retained-history semantics cần thêm kiểm chứng.
- Runtime rebuilt từ 845b28a với PostgreSQL custody, 56 migrations, worker heartbeat fresh và provider execution disabled.



## R4 checkpoint — 2026-12-14

- Baseline source c820b49fa68189ebe08a763662cefc24e95ac532 remains the verified R3.2 candidate. Owner runtime remains intentionally on R3.1 artifact b110d40, with provider execution disabled. No runtime restart or live credential action was performed in this checkpoint.
- A compatible CCX slice adds Product Catalog status filtering (all, active, inactive) and corrects Vietnamese labels. Commit b22a228e44f9e8613781c8fe54858ddac11f8fda; frontend contract suite 98/98 and typecheck pass.
- TikTok native reporting is an implemented fixture/native slice with advertiser context, campaign/ad group/ad pagination, bounded parsing, currency/timezone/date validation, credential fencing and idempotent Ads admission. Focused application tests pass 4/4. PostgreSQL integration remains hosted-CI dependent. Universal MCP reporting remains REPORTING_NOT_SUPPORTED.
- Durable pending OAuth is not closed. OAuth state custody is encrypted PostgreSQL and single-consume, but exchanged access/refresh tokens and discovered resources remain process-local in PendingOAuthGrantStore/PendingMcpGrantStore. No fake durable store was added.
- R4 direction keeps Pancake exact transport bounded but G4 remains blocked on official OpenAPI retrieval/parameter semantics and recorded OD-04. Global ECD-02 remains OPEN, paid AI disabled, provider mutations unauthorized and production NO-GO.

## R4.1 implementation checkpoint — 2026-12-14

- Candidate code is `dac127db053326cfb498ed10407ee5893ba56ed8` on `candidate/strategic-r4-commercial`. The TikTok MCP adapter is integrated into the existing Universal MCP → Ads destination path.
- TikTok MCP now performs advertiser discovery/resource fencing, read-only tool allowlisting, campaign daily report calls, bounded pagination (4 pages × 100 rows), date/currency/timezone validation, provider-error and duplicate rejection, sync-grant rechecks, credential-version fencing, checkpoint leasing, binding admission and Ads `persistBatch` readback.
- Focused local validation is typecheck plus 8 TikTok/Universal MCP tests. Hosted CI is [49195531092](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49195531092) and remains the authoritative full PostgreSQL/browser gate for this successor.
- Durable exchanged OAuth grant custody is not implemented. Pre-exchange OAuth state remains PostgreSQL-encrypted and single-consume, while exchanged access/refresh payloads and discovered resources remain process-local. This is an engineering blocker for OAuth live qualification, not an external provider blocker.
- Runtime remains on `b110d40` with provider execution disabled because local capacity is approximately 6.6 GiB on C. No runtime rebuild, migration or live credential action was performed.

## R4.2 checkpoint — 2026-12-14

- Candidate `4782ed1136c5c144f3786e3c3d69e4071dcd4d79` integrates the CCX immutable product price history slice and migration `057_crm_product_price_history`. Hosted CI `49205270908` passed all four jobs, including PostgreSQL integration and browser gates.
- Product price revisions persist workspace/product scope, minor-unit amount, currency, effective timestamp, actor and creation timestamp. Catalog price/currency edits append a revision. Existing orders remain unchanged. Authenticated API `GET /v1/crm/catalog/:productId/price-history` and Product Catalog history dialog are integrated.
- TikTok MCP adapter remains fixture/native implementation on the candidate. Durable OAuth exchanged-grant custody is still not implemented. Pre-exchange state custody remains PostgreSQL encrypted and single-consume; exchanged payloads remain process-local.
- Owner runtime remains on `b110d40` with provider execution disabled. No local rebuild or migration was applied to the operational database. Current capacity requires avoiding further large local writes.
