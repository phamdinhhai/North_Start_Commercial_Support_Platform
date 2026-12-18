NORTH START — INTEGRATED PRODUCT & ENGINEERING REVIEW
Codex × Antigravity — Runtime Integration, Connected Data & AI Core Brain
Ngày: 18/12/2026 (ICT)
Phạm vi: North Start Commercial Support Platform — không phải MarCom-OS.
Tính chất: Owner review và chỉ thị thực thi nối tiếp, bổ sung cho Execution Order V2, P0 Connected Data Quality, Connected Platform Deep Review, Adaptive Data Acquisition Addendum, GR03 và PDX.
Verdict đề xuất: ACCEPT ENGINEERING CHECKPOINTS WITH RESIDUALS — INTEGRATED PRODUCT ACCEPTANCE OPEN — LIVE EXECUTION & PROMOTION HOLD.
Tài liệu gồm hai phần: A — đánh giá dành cho Owner; B — Execution Continuation bằng tiếng Anh để giao trực tiếp cho Codex và Antigravity. Phần B là chỉ thị engineering đề xuất, không tự mở bất kỳ Owner Gate nào.

PART A — OWNER PRODUCT & ENGINEERING REVIEW
1. Executive assessment
Cả hai Agent đã tiến bộ rõ rệt về persistence, data integrity, media, acquisition và AI Core Brain. Tuy nhiên, trạng thái hiện tại vẫn chưa chứng minh được toàn bộ Product đã sử dụng các thành phần mới trên đường thực thi thực tế. Cần phân biệt:
1. Component implementation: class, function, schema hoặc UI đã tồn tại.
2. Offline contract verification: kiểm thử logic với mock hoặc fixture.
3. Durable storage verification: kiểm thử PostgreSQL, transactional state, restart/recovery.
4. Composed Product verification: frontend, authentication, backend, worker, PostgreSQL cùng chạy qua đường Product thật.
5. Bounded live qualification: provider thực, resource thực, scope đã được Owner phê duyệt, đối soát nguồn.
6. Operational qualification: đúng candidate, migration, build, runtime, rollback và Owner promotion authorization.
Không dùng kết quả ở tầng thấp thay thế cho tầng cao. Không chấp nhận “all scope completed” khi các yêu cầu composed execution hoặc live qualification còn mở.
2. Candidate identities & independent GitHub verification
Repository: https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform
Hạng mục	Identity / kết quả	Phạm vi bằng chứng
Common base	cb2dc6cd13d22139c83b1ac131e4c7473a297e29	Baseline trước hai delivery mới
Antigravity candidate	d4c861855b876a99c2b2264f44b299453408b6dc	Remote branch được kiểm tra độc lập
Remote branch	candidate/gr03-pdx-integrated	Trỏ tới d4c8618 lúc kiểm tra
Hosted CI	50209479746: 4/4 SUCCESS	Kiểm tra độc lập bốn job
Antigravity diff	3 commits, 29 files	So sánh trực tiếp với common base
Codex report SHA	72ad6b9	Trong 00-integrated-checkpoint.md
Codex final reported SHA	f6de6184b9f9f5c38db70d1f361ba862df5ecfd8	Local report; GitHub trả no commit found tại thời điểm kiểm tra
Codex worktree	D:\AI-for-Enterprise\ns-dec18-ai-integration	Theo báo cáo mới; cần thống nhất với worktree được Antigravity nhắc đến
Antigravity worktree	D:\AI-for-Enterprise\ns-gr03-pdx	Theo báo cáo
Commercial Stable	b426fba, port 3000, schema 070	Agent báo không thay đổi; chưa kiểm tra local runtime độc lập
AI Lab	port 3100	Chưa có bằng chứng chạy đúng candidate Codex mới
Operational DB	north_start_op, port 55460	Theo báo cáo, không ghi dữ liệu
- CI: https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50209479746
- Diff: https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/compare/cb2dc6cd13d22139c83b1ac131e4c7473a297e29...d4c861855b876a99c2b2264f44b299453408b6dc
Antigravity báo 2.674 unit tests, 92/92 PostgreSQL 16 suites (0 skip), 125/125 frontend contracts, dependency audit 0 waiver và backup/restore rehearsal. Đây là số liệu được Agent báo cáo; việc xác nhận CI 4/4 không đồng nghĩa với việc reviewer đã chạy lại hoặc đọc từng kết quả test.

Kết luận: chưa có một candidate tích hợp duy nhất được xác minh chứa toàn bộ phần mới của hai Agent. Không promote riêng lẻ hai nhánh. Không coi common base là đã chứa các thay đổi mới.
3. Antigravity — tiến bộ thực tế
Migration 071_durable_adaptive_acquisition_and_media bổ sung bảy bảng:
Bảng	Vai trò
adaptive_acquisition_route	Tuyến thu thập và qualification
adaptive_acquisition_job	Job, checkpoint, lease, fencing
adaptive_route_receipt	Receipt append-only
adaptive_reconciled_record	Dữ liệu hợp nhất và conflict
media_asset_record	Media metadata và cached content
lead_form_schema_revision	Phiên bản form
lead_form_submission_receipt	Lead submissions
Các cải thiện được báo cáo/quan sát trong source: PostgreSQL stores thay cho trạng thái in-memory ở các thành phần mới; lease/fencing và terminal states; revision-aware reconciliation; 22 data streams thay vì 3 nhóm; Pancake resumable history fixture 250 messages/3 batches; commercial intake policy; media store và UI viewer; Lead Form durable store; OD-03 dry-run và OD-04 decision packets; browser harness. Migration được bổ sung vào restore inventory.

Đây là nền tảng tốt. Không phủ nhận những kết quả unit/integration tests đã đạt. Tuy nhiên, còn các finding sau.
4. Critical findings — Connected Data & Adaptive Acquisition
AG-01 — P0 Runtime composition / orphaned components
Diff 29 files có các PostgreSQL stores mới nhưng không thể hiện thay đổi composition root, connector dispatcher, worker runtime hoặc controller tương ứng để chứng minh các store mới đã thay thế implementation cũ trên đường Product. Đây là khoảng trống bằng chứng và cần kiểm tra call graph toàn repository, không mặc định mọi store hoàn toàn không có caller.

Acceptance bắt buộc: Scheduler → route selection → authorization → dispatch → provider adapter → raw receipt → normalization/reconciliation → canonical projection → API → browser/AI. Dùng actual NestJS composition, PostgreSQL và worker; synthetic provider transport được phép cho offline acceptance. Không chỉ instantiate class riêng trong test.
AG-02 — P0 Commercial intake policy chưa áp dụng vào nơi tạo Lead
product/src/application/source-integration/commercial-intake-policy.ts có chính sách hợp lý cho support, identity quarantine, existing Customer/Lead và new commercial opportunity. Nhưng đường intake được kiểm tra trong product/src/infra/source-integration/pg-source-integration.store.ts vẫn tái sử dụng Lead theo conversation, nếu không có thì gọi createLead(...). Policy mới chưa được invoke tại đường code này.

Rủi ro: vẫn tạo Lead cho hội thoại hỗ trợ, theo dõi đơn hoặc hội thoại chưa có nhu cầu thương mại; thiếu conversation ID vẫn có nguy cơ tạo Lead không đúng. Cần làm Conversation và External Contact tồn tại độc lập với Lead, thiết kế conversation/media RBAC riêng, không tạo Lead chỉ để phân quyền.
AG-03 — P0 Pancake resumable history chưa chứng minh end-to-end
runPancakeResumableHistoryBatch() nhận fetchConversationDirectory, fetchConversationMessages, fetchCustomerProfile dưới dạng dependency. Fixture 250 messages chứng minh phân batch, không chứng minh provider adapter thực, checkpoint transaction và canonical persistence đã nối đầy đủ.

Cần kiểm thử cursor/offset dịch chuyển khi có message mới, conversation thay đổi thứ tự, duplicate/out-of-order, repeated cursor, source retention, thiếu identity, malformed timestamps, restart giữa batch, quyền bị thu hồi. Phân biệt cap mỗi batch với tổng lịch sử. Không tự tuyên bố đầy đủ lịch sử khi denominator UNKNOWN.
AG-04 — P0 Live authorization phải fail closed
Trong pg-adaptive-acquisition.store.ts, revalidateDispatchAuthority() kiểm tra credential trong if (cred) và kiểm tra sự tồn tại của authorization_grant_ref, nhưng chưa thể hiện đầy đủ việc từ chối credential thiếu hoặc resolve grant thật. Cần xác minh route có connection, credential hợp lệ, exact grant đang active, đúng workspace/provider/resource/operation/date/data scope, deadline, request/byte budget và kill switch. Không dùng route qualification hoặc chuỗi reference làm authority. Phải tách quyền chạy bounded live qualification khỏi trạng thái operational QUALIFIED_LIVE để tránh circular prerequisite; qualification grant riêng, không tự cấp operational enablement.

Đây là finding source-level, chưa chứng minh exploit trên operational runtime. Live routes vẫn đang khóa theo báo cáo. Sửa trước OD-04.
AG-05 — P0/P1 Media retrieval, security và lifecycle
PgMediaAssetStore là tiến bộ về persistence. Tuy nhiên fetchMediaWithRedirectGuard() được kiểm tra dùng injected fetcher và arrayBuffer() rồi mới kiểm tra byte limit; cần chứng minh production transport thực sự enforce DNS/IP và redirect rules, streaming hard cap trước khi tải toàn bộ, timeout/cancellation, host allowlist và cumulative budget. Không gọi helper URL validation riêng lẻ là đủ bảo vệ SSRF toàn pipeline.

streamAuthorized() cần actual authenticated HTTP route, quyền trên source conversation/customer/creative, không chỉ Lead ID được caller truyền. refreshExpiredUrl() cần upstream-authorized refresh, không chỉ cập nhật URL do caller cung cấp. TTL cần scheduled cleanup hoặc cơ chế bảo đảm xóa cache đúng hạn kể cả khi không có người truy cập. Tách upstream expiry, cache expiry, retention, revoke. Không được trả signed URLs hoặc secret vào DOM/log không cần thiết.
AG-06 — P0 Integration Center vẫn static
AdaptiveRouteCoverageCard.tsx sử dụng DEFAULT_ADAPTIVE_ROUTES gồm 3 route hardcoded; onProposeRepair chỉ setProposedRouteId(routeId) và hiển thị local feedback. Chưa có API call, durable proposal, audit hoặc scheduler dispatch ở đường UI này. Thay bằng dữ liệu backend theo workspace; proposal phải lưu bền vững, có approval/policy, receipt và lịch sử. Không tự gọi live từ nút đề xuất.
AG-07 — P0 Inbox read model chronology & authorization
conversationPage() vẫn dùng min(r.created_at) cho sort time và message rank theo thời gian tăng dần. Cần latest activity sort, lấy newest page mặc định rồi load older; stable cursor, source-time validity, không biến ingestion time thành source time. Kiểm tra visibility của conversation không có Lead và quyền truy cập khi re-link/revoke.
AG-08 — P0 Ads scope chưa nhất quán mặc định
Ảnh Ads: KPI Meta 2.600.000 VND, 90.000 impressions, 1.800 clicks, CTR 2%; bảng chứa cả Meta và TikTok. Nút “Có 2 phạm vi · Bấm để lọc bảng theo thẻ KPI” chưa đạt yêu cầu shared scope mặc định. Cần chung effective scope cho KPI, chart, table, export, drill-down và Copilot; nếu không thể cộng gộp vì currency/timezone/attribution thì tách rõ từng nhóm, không tạo tổng giả. Thêm scope identifier, pagination consistency và weighted metric semantics.
AG-09 — P1 Adaptive acquisition breadth & route effectiveness
22 stream gồm 8 Pancake, 7 Meta, 7 TikTok; 0/22 live-verified trong checkpoint này. Pancake còn thiếu hoặc chưa phân tách Page directory, posts/comments, notes, call logs, staff performance, ad referral, POS catalog/inventory, CRM. Statistics chưa triển khai. Các stream đang mô tả REST/SDK/MCP chủ đạo; chưa có comparative measured evidence cho webhook, scheduled export, browser-assisted native export, ELT và Sheets/Lark. Tiếp tục mapping toàn bộ Deep Review, không thu hẹp mục tiêu thành 22 stream hiện tại.
5. Visual Product acceptance — bốn ảnh mới
Các ảnh được cung cấp:
- 01-inbox-customer-first-and-media.webp
- 02-inbox-media-lightbox.webp
- 03-ads-named-campaigns-and-parity.webp
- 04-integrations-adaptive-routes.webp
5.1 Inbox
Đã cải thiện customer-first title, nội dung sạch HTML, Lead chips, image inline/lightbox, attachment card và source timestamp. Tuy nhiên ảnh vẫn có technical Page/conversation ID, UNKNOWN, thiếu avatar, profile, notes, tags, assignee, actual conversation history và nhiều trạng thái nghiệp vụ. Audio hiện 0:00 / 0:00; chưa chứng minh playback. Video chưa được chứng minh. AI Customer Brief là khu vực hướng dẫn, chưa chứng minh model-generated intelligence.

Target UX: ba cột sử dụng được hàng ngày. Cột trái có avatar, customer name, preview, latest activity, Page/channel, unread/assignment/tags nếu nguồn hỗ trợ, search/filter. Cột giữa có conversation header, timeline mới nhất, load older, date separators, normalized messages, image/video/audio/file/sticker viewer, unsupported/expired states. Cột phải có provisional Contact/Customer 360, verification, nguồn liên hệ được phép, tags, assignee, active opportunities, lịch sử Lead gọn, tasks và AI brief có evidence khi enabled. Ba vùng cuộn độc lập; desktop/laptop/tablet/mobile; kỹ thuật chi tiết đưa vào expandable view; send vẫn disabled theo gate.
5.2 Marketing Intelligence
Campaign name và aggregation đã xuất hiện. Chưa đạt workspace mục tiêu: shared scope mặc định, CPC/CPM/CPL/results khi đủ dữ liệu, trend, period comparison, account breakdown, full hierarchy drill-down, creative library, customizable columns, business-facing data quality, AI recommendations. Không giả lập capability chưa có dữ liệu.
5.3 Integration Center
Ảnh có route status, coverage UNKNOWN và nút đề xuất bù. Nhưng chỉ là static component như AG-06. Mục tiêu Product: trạng thái route thật theo connected account/resource, stream coverage, freshness, job history, failure reasons, missing partitions, receipts, durable repair proposals, approval và execution status. Denominator UNKNOWN không đồng nghĩa zero hoặc complete.
6. Browser evidence — phân loại lại
manifest.json ghi headSha=cb2dc6c, fixtureMode isolated_ephemeral_loopback_built_dist, trong khi final candidate là d4c8618. Có thể capture từ dirty worktree hoặc dist không bind cùng SHA; chưa xác định nguyên nhân chính xác. Cần rebuild clean và capture lại.

Trong frontend/scripts/connected-data-browser-evidence.mjs, harness tạo local mock HTTP server với convItem, adsRows, adsSummary và fabricated session. Image brochure có chữ “Verified Media Asset · PgMediaAssetStore” thực chất là inline SVG data URI. Audio source là http://127.0.0.1:0/voice.ogg; assertion chỉ đếm audio element. PDF card không chứng minh file download thật. Đây là Chromium screenshot thật của frontend, không phải bằng chứng media bytes đi qua PostgreSQL hoặc actual OIDC/NestJS backend. Không quy kết làm giả ảnh; cần đặt nhãn bằng chứng chính xác.
Evidence	Verdict
Frontend renders and lightbox on fixture	PASS
Campaign names in fixture	PASS
Audio element	PASS presence only
Audio/video playback, file download	NOT VERIFIED by these screenshots
PostgreSQL media-to-browser path	NOT VERIFIED by this harness
Adaptive route UI uses durable data	NOT MET in inspected path
Exact final candidate visual evidence	OPEN
Actual composed application browser acceptance	OPEN for these new journeys
Retain fixture harness as a frontend regression suite. Add composed browser acceptance using actual application and isolated PostgreSQL, fixture provider only at external boundary. Assert image bytes/hash and decoded dimensions; playable audio/video duration >0 and advancing playback; PDF content/download; expired/revoked access; authenticated actor; actual query and database receipts. Capture full manifest with Git SHA, dirty state, backend/frontend hashes, schema, profile, fixture IDs, test results, viewport and timestamps.
7. Codex — AI Core Brain review
7.1 Model Management
Codex reports migration 090_ai_model_management, PostgreSQL-backed CRUD/assignments/disablement and removal of process-local Map from integrated service. Good architectural direction. Endpoint test still policy/transactional check without actual HTTP challenge. Need true synthetic loopback communication, secure credential references, runtime selection, restart and multi-process persistence tests, reachable admin journey, actual disabled/revoked route rejection. Distinguish configured, schema validated, offline adapter contract verified, synthetic endpoint verified, live verified, task-qualified, enabled.
7.2 Actual model invocation
Codex reports Core Brain now invokes ModelProvider for structured planning and grounded synthesis with governed tool selection, cancellation and draft-only mode. This is a material improvement over keyword routing. The final source SHA was not available on GitHub at review time; cannot independently confirm current implementation details. Focused tests 11/11 and typecheck/architecture check reported PASS; not substitute for actual composed multi-step journey.

Target: natural language → context → authorized model route → model-generated plan/tool call → typed tool validation → authorized canonical data → continuation → grounded synthesis → claim/citation validation → typed output/receipt. Prove multiple tool iterations, cancellation, budget, unknown/malformed tool rejection, context isolation, disablement/revocation during execution, honest execution mode. Native provider packages/adapters for OpenAI, Anthropic, Gemini, OpenRouter, generic compatible and local LLM remain required under V2. No hosted inference without OD-06.

Example cross-module journey: “Vì sao chi phí quảng cáo tuần này tăng nhưng số khách đăng ký giảm?” → ads comparison → acquisition → conversation insights → sales funnel → enrollment/revenue evidence → comparable scope → grounded hypotheses and proposed actions. Model cannot invent causal certainty or unauthorized facts.
7.3 Semantic intelligence
E5 and mMARCO actual local inference smoke reported PASS in two fresh processes, 384-dimensional embeddings, stable reranking, networkCalls=0. This resolves earlier artifact availability concern at smoke level. Still need app-connected retrieval, durable index, candidate union/reranking, permission revocation, stale index recovery, independent RAG evaluation. Evidence conflict fix for ≥2 candidates and three-authority regression reported; still need locked OD-06 corpus retest, including citation residual 8/10 from prior checkpoint, and independent adversarial variants. Do not tune against fresh holdout.
7.4 Candidate integration
Report SHA discrepancy 72ad6b9 vs f6de618; final remote not found at review time; no Hosted CI for Codex checkpoint. Need push correct branch and executable SHA, verify ancestry, merge/cherry-pick without losing Antigravity changes, migration 071/090 ordering and compatibility. Register tables in backup/restore inventories. Check all previous V2 workstreams and maintain isolation; no promote from unverified local SHA.
8. OD-03 — Historical Lead repair
New read-only report counts 489 total lead rows (462 receipt-seeded, 27 native CRM), 620 receipts, 60 conversation groups, 0 source_episode_link, 1,376 total WorkItems, 100 attached to receipt-seeded Leads, 16 Customer links on native Leads only.
Group	Conversations	Receipts	Leads	Surplus N-1	WorkItems
Single Lead, no action	31	41	31	0	0
Candidate safe append-only consolidation	21	353	318	297	0
WorkItem reparent review	8	226	113	105	100
Total	60	620	462	402	100
297 candidates are approximately 73.9% of estimated surplus, not proof of 297 duplicate customers or permission to delete. 60 conversation groups are not necessarily 60 genuine commercial opportunities.

Residuals:
- Previous report 468 total Leads, 104 WorkItem dependencies, 6 Customer-linked Leads vs new 489/100/0 on receipt-seeded scope. Reconcile workspace, timestamp, counting unit, SQL joins and dependencies before mutation.
- Isolated rehearsal used three synthetic groups/six Leads; not full topology rehearsal of 60 groups and 462 Leads.
- Append-only source_episode_link remaps effective receipt relationships; may not fix Lead list, pipeline or report denominators if surplus Lead lifecycle/read models unchanged.
- Need exact group/receipt/origin/effective mapping, review commercial intent, immutable provenance, dependency recheck, backup/restore, full-topology rehearsal, rollback and before/after metrics. Preserve genuine opportunities and native CRM Leads. No deletes or silent reassignment.
Recommendation: prepare OD-03-SAFE-21 for explicit Owner decision only after closure; leave eight WorkItem groups untouched. If groups fail recheck, shrink scope, not force target 297. Forward intake fix must be active or equivalent safe conditions proved before repair, to prevent re-amplification. No authorization granted in this review.
9. OD-04 — Bounded real data qualification
Four proposed packets are useful but not yet executed. They authorize no live calls until explicit Owner approval, exact grant and preflight.
Packet	Proposed bounds	Remaining issues
OD-04-ADAPTIVE-PAN-META	1 Page, 14 days, ≤25 conversations, ≤300 messages, ≤40 GET, concurrency 1	Resource ID, exact endpoints incl tags/staff/statistics, retention, history pagination proof
OD-04-ADAPTIVE-PAN-MEDIA	Separate permission, ≤10 attachments, ≤5 MB/file, ≤25 MB total, 24h cache	Exact permitted hosts/assets, transfer caps, actual playback/download and cleanup
OD-04-ADAPTIVE-META	1 account, closed 7 days, ≤100 campaigns, ≤200 daily rows, ≤25 GET	Native CSV parity, exact scope, optional ≤5 Lead Form submissions separately explicit
OD-04-ADAPTIVE-TIK	1 advertiser, closed 7 days, ≤100 campaigns, ≤200 rows, ≤25 GET	Native CSV parity, exact attribution/report shape, TikTok Lead Form access not included
Packet exactness: bind immutable candidate SHA, approved resource ID, workspace and disposable DB, grant start/expiry, operation allowlist, data categories, credentials references (not secrets), hard caps on attempted requests/retries/bytes, date/timezone/currency/attribution/filter, audit, retention and stop conditions. Align Pancake customer endpoint naming (/customers vs documented page customers) and all route scopes with current provider contract before execution; do not assume support. Define fixed dates, not just relative D-14/D-2, in final grant. Do not force exact parity when CSV and API snapshots differ because of legitimate revisions/rounding: align snapshot and precision, explain variance, no acceptance for unexplained variance. No claim of full history/account coverage from bounded sample. Mark capped/unavailable/denied separately.

Pancake media success must cover each sampled media type (including audio/video/file if available); absent media type remains untested. Separate metadata-only from bytes. No webhook subscription creation, external writes, message send, Ads mutations or production worker activation under these read-only grants. Owner may provide official exports; do not assume credentials can be copied across workspaces or use private sessions. Keep staging isolated, redact reports, cleanup within authorized retention.
10. Owner decision sequence
Gate / item	Recommendation
Engineering Antigravity d4c8618	Accept with residuals
Engineering Codex f6de618	Conditional acceptance of reported progress; exact source/CI pending
CRED-2026-12-17-MCP-01	OPEN; issuer revoke/rotate and sanitized access-log review
Integrated candidate	P0: one SHA, migration chain, actual runtime wiring and tests
OD-04	Prepare expedited scoped grants after P0 security and composed qualification
OD-03-SAFE-21	Prepare separate dry-run decision after dependency/full-topology checks
OD-02C	HOLD pending qualified successor and explicit promotion authorization
OD-06	Continue offline work, prepare separately bounded provider/model benchmark
OD-02B protected main, external writes, operational workers, real cohorts, W2/W3, public production	Existing gates unchanged; no implicit authority
Do not make every engineering task wait for an Owner Gate. Continue offline, synthetic, reversible engineering, tests and integration in parallel. Separate scoped AI Lab qualification and Connected Commercial acceptance from operational release promotion.
11. Source and evidence index
Repository source at d4c861855b876a99c2b2264f44b299453408b6dc:
- product/src/infra/acquisition/pg-adaptive-acquisition.store.ts
- product/src/infra/acquisition/pg-cross-route-reconciler.store.ts
- product/src/application/source-integration/commercial-intake-policy.ts
- product/src/infra/source-integration/pg-source-integration.store.ts
- product/src/application/integration/pancake-resumable-history.ts
- product/src/infra/media/pg-media-asset.store.ts
- frontend/src/modules/integrations/AdaptiveRouteCoverageCard.tsx
- frontend/src/modules/integrations/IntegrationsPage.tsx
- frontend/scripts/connected-data-browser-evidence.mjs
Uploaded evidence: Pasted markdown(3).md (Codex transcript), 00-integrated-checkpoint.md, Pasted text (2)(2).txt (Antigravity checkpoint), 01-FULL-STREAM-AND-FIELD-INVENTORY.md, full-stream-and-field-inventory.json, OD-03-DRY-RUN-AND-ISOLATED-REHEARSAL-2026-12-18.md, OD-04-LIVE-QUALIFICATION-PACKETS-2026-12-18.md, manifest.json and four images listed above.

Review limitations: GitHub remote, CI job conclusions, diff and selected Antigravity source were independently inspected. Codex final source was not available remotely at that time. Local PostgreSQL, runtime, provider APIs, model inference and tests were not independently executed by the reviewer. Operational claims and local test results are attributed to Agent reports. UI targets and execution requirements are recommendations, not completed capabilities.
PART B — EXECUTION CONTINUATION ORDER FOR CODEX & ANTIGRAVITY
NORTH START — FROM COMPONENT DELIVERY TO COMPOSED RUNTIME, LIVE DATA QUALIFICATION & OWNER PRODUCT ACCEPTANCE
Authority: Proposed additive Owner engineering execution continuation under the existing Execution Order V2, P0 Connected Data Quality & Product Remediation Order, Connected Platform Deep Review, Adaptive Acquisition Addendum, GR03, PDX and all existing governance. Do not establish a competing transformation program. Existing Owner Gates remain in force.
1. Accept intermediate checkpoints, not full closure
Accept Antigravity d4c861855b876a99c2b2264f44b299453408b6dc with verified Hosted CI 50209479746 (4/4 SUCCESS). Accept Codex reported engineering progress subject to exact candidate reconciliation (72ad6b9 in report; f6de6184b9f9f5c38db70d1f361ba862df5ecfd8 in final transcript, not found remotely at review time). Both descend from common baseline cb2dc6c according to reports. Do not label the two separate branches a single integrated candidate until ancestry and executable identity are verified.

Commercial Stable b426fba / port 3000 / schema 070 and existing AI Lab must remain isolated and unchanged until separately authorized. Preserve the entire existing backlog. Do not claim that all Antigravity scope or AI Core Brain is complete.
2. Integration owner — exact combined candidate
Assign one integration owner. Publish Codex source to an appropriate candidate branch; reconcile reports and working-tree identities, including the earlier accidental checkout/cherry-pick/revert. Verify no unrelated or destructive changes. Integrate both branches with a clean, reproducible candidate; serialize shared interfaces, composition roots, migrations and release manifests. Verify 071 and 090 migration ordering, dependencies, reversibility, backup/restore inventory, clean install and upgrade from operational schema 070 in isolation. Do not renumber applied migrations without an explicit compatible plan. Run complete Hosted CI on the combined executable SHA. Record source/build/schema/runtime identity and operational isolation.
3. ANTIGRAVITY P0 — close actual runtime composition
Trace and deliver the real dependency graph for adaptive route registry, dispatcher, scheduler, PostgreSQL job store, reconciler, media and Lead Forms. Reuse canonical infrastructure; do not keep independent competing in-memory and PostgreSQL authorities. If a new durable table is necessary, integrate it into the existing execution and recovery lifecycle.

Provide actual call-site evidence and composed tests: authenticated Product request or authorized synthetic scheduler trigger → persisted job → route selection → grant validation → provider adapter fixture → raw receipt → normalization/reconciliation → canonical Product read model → API → browser and AI context. Demonstrate process termination, restart, replay, fencing, duplicate delivery, cancellation, checkpoint consistency and multi-process concurrency. Do not substitute isolated store integration tests for actual application wiring.
4. ANTIGRAVITY P0 — fail-closed live qualification and grant enforcement
Close AG-04 before dispatching any live requests. Resolve actual grants from canonical authority; require active exact connection and credential with correct execution scope. Reject missing, revoked, expired or mismatched credentials and grants. Validate provider/resource/workspace, operation, data category, date window, request/media budget, execution deadline and kill switch. Atomically reserve and account for requests/bytes across retries and workers. Revalidate before each applicable dispatch and after revocation; preserve audit receipts without secret values.

Separate scoped live qualification permission from already-qualified operational route status. A bounded grant may authorize testing a not-yet-live-qualified route, but must not enable normal live workers or broader data access. Verify fabricated grant refs, missing credentials, expired grants, resource mismatch, concurrent budget exhaustion, retry and stale worker scenarios. Keep affected credential incident OPEN until issuer-side remediation is evidenced.
5. ANTIGRAVITY P0 — canonical Conversation, Contact and commercial intake
Wire evaluateCommercialIntakePolicy() or canonical equivalent into the actual ingestion transaction. Eliminate automatic new Lead creation based solely on message arrival or absence of a previous conversation Lead. Support conversation without a commercial opportunity, existing Customer service, existing open opportunity, legitimate new opportunity and unresolved identity quarantine. Preserve raw source receipt and evidence. Use stable scoped native IDs; no name-only merges; transactional deduplication and concurrency safety.

Implement independent authorization and projection for conversations and media without a Lead. Ensure source receipt, contact, conversation, message and Lead relationships can represent support and multiple legitimate opportunities. Test actual adapter-to-store-to-UI lifecycle, not only pure policy tests. Verify no duplicate WorkItems, funnel amplification or forced Lead creation.
6. ANTIGRAVITY P0 — Pancake complete available history and rich context
Wire resumable history into actual Pancake transport, durable jobs and canonical persistence. Independently discover authorized Pages, customer directory and conversations. Acquire source event time, participant/sender identity, profile/avatars, tags, assignment, referral, reply-to and quote, message revisions/deletion events where supported, media descriptors and lifecycle. Do not infer unavailable identity from receipt or display name.

Handle concurrent new messages and shifting pagination, repeated cursors, late events, retry, restart and stable deduplication. Preserve provider limits and UNKNOWN denominator. Demonstrate history exceeding 100 messages through real composed synthetic runtime and later bounded live grant. Test multiple Pages and identical names, multiple legitimate opportunities, long threads, attachment-only messages and missing timestamps. Distinguish source omitted, not authorized, normalization loss, unavailable media and not acquired.
7. ANTIGRAVITY P0 — production-quality media vertical slice
Connect media persistence to actual authenticated application routes and Inbox/Creative UI. Use real fixture bytes through the same authorized backend retrieval path intended for provider content. Enforce host policy, DNS/IP validation on each connection and redirect, stream-size bounds before full buffering, total job budget, content-type/magic-byte checks, timeouts and cancellation. Do not trust arbitrary URLs or bypass provider restrictions. Validate actual fetch transport, not only helper functions.

Implement reference-only, temporary cache and separately authorized durable storage; effective retention cleanup without relying on subsequent user access; provider-authorized refresh; source expiry vs local TTL; revocation; audit; appropriate conversation/Customer/Lead/Creative-level RBAC. Prefer existing storage and measured scale; do not add infrastructure gratuitously.

Deliver image preview and lightbox, playable audio/video, file download, stickers and honest expired/unsupported states. Verify actual nonzero duration and playback progression, downloaded bytes/hash, media route RBAC, revoked access and restart. No signed token leakage. Multimodal OCR/vision/transcription remains separately governed; do not send real media to hosted models without authority.
8. ANTIGRAVITY P0 — Inbox Product Experience and read-model correction
Replace earliest-ingestion ordering with latest eligible source activity; use latest messages first with stable older-history pagination. Preserve truthful time provenance. Implement conversation-first compact queue with customer avatar/name, Page/channel, preview, latest activity, available tags/assignee/unread, search and filters. Independent scroll regions, responsive panels and keyboard accessibility. Context pane should show provisional Contact/Customer status, authorized data, active opportunities, tasks and compact historical associations. Move raw IDs and technical diagnostics to expandable details. Never hide actual data defects or invent identity. Keep outbound messaging locked.
9. ANTIGRAVITY P0 — Ads shared scope and complete acquisition
Default KPI, chart, table, export, pagination, drill-down and Copilot to one canonical effective reporting scope. Do not require users to click a repair-scope button to correct a default mismatch. Split incompatible currency, time zone, attribution, reporting level or metric definitions clearly. Aggregate one campaign per compatible scope; retain daily observations for drill-down. Correct weighted CTR/CPC/CPM and null/zero semantics, nonadditive reach/frequency and revision handling.

Complete account and campaign metadata acquisition, full hierarchy (Meta Ad Set / TikTok Ad Group / Ad), creative assets, qualified reporting metrics, breakdowns and Lead Forms. Use existing adapters and official source contracts. Deliver business-friendly filters, account names, trend and prior-period comparisons, results metrics, custom columns, creative evidence and AI optimization proposals where supported. Platform conversions are not CRM revenue. No unqualified levels or invented metrics. Verify scope parity with actual backend and database, then native reports under OD-04.
10. ANTIGRAVITY P0 — real Integration Center and repair workflow
Remove static DEFAULT_ADAPTIVE_ROUTES from production execution views. Load authorized per-workspace route and stream status from actual durable backend. Surface connection identity, provider/account/Page, capability, freshness, coverage denominator, missing partitions, conflicts, job/checkpoint history and failure reasons. Preserve UNKNOWN.

Create actual durable repair proposal from UI or AI with requested scope, evidence, risk, policy and audit record. Proposal must survive reload/restart. Approval and dispatch are independent of proposal creation. No UI-only local state falsely claiming persisted action. Allow synthetic job execution through existing durable engine, inspect results and reconciliation. Live execution requires exact grants.
11. ANTIGRAVITY — expand field-level inventory and adaptive methods
Map every original capability and material field in Deep Review to actual source/resource, primary route, backfill, incremental, enrichment, reconciliation and recovery route, permissions, field semantics, source limits, retention, quota, coverage denominator, implementation call path, test evidence and remaining gap. Expand current 22 streams for Page directory, customer notes, posts/comments, calls, staff performance, ad referrals, POS catalog/inventory and CRM where supported; retain all Ads hierarchy, creatives, lead and report streams. Mark unsupported and intentionally deferred with justification, not silently omitted.

Continue practical comparative spikes for official webhooks, scheduled/bulk exports, authorized browser-assisted official export, structured file ingestion, OSS ELT connectors and permitted downstream Sheets/Lark data flows. Measure comparable scope/field coverage, freshness, cost, maintenance, retries, recoverability and actual effort. Prefer deterministic scheduler and existing PostgreSQL; AI selects allowed proposals and diagnoses gaps, not unrestricted scraping or bypass. Preserve ADR-009, no private WebSocket/browser-content collection outside approved contract, no cookie extraction. Never conflate transport availability with full field coverage.
12. ANTIGRAVITY — OD-03 decision-ready preparation only
Reconcile prior vs current audit denominators (468/489, 104/100, 6/0) and exact workspace/time/query units. Produce redacted group mappings for all 60 groups; verify exact downstream references and legitimate opportunities. Rehearse full topology with synthetic or separately authorized isolated copy; include effective Lead list/funnel, sales pipeline, reporting, WorkItems, Customer 360, attribution and AI context. Demonstrate append-only apply and rollback with immutable origins, audit and complete read-model consistency. Verify native CRM Leads unchanged.

Prepare OD-03-SAFE-21 decision for currently eligible 21 groups/297 surplus candidates, subject to fresh recheck, backup/restore and prevention of renewed amplification. Keep 8 groups/105 surplus with 100 WorkItems on separate human review. No operational mutation, destructive cleanup or reassignment without explicit OD-03 approval. Do not equate relink success with eliminating false Lead counts.
13. ANTIGRAVITY — finalize four exact OD-04 grants
Prepare OD-04-ADAPTIVE-PAN-META, OD-04-ADAPTIVE-PAN-MEDIA, OD-04-ADAPTIVE-META, OD-04-ADAPTIVE-TIK using bounds in Part A. Include exact candidate, resource, workspace, endpoints and permitted fields, start/expiry, fixed dates, quotas, cumulative caps, credential reference, staging boundary, retention, stop/kill-switch and cleanup. Reconcile declared streams against endpoint allowlist and actual API contracts. Keep Lead Form PII sample opt-in explicit and separate where needed. Media metadata vs bytes separate. Webhook registration and provider mutations excluded.

Prepare parity workflow and evidence collection for Owner-provided official CSV or approved source comparison, exact scope, snapshot and precision. Report truncation, source unavailable, mismatch and incomplete samples truthfully. Once P0 dispatch security and composed synthetic tests pass, submit ready-to-execute packets promptly; do not invent IDs or assume approval. Execute only after explicit scoped Owner authorization. No live reads are newly authorized by this document.
14. CODEX P0 — persistent Model Management and actual provider qualification
Resolve exact SHA and publish for review. Integrate migration 090 with combined candidate and backup/restore. Demonstrate real PostgreSQL restart, two-process consistency, workspace isolation, secure credential lifecycle, assignments and disablement. Implement synthetic loopback HTTP challenge rather than status-only testConnection. Distinguish configuration/schema validation, offline adapter contract, synthetic endpoint communication, live connection, capability qualification and enablement. Bind actual provider/model/endpoint selection to runtime, not a label or silent global fallback. Test unauthorized, invalid/missing credentials, disabled model, revoked route and fail-closed behavior. Preserve custom endpoint SSRF, egress and budget policy.

Continue V2 multi-provider adapters: OpenAI, Anthropic, Google Gemini, OpenRouter, generic OpenAI-compatible and qualified local generative LLM. Use SDK reuse where justified, native capabilities and offline mock transports, no implicit intermediary gateway. Actual hosted tests require applicable OD-06.
15. CODEX P0 — actual multi-step Core Brain
Confirm the reported model invocation is present on the integrated candidate. Demonstrate model-generated structured planning, model-selected tool calls, bounded multi-step execution and continuation, canonical authorized business queries, grounded synthesis, verified claim/citation mapping, typed UI results, persistent execution trace, cancellation and honest fallback. Use actual provider interface with qualified synthetic loopback response, not a separate template-only demonstration. Test invalid output, unknown tool, malformed args, malicious tool result, permissions/revocation, time/token/cost limits, missing or conflicting evidence and cross-module scope parity.

Implement actual authenticated AI Lab journey with Model Center, Universal Copilot and at least one Embedded AI surface. Use shared connected-data contracts and not duplicated data paths. Continue durable conversation history, working/episodic/semantic memory, Prompt Management, AI Workforce, natural-language Automation, AgentOps, streaming, human approval and all V2 milestones. Do not require live inference for offline engineering, but do not label mock execution as live LLM intelligence.
16. CODEX P0 — application-connected semantic intelligence and OD-06
Preserve local E5/mMARCO smoke evidence and pin model artifacts/weights/tokenizer/revisions. Connect actual local inference to Product retrieval and reranking; durable vector index, versioned lifecycle, candidate union, authorization at retrieval/dispatch/presentation, revocation and restart recovery. Verify actual composed knowledge answers with evidence, missing/conflicting facts and numerical integrity. Close prior citation residual, generalize three-or-more document conflict behavior and preserve compatible evidence. Rerun locked OD-06 safety suite and independent adversarial variants without tuning against holdout; report all fields, actual model/index/corpus identities. Prepare exact provider/model/spending/egress grants under existing limits. No paid hosted calls until approved.
17. Joint P0 — honest evidence and actual Product acceptance
Keep fixture browser harness as frontend-only evidence. Build clean immutable combined candidate with actual NestJS application, authentication/authorization, real PostgreSQL, actual worker/scheduler in isolated synthetic mode and provider mocks only at external boundary. Capture actual app browser journeys for Inbox/media, Ads scope/aggregation, Integration Center durable proposal, Model Center, Core Brain and Knowledge. Verify actual requests, PostgreSQL receipts and persisted state. Use image bytes from backend (not inline SVG), actual playable audio/video fixtures, actual downloadable file. Test loading, empty, partial, denied, error, restart and recovery. Test 1920x1080, 1440x900, 1280x720 and mobile where relevant. Avoid leaking customer data in reports.

Manifest must bind full SHA, clean working tree, frontend/backend artifact hashes, schema, database/profile, test harness type, provider mode, execution mode, viewport, timestamps and assertion results. Classify independently: frontend mock, composed offline, bounded live, operational. Never describe a mock HTTP fixture as proof of PostgreSQL-to-browser execution. Do not reuse stale screenshots from cb2dc6c as acceptance of d4c8618 or the combined successor.
18. Joint delivery ownership and sequencing
Antigravity owns connected data, adaptive acquisition, commercial intake, Inbox/Ads/Integration Center, media, reconciliation and OD-03/OD-04 preparation. Codex owns model management/gateway, Core Brain, semantic intelligence, memory, workforce, automation and OD-06. One integration owner coordinates shared migrations, canonical contracts, composition and releases. Use isolated worktrees and incremental commits; resolve dependency conflicts early. Keep broader Commercial Core, Golden Journeys, W2/W3 decision packages and PDX obligations active. Do not stop all work for approval waits. No more isolated prototype-only delivery when composed path can be implemented.
19. Required next checkpoint — evidence checklist
Return a single authoritative checkpoint including:
- Exact integrated SHA, ancestry, branch, clean build, migrations 071/090 and full Hosted CI.
- Actual application call graph and composed durable acquisition, restart/fencing/reconciliation evidence.
- Fail-closed authorization tests for absent/revoked/expired/mismatched grant and credential, limits and kill switch.
- Actual commercial intake policy wired into ingestion, no Lead amplification, conversation-without-Lead RBAC.
- Pancake history, profiles/media/timestamps, field coverage and missing-data accounting.
- Actual backend media byte delivery/playback/download and retention/revoke proof.
- Inbox and Ads read-model fixes including default scope parity, campaign metadata and hierarchy progress.
- Integration Center live backend state and durable repair proposals.
- Expanded per-stream inventory and measured alternative-route progress.
- OD-03 reconciled exact dry-run/full-topology rehearsal and decision packet.
- Four executable bounded OD-04 packets with exact grants still pending Owner decision unless separately authorized.
- Persistent Model Management, actual synthetic endpoint challenge and provider matrix.
- Actual model-driven multi-step Core Brain journey, cancellation and truthful telemetry.
- Integrated semantic inference/RAG and OD-06 prerequisite status.
- Composed browser evidence on exact SHA; operational and Lab isolation verification.
- Updated capability/qualification matrix, residuals, actual remaining Owner decisions and security incident status.
20. Authorization boundaries and final directive
This continuation authorizes no new operational repair, live calls, hosted spending, external writes, webhook registration, credential sharing, operational data relocation, production workers, protected main merge, promotion, real commercial cohort or public production. Existing Owner gates remain intact. Do not reproduce exposed credentials. Prepare decision-ready packets and escalate only real authority/security/irreversibility boundaries; continue reversible authorized engineering without repeated permission requests.

Success is not the number of stores, functions, mocks, tests, screenshots or reports. Success is the integrated, durable, correctly authorized and verifiably useful Product running on the exact qualified candidate with truthful data and actual evidence.

Continue execution across the complete authorized long-run program.# North Start — OD-04 Bounded Read-Only Live Qualification Decision Packets (§12)

- **Date:** 2026-12-18 ICT (Revision 2 — Concrete Calendar Windows, Exact Grant Enforcement & Parity Variance Rules)
- **Decision Gate:** `OD-04` (Authorized Live Provider Read-Only Qualification)
- **Current Status:** **HOLD — PENDING EXPLICIT OWNER APPROVAL** (0/30 streams live-verified; zero live provider API calls executed)
- **Executable Guardrail Enforcement (AG-04 Closed):** Every live qualification call now requires a real persisted `adaptive_acquisition_grant` row (`grant_kind = 'bounded_live_qualification'`, Migration `072`) validated atomically inside PostgreSQL `FOR UPDATE` by `PgAdaptiveGovernanceStore.validateAndReserveLiveAuthorityInTx()` (checking kill switch, active `source_connection`, non-null active unexpired live-scoped `connector_credential`, exact workspace/provider/resource/operation/data-category/date-window bounds, and atomic request/byte budget reservation). A `bounded_live_qualification` grant authorizes ONLY testing the bounded qualification scope and **never** enables normal operational live workers (`operational_read` requires `QUALIFIED_LIVE`).
- **Fixed Concrete Calendar Windows (No Relative `D-14`/`D-2` Ambiguity):**
  - Pancake 14-day window: **`2026-12-03` through `2026-12-17` (Asia/Ho_Chi_Minh)**
  - Meta Ads & TikTok Ads closed 7-day window: **`2026-12-10` through `2026-12-16` (account timezone)**
- **Parity Variance Policy:** Compare API output against Owner-provided official native CSV exports captured over the exact same account/date/timezone/currency/attribution snapshot. Legitimate restatement or decimal-rounding variance must be explicitly explained with both raw snapshots preserved; **unexplained variance is an automatic FAIL**, and bounded samples never claim full account/history coverage.
- **Pancake Endpoint Alignment:** Exact Pancake customer endpoint path (`/v1/pages/{pageId}/customers` vs documented page-customer route) must be verified against the active connector contract before execution; unsupported endpoints are marked `UNSUPPORTED` rather than assumed.
- **Explicit Separation Rules (§12 / Part B §13):**
  1. **Pancake metadata/history (`OD-04-ADAPTIVE-PAN-META`)** and **Pancake binary media (`OD-04-ADAPTIVE-PAN-MEDIA`)** are independent grants (media success must verify each sampled media type — image, audio, video, PDF/file — and mark any absent type `NOT_OBSERVED_IN_SAMPLE`).
  2. **Webhook subscription creation is a WRITE mutation** and is **explicitly EXCLUDED** from all four pure read-only packets below.
  3. **Meta Lead Forms PII sample (≤ 5 rows)** requires an explicit separate YES/NO opt-in on Packet 3; TikTok Lead Forms are excluded from Packet 4.

---

## Packet 1 — `OD-04-ADAPTIVE-PAN-META` (Pancake Read-Only Metadata & Resumable History)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-PAN-META` |
| 2 | **Target Workspace & Sandbox Isolation** | Isolated qualification workspace `qual-od04-pancake-meta` on disposable PG16 (`127.0.0.1:55501`, dedicated database `north_start_qual_od04`); **zero writes** to `north_start_op` (`55460`) or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Owner-selected **1 single Pancake Page ID** (to be named by Owner upon approval; e.g., 1 non-sensitive pilot page from existing connected pages) |
| 4 | **Target Object Streams** | `pancake.customer_profiles`, `pancake.conversations`, `pancake.messages` (metadata + text only), `pancake.tags`, `pancake.staff_assignment`, `pancake.statistics` (read-only schema probe) — **EXCLUDES `pancake.media_attachments` binary downloads & EXCLUDES `pancake.pos`** |
| 5 | **Read-Only Endpoints & Scopes** | `GET /v1/pages/{pageId}/conversations`, `GET /v1/pages/{pageId}/conversations/{convId}/messages`, `GET /v1/pages/{pageId}/customers` (read-only Page Access Token; **no `POST`/`PUT`/`DELETE`, no webhook registration, no message send**) |
| 6 | **Bounded Date Window & Record Caps** | Last **14 days** (`D-14 .. D`), maximum **25 conversations** and **300 messages** across 3 bounded resumable batches (`maxMessagesPerBatch = 100`), hard request ceiling **≤ 40 HTTP GET calls**, concurrency = **1**, exponential backoff on HTTP 429 |
| 7 | **Data Handling, PII & Media Rules** | **Media binary download DISABLED (`mediaRetrievalAuthorized = false`).** Raw receipts persisted only in isolated `north_start_qual_od04` DB; all evidence reports redact customer names/phones/emails and signed query parameters; ADR-009 enforced |
| 8 | **Expected Parity Checks** | Compare against Pancake Web UI / manual export for the same 1 page & 14-day window: (a) conversation count in window, (b) customer display name & channel match, (c) message count > 100 proved via multi-batch resume on ≥1 long thread, (d) exact source `occurred_at` ordering, (e) zero raw `<div>` HTML tags in UI projection, (f) commercial intake policy does NOT auto-create per-message Leads |
| 9 | **Success Criteria** | 100% of sampled conversations match customer display name & source timestamps; ≥1 thread > 100 messages resumed across batches with 0 duplicates; HTTP 429 cleanly backed off without job corruption; field coverage matrix populated with factual `present`/`source_omitted`/`unauthorized_scope` statuses |
| 10 | **Failure / Abort Conditions** | Any HTTP 401/403 scope error, > 3 consecutive HTTP 429s after backoff, any unexpected write attempt, any schema crash, or any leak of raw token/PII into logs → immediate hard abort + kill-switch trip |
| 11 | **Credential Source & Custody** | Existing encrypted `connector_credential` (or Owner-supplied read-only Page Access Token entered via Integration Center UI into isolated qualification DB); never written to git, env files, or logs |
| 12 | **Retention & Cleanup Plan** | Qualification DB `north_start_qual_od04` and all raw receipts dropped within **7 days** (or immediately after Owner reviews the qualification evidence report); only redacted aggregate parity report retained |
| 13 | **Rollback / Kill-Switch Plan** | Single-call `Unified Kill-Switch` (`integration_sync` + `adaptive_acquisition`) immediately stops leasing; `PgAdaptiveAcquisitionStore.cancelJob()` halts queued jobs; zero external side effects because strictly read-only |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** (1) APPROVE/REJECT `OD-04-ADAPTIVE-PAN-META`, (2) exact single `pageId` authorized for read-only 14-day / 300-message qualification |

---

## Packet 2 — `OD-04-ADAPTIVE-PAN-MEDIA` (Pancake Bounded Media/Attachment Retrieval — Separate Approval)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-PAN-MEDIA` (**independent of Packet 1**; may remain HOLD even if Packet 1 is approved) |
| 2 | **Target Workspace & Sandbox Isolation** | Same isolated qualification workspace `qual-od04-pancake-meta` on disposable PG16 `north_start_qual_od04`; zero touch to `north_start_op` or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Same single Owner-approved Pancake `pageId` from Packet 1 |
| 4 | **Target Object Streams** | `pancake.media_attachments` ONLY (image, video, audio, file, sticker assets referenced by already-acquired Packet 1 messages) |
| 5 | **Read-Only Endpoints & Scopes** | `GET` against allowlisted HTTPS CDN hosts only (`*.pages.fm`, `*.pancake.vn`, `*.fbcdn.net`, `*.fbsbx.com`) via `PgMediaAssetStore` redirect-guarded SSRF fetcher; **no arbitrary URL fetching, no private/loopback IPs** |
| 6 | **Bounded Date Window & Record Caps** | Maximum **10 attachments** total (up to 4 images, 2 videos, 2 audios, 2 PDF/files), hard per-file cap **≤ 5 MB**, total transfer cap **≤ 25 MB**, `storageMode = 'temporary_cache'`, TTL = **24 hours** |
| 7 | **Data Handling, PII & Media Rules** | Every downloaded binary validated via `detectMimeTypeFromBytes()` (magic bytes) before storage; spoofed HTML/SVG rejected (`415`); signed URLs redacted (`?[REDACTED]`); Lead-scoped RBAC required for streaming; screenshots blur any customer faces/PII |
| 8 | **Expected Parity Checks** | (a) Magic-byte detected MIME matches actual visual/audio rendering in Inbox `InboxMediaAttachmentView`, (b) expired CDN URLs surface explicit `expired` badge + refresh path, (c) TTL expiry scrubs cached bytes cleanly, (d) revocation returns `410 MEDIA_REVOKED` |
| 9 | **Success Criteria** | ≥1 real image renders cleanly in Chromium Inbox view (no broken icon, no raw token in DOM/logs); magic-byte + SSRF + RBAC + TTL expiry + revocation verified with zero security errors |
| 10 | **Failure / Abort Conditions** | Any untrusted redirect host, magic-byte mismatch, oversized stream, or CDN host outside allowlist → abort fetch for that asset, record exact host/reason, never relax SSRF rules automatically |
| 11 | **Credential Source & Custody** | Uses signed attachment URLs returned in Packet 1 metadata; zero additional credentials stored |
| 12 | **Retention & Cleanup Plan** | `temporary_cache` auto-expires in ≤ 24 hours; explicit `revoke()` + DB drop immediately after Owner review |
| 13 | **Rollback / Kill-Switch Plan** | Revoke all cached media records via `PgMediaAssetStore.revoke()`; flip `mediaRetrievalAuthorized = false`; zero upstream mutations |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** APPROVE/REJECT `OD-04-ADAPTIVE-PAN-MEDIA` (separate checkbox from Packet 1) |

---

## Packet 3 — `OD-04-ADAPTIVE-META` (Meta Ads Read-Only API & Native Export Parity)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-META` |
| 2 | **Target Workspace & Sandbox Isolation** | Isolated qualification workspace `qual-od04-meta-ads` on disposable PG16 `north_start_qual_od04`; zero touch to `north_start_op` or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Owner-selected **1 single Meta Ad Account (`act_...`)** (and optionally 1 existing Lead Form ID if `leads_retrieval` read-only check is included) |
| 4 | **Target Object Streams** | `meta_ads.accounts`, `meta_ads.campaigns`, `meta_ads.adsets`, `meta_ads.ads`, `meta_ads.creatives_media` (metadata/thumbnail refs only), `meta_ads.reporting_insights`, and optional read-only `meta_ads.lead_forms` schema + sample read. **Webhook subscription (`POST /{page}/subscribed_apps`) is EXCLUDED (it is a write mutation, NOT pure read).** |
| 5 | **Read-Only Endpoints & Scopes** | Graph API `GET` only (`ads_read`; optional `leads_retrieval` read-only): `/act_{id}`, `/campaigns`, `/adsets`, `/ads`, `/adcreatives`, `/insights?time_increment=1`; **zero `POST`/`DELETE` mutations** |
| 6 | **Bounded Date Window & Record Caps** | Fixed closed **7-day window** (e.g., `D-8 .. D-2` to avoid intraday partial-day drift), max **100 campaigns**, max **200 daily insight rows**, max **25 HTTP GET calls** |
| 7 | **Data Handling, PII & Media Rules** | Aggregate ad metrics contain zero customer PII. If optional Lead Forms read is approved, cap at **5 submissions**, redact all PII in reports, preserve `PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN` |
| 8 | **Expected Parity Checks** | Compare North Start PostgreSQL `ad_performance_record` & UI aggregation/CSV export against an **Owner-exported Meta Ads Manager native CSV** covering the **exact same `act_...`, exact 7-day date range, exact account timezone, exact currency, and exact attribution window (e.g. 7d click / 1d view)**: (a) 100% campaign name match (0 raw numeric-only names), (b) exact `spend`, `impressions`, `clicks` totals parity (0.00 currency variance), (c) KPI card = table sum = chart sum = CSV export sum |
| 9 | **Success Criteria** | Zero currency/spend/impressions/clicks variance vs native Ads Manager CSV on identical scope; 100% campaign names hydrated; zero raw numeric fallback; all 4 UI surfaces (KPI/table/chart/export) strictly equal |
| 10 | **Failure / Abort Conditions** | OAuth/token expiry (`190`), missing `ads_read` permission, `X-Business-Use-Case-Usage` > 75%, or unexplained variance vs native CSV → stop, document exact API payload vs CSV diff |
| 11 | **Credential Source & Custody** | Existing encrypted Meta System User / OAuth token (read-only) scoped to qualification workspace; never echoed or persisted in git/logs |
| 12 | **Retention & Cleanup Plan** | Drop `north_start_qual_od04` tables within 7 days after Owner sign-off; retain only redacted parity table & screenshots |
| 13 | **Rollback / Kill-Switch Plan** | Unified Kill-Switch disables `meta-ads` sync jobs immediately; strictly read-only so zero external state changed |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** (1) APPROVE/REJECT `OD-04-ADAPTIVE-META`, (2) exact `act_...` ID, (3) provide matching 7-day Meta Ads Manager native CSV export for parity check, (4) optional YES/NO for read-only Lead Forms sample (5 rows) |

---

## Packet 4 — `OD-04-ADAPTIVE-TIK` (TikTok Ads Read-Only API & Native Export Parity)

| # | Mandatory §12 Field | Specification |
|---|---|---|
| 1 | **Exact Packet ID** | `OD-04-ADAPTIVE-TIK` |
| 2 | **Target Workspace & Sandbox Isolation** | Isolated qualification workspace `qual-od04-tiktok-ads` on disposable PG16 `north_start_qual_od04`; zero touch to `north_start_op` or `:3000` |
| 3 | **Target Account / Page / Resource IDs** | Owner-selected **1 single TikTok Advertiser ID (`advertiser_id`)** |
| 4 | **Target Object Streams** | `tiktok_ads.accounts`, `tiktok_ads.campaigns`, `tiktok_ads.adgroups`, `tiktok_ads.ads`, `tiktok_ads.creatives_media` (metadata only), `tiktok_ads.reporting_insights`. **NOTE: TikTok Lead webhook subscription creation (`POST /subscription/subscribe/`) is a WRITE mutation and is EXPLICITLY EXCLUDED from this read-only packet.** |
| 5 | **Read-Only Endpoints & Scopes** | TikTok Marketing API v1.3 `GET` only (`advertiser/info/`, `campaign/get/`, `adgroup/get/`, `ad/get/`, `report/integrated/get/`); **zero `POST`/`PUT`/`DELETE` mutations** |
| 6 | **Bounded Date Window & Record Caps** | Fixed closed **7-day window** (`D-8 .. D-2` in advertiser account timezone), max **100 campaigns**, max **200 daily insight rows**, max **25 HTTP GET calls** |
| 7 | **Data Handling, PII & Media Rules** | Zero customer PII in advertiser/campaign/reporting streams; currency & decimal precision preserved verbatim; never equates TikTok conversions with CRM revenue |
| 8 | **Expected Parity Checks** | Compare North Start PostgreSQL `ad_performance_record` & UI aggregation/CSV export against an **Owner-exported TikTok Ads Manager native CSV** covering the **exact same `advertiser_id`, exact 7-day date range, exact account timezone, exact currency, and exact campaign filter**: (a) 100% campaign name hydration, (b) exact `spend`, `impressions`, `clicks` totals parity, (c) KPI card = table sum = chart sum = CSV export sum |
| 9 | **Success Criteria** | Exact parity between TikTok API sync and TikTok Ads Manager CSV on identical scope; 100% campaign names resolved; 1-row-per-campaign default + daily drill-down verified |
| 10 | **Failure / Abort Conditions** | TikTok OAuth token invalid/expired (`40105`), QPS throttling (`40100`) exceeding retry budget, or scope mismatch → halt immediately and log diagnostic receipt |
| 11 | **Credential Source & Custody** | Existing encrypted TikTok OAuth token (read-only scopes) inside isolated qualification DB; never logged or committed |
| 12 | **Retention & Cleanup Plan** | Drop isolated qualification DB within 7 days after Owner review; retain only redacted parity comparison artifact |
| 13 | **Rollback / Kill-Switch Plan** | Unified Kill-Switch halts `tiktok-ads` jobs; strictly read-only so zero external mutations occur |
| 14 | **Explicit Owner Approval Required** | **Owner confirms:** (1) APPROVE/REJECT `OD-04-ADAPTIVE-TIK`, (2) exact `advertiser_id`, (3) provide matching 7-day TikTok Ads Manager native CSV export for parity comparison |
