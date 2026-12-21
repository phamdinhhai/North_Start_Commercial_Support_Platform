/**
 * Realistic Synthetic Commercial Acceptance Dataset Seeder for Isolated Owner Preview.
 * Populates ONLY the isolated `owner-preview-68112ed6` workspace inside `north_start_owner_preview`.
 * Strictly labeled synthetic — ZERO live provider calls, ZERO live media fetches, ZERO hosted AI spend.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Valid 1x1 branded Commercial Blue PNG (magic bytes 89 50 4E 47) & minimal valid PDF (%PDF-1.4)
const SYNTHETIC_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SYNTHETIC_PDF_BUF = Buffer.from(
  '%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] >>endobj\ntrailer<< /Root 1 0 R >>\n%%EOF\n',
  'utf8',
);

export async function seedOwnerPreviewWorld({ db, app, workspaceId, actors }) {
  const existing = await db.query('SELECT count(*)::int AS n FROM crm_customer WHERE workspace_id = $1', [workspaceId]);
  if (existing.rows[0].n > 0) {
    return { alreadySeeded: true };
  }

  const { NativeCrmService } = require('../../dist/application/crm/native-crm.service.js');
  const { PilotLoopService } = require('../../dist/application/pilot/pilot-loop.service.js');
  const { ContactAttemptService } = require('../../dist/application/pilot/contact-attempt.service.js');
  const { RevenueContinuityService } = require('../../dist/application/revenue/revenue-continuity.service.js');
  const { CommercialDepthService } = require('../../dist/application/revenue/commercial-depth.service.js');
  const { PostSaleAndMarketingService } = require('../../dist/application/revenue/post-sale-and-marketing.service.js');
  const { CommercialExecutionService } = require('../../dist/application/operations/commercial-execution.service.js');
  const { BusinessGovernanceService } = require('../../dist/application/governance/business-governance.service.js');
  const { CustomerConsentAndScopeService } = require('../../dist/application/governance/customer-consent-and-scope.service.js');
  const { KnowledgeService } = require('../../dist/application/knowledge/knowledge.service.js');

  const crm = app.get(NativeCrmService);
  const pilot = app.get(PilotLoopService);
  const contacts = app.get(ContactAttemptService);
  const revenue = app.get(RevenueContinuityService);
  const depth = app.get(CommercialDepthService);
  const lifecycle = app.get(PostSaleAndMarketingService);
  const execution = app.get(CommercialExecutionService);
  const governance = app.get(BusinessGovernanceService);
  const consentScope = app.get(CustomerConsentAndScopeService);
  const knowledge = app.get(KnowledgeService);

  const { admin, manager, sales, sales2, marketing, cskh } = actors;

  // 1. Source Connections (2 Pancake Pages + Meta Ads + TikTok Ads — all synthetic, recurring schedules paused)
  const panHnConn = randomUUID();
  const panHcmConn = randomUUID();
  const metaConn = randomUUID();
  const tiktokConn = randomUUID();
  await db.query(
    `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status)
     VALUES
       ($1::uuid,$5,'pancake','pancake-synthetic','pg-preview-hn-01','active'),
       ($2::uuid,$5,'pancake','pancake-synthetic','pg-preview-hcm-02','active'),
       ($3::uuid,$5,'meta-ads','meta-ads-synthetic','act_preview_edu_01','active'),
       ($4::uuid,$5,'tiktok-ads','tiktok-ads-synthetic','77008899','active')`,
    [panHnConn, panHcmConn, metaConn, tiktokConn, workspaceId],
  );
  await db.query(
    `INSERT INTO adaptive_acquisition_route
       (workspace_id,route_id,provider,account_or_resource,object_type,route_family,acquisition_modes,authority_precedence,field_coverage,allowed_scope,retention_policy,cost_estimate,rate_limit_behavior,replay_support,content_privacy_boundary,qualification_state,freshness_target_minutes,connection_id)
     VALUES
       ($1,'prev-pancake-hn','pancake','pg-preview-hn-01','conversation_message','official_rest_sdk_mcp',ARRAY['backfill','reconciliation'],100,ARRAY['messages','attachments','customer_context'],ARRAY['messages.read'],'immutable','low_api_quota','backoff','cursor','full_authorized_content','QUALIFIED_OFFLINE',15,$2::uuid),
       ($1,'prev-pancake-hcm','pancake','pg-preview-hcm-02','conversation_message','official_rest_sdk_mcp',ARRAY['backfill','reconciliation'],100,ARRAY['messages','attachments','customer_context'],ARRAY['messages.read'],'immutable','low_api_quota','backoff','cursor','full_authorized_content','QUALIFIED_OFFLINE',15,$3::uuid),
       ($1,'prev-meta-ads','meta-ads','act_preview_edu_01','ads_reporting_observation','official_rest_sdk_mcp',ARRAY['backfill','reconciliation'],100,ARRAY['spend','impressions','clicks','conversions'],ARRAY['ads.read'],'immutable','low_api_quota','backoff','cursor','full_authorized_content','QUALIFIED_OFFLINE',60,$4::uuid),
       ($1,'prev-tiktok-ads','tiktok-ads','77008899','ads_reporting_observation','official_rest_sdk_mcp',ARRAY['backfill','reconciliation'],100,ARRAY['spend','impressions','clicks','conversions'],ARRAY['ads.read'],'immutable','low_api_quota','backoff','cursor','full_authorized_content','QUALIFIED_OFFLINE',60,$5::uuid)
     ON CONFLICT (workspace_id, route_id) DO NOTHING`,
    [workspaceId, panHnConn, panHcmConn, metaConn, tiktokConn],
  );
  await db.query(
    `INSERT INTO adaptive_repair_proposal
       (proposal_id,workspace_id,route_id,provider,object_type,requested_scope,evidence_summary,risk_level,status,proposed_by)
     VALUES
       ($1::uuid,$2,'prev-meta-ads','meta-ads','ads_reporting_observation',$3::jsonb,'Thiếu 1 dòng báo cáo chiến dịch ngày 2026-12-19 (dữ liệu giả lập chờ duyệt O-REPAIR)','low','proposed',$4)`,
    [randomUUID(), workspaceId, JSON.stringify({ accountOrResource: 'act_preview_edu_01', partitionStart: '2026-12-19', partitionEnd: '2026-12-19' }), admin.userId],
  );

  // 2. Product Catalog (4 products) + Workspace Pricing Policies (5% Sales cap + 10% VIP promo)
  const prodIelts8 = randomUUID();
  const prodIeltsBase = randomUUID();
  const prodJlpt = randomUUID();
  const prodB2b = randomUUID();
  await db.query(
    `INSERT INTO crm_product_catalog (id,workspace_id,code,name,category,price_minor,currency,active,created_by)
     VALUES
       ($1::uuid,$5,'IELTS-800','Khóa IELTS 8.0 Chuyên Sâu (12 tuần)','course',12500000,'VND',TRUE,$6),
       ($2::uuid,$5,'IELTS-FND','Khóa IELTS Foundation 5.5 (8 tuần)','course',7500000,'VND',TRUE,$6),
       ($3::uuid,$5,'JLPT-N2','Khóa Luyện Thi JLPT N2 Cấp Tốc','course',15000000,'VND',TRUE,$6),
       ($4::uuid,$5,'CRM-B2B-25','Gói Triển Khai Doanh Nghiệp (25 nhân sự)','service',28000000,'VND',TRUE,$6)`,
    [prodIelts8, prodIeltsBase, prodJlpt, prodB2b, workspaceId, admin.userId],
  );
  await db.query(
    `INSERT INTO crm_pricing_policy (workspace_id,policy_code,display_name,policy_kind,eligible_segment,discount_pct,max_sales_discount_pct,allow_stacking,effective_from,active,created_by)
     VALUES
       ($1,'SALES-CAP-5','Giới hạn chiết khấu Sales tối đa 5%','sales_discount_cap','all',0,5,FALSE,'2026-01-01T00:00:00Z',TRUE,$2),
       ($1,'VIP-10','Ưu đãi học viên cũ & VIP 10%','promotion','vip',10,NULL,FALSE,'2026-01-01T00:00:00Z',TRUE,$2)`,
    [workspaceId, admin.userId],
  );

  // 3. Customers (6 realistic profiles) + Tags + Notes + Pending Identity Candidate
  const cQuan = (await crm.createCustomer(sales, { displayName: 'Nguyễn Minh Quân', phone: '0901112233', email: 'minhquan.ielts@preview.invalid' })).customer.id;
  const cMinhQuang = (await crm.createCustomer(sales2, { displayName: 'Công ty TNHH Minh Quang', phone: '0902223344', email: 'ops@minhquang.preview.invalid' })).customer.id;
  const cThuHa = (await crm.createCustomer(cskh, { displayName: 'Trần Thu Hà', phone: '0903334455', email: 'thuha.support@preview.invalid' })).customer.id;
  const cHoangNam = (await crm.createCustomer(sales, { displayName: 'Lê Hoàng Nam', phone: '0904445566', email: 'hoangnam.n2@preview.invalid' })).customer.id;
  const cKhanhLinh = (await crm.createCustomer(sales, { displayName: 'Võ Khánh Linh', phone: '0901112233', email: 'khanhlinh.family@preview.invalid' })).customer.id;
  const cThuyDuong = (await crm.createCustomer(cskh, { displayName: 'Đặng Thùy Dương', phone: '0906667788', email: 'thuyduong@preview.invalid' })).customer.id;

  await db.query(
    `INSERT INTO crm_customer_tag(workspace_id,customer_id,tag_key,tag_label,created_by)
     VALUES
       ($1,$2::uuid,'vip-ielts','VIP IELTS',$6),
       ($1,$2::uuid,'repeat-buyer','Khách tái mua',$6),
       ($1,$3::uuid,'b2b-enterprise','Khách B2B',$6),
       ($1,$4::uuid,'cskh-priority','Ưu tiên CSKH',$6),
       ($1,$5::uuid,'jlpt-n2','Quan tâm JLPT N2',$6)`,
    [workspaceId, cQuan, cMinhQuang, cThuHa, cHoangNam, admin.userId],
  );
  await db.query(
    `INSERT INTO crm_customer_note(id,workspace_id,customer_id,body,author_user_id)
     VALUES
       ($1::uuid,$4,$5::uuid,'Học viên Nguyễn Minh Quân đã đóng đủ 12.500.000 VND khóa IELTS 8.0, đang cân nhắc mua thêm gói luyện viết 1-1 cho em trai.',$7),
       ($2::uuid,$4,$6::uuid,'Đại diện Công ty Minh Quang yêu cầu chiết khấu 10% cho gói 25 nhân sự — đã tạo yêu cầu phê duyệt chờ Quản lý duyệt.',$7),
       ($3::uuid,$4,$8::uuid,'Khách hàng báo cần đổi lịch học tối thứ 5 sang thứ 7, CSKH đang mở phiếu hỗ trợ xử lý.',$7)`,
    [randomUUID(), randomUUID(), randomUUID(), workspaceId, cQuan, cMinhQuang, sales.userId, cThuHa],
  );
  await db.query(
    `INSERT INTO crm_identity_candidate (id,workspace_id,source_entity_type,source_entity_id,matched_entity_type,matched_entity_id,match_signal,rationale,status,evidence_tier,confidence,window_days)
     VALUES ($1::uuid,$2,'customer',$3,'customer',$4,'phone','Trùng số điện thoại gia đình (cần nhân sự xác nhận thủ công, không tự gộp I-06)','pending_review','inferred',0.880,0)`,
    [randomUUID(), workspaceId, cQuan, cKhanhLinh],
  );

  // 4. Leads across multiple owners + Contact attempts + Appointments + Work Items + Pool + Qualification Candidates
  const makeLead = async (owner, name, utterance, extId) => {
    const res = await pilot.ingestScenario({
      workspaceId, ownerUserId: owner.userId, displayName: name, utterance,
      speaker: 'customer', connection: 'connected-conversation', externalRecordId: extId,
      isSynthetic: true, acquisitionMode: 'automatic_observation', acquisitionSource: 'system',
    });
    return res.lead.id;
  };
  const lQuan = await makeLead(sales, 'Nguyễn Minh Quân — IELTS 8.0', 'Mình đăng ký khóa IELTS 8.0 khai giảng tháng 1 tại Hà Nội.', 'prev-lead-quan');
  const lMinhQuang = await makeLead(sales2, 'Công ty TNHH Minh Quang — Gói B2B', 'Bên mình cần báo giá gói 25 tài khoản cho team kinh doanh.', 'prev-lead-b2b');
  const lHoangNam = await makeLead(sales, 'Lê Hoàng Nam — JLPT N2', 'Cho mình hỏi lịch khai giảng lớp JLPT N2 buổi tối.', 'prev-lead-nam');
  const lPool = await makeLead(sales2, 'Phạm Quang Khải — IELTS Foundation', 'Mình cần test đầu vào IELTS Foundation cuối tuần này.', 'prev-lead-pool');
  const lCskh = await makeLead(cskh, 'Trần Thu Hà — Gia hạn & Hỗ trợ', 'Mình cần hỗ trợ đổi lịch học và hỏi ưu đãi gia hạn.', 'prev-lead-ha');

  await crm.linkCustomerLead(admin, cQuan, { leadId: lQuan, reason: 'Xác nhận SĐT và hội thoại Page HN', evidenceRef: 'prev-rcpt-01' });
  await crm.linkCustomerLead(admin, cMinhQuang, { leadId: lMinhQuang, reason: 'Xác nhận email doanh nghiệp', evidenceRef: 'prev-rcpt-b2b' });
  await crm.linkCustomerLead(admin, cHoangNam, { leadId: lHoangNam, reason: 'Xác nhận SĐT đăng ký N2', evidenceRef: 'prev-rcpt-nam' });
  await crm.linkCustomerLead(admin, cThuHa, { leadId: lCskh, reason: 'Liên kết hồ sơ hỗ trợ CSKH', evidenceRef: 'prev-rcpt-sup' });

  // Zalo personal contact attempt + scheduled appointment + real Pilot Work Items (today + overdue)
  await contacts.record(sales, lQuan, {
    expectedVersion: 1, idempotencyKey: 'prev-ca-zalo-01', occurredAt: '2026-12-20T03:00:00.000Z',
    channel: 'zalo_personal', claimedResult: 'reached', followUpImplication: 'Khách hẹn tối thứ 5 xác nhận lịch khai giảng',
    reason: 'Gọi và nhắn Zalo cá nhân gửi lộ trình PDF', evidenceClass: 'manual_declared',
  });
  await contacts.record(sales, lQuan, {
    expectedVersion: 2, idempotencyKey: 'prev-ca-appt-01', occurredAt: '2026-12-20T04:00:00.000Z',
    channel: 'appointment', claimedResult: 'reached', followUpImplication: 'Lịch test đầu vào IELTS 8.0 trực tiếp tại cơ sở HN',
    reason: 'Đặt lịch hẹn test đầu vào cùng học viên', evidenceClass: 'manual_declared',
    scheduledAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
  });
  await pilot.handoffToSales(lHoangNam, {
    context: 'Khách Lê Hoàng Nam hỏi lớp JLPT N2 tối, cần gửi bảng giá chi tiết trong ca sáng.',
    proposedAction: 'Gửi bảng giá JLPT N2 & gọi xác nhận lịch học thử (quá hạn)',
    responsibleParty: 'internal',
    origin: 'policy-sla',
    dueAt: new Date(Date.now() - 4 * 3600_000).toISOString(),
    actor: sales.userId,
    recipientUserId: sales.userId,
  });
  await pilot.handoffToSales(lMinhQuang, {
    context: 'Công ty TNHH Minh Quang đang chờ kết quả phê duyệt chiết khấu 10% cho gói 25 nhân sự.',
    proposedAction: 'Theo dõi phê duyệt chiết khấu 10% & gửi hợp đồng mẫu',
    responsibleParty: 'internal',
    origin: 'explicit-request',
    dueAt: new Date(Date.now() + 18 * 3600_000).toISOString(),
    actor: sales2.userId,
    recipientUserId: sales2.userId,
  });

  // Qualification Candidates (2 pending in Operations -> Sơ loại) + Lead Pool reclaim (1 ready to claim)
  await execution.createCandidate(admin, {
    sourceKind: 'conversation', sourceRef: 'pancake:pg-preview-hn-01:conv-prev-unnamed',
    intentClass: 'sales_inquiry', productCode: 'IELTS-FND', evidenceRefs: ['prev-rcpt-unnamed'],
  });
  await execution.createCandidate(admin, {
    sourceKind: 'lead_form', sourceRef: 'meta:form-ielts-q4:sub-009', customerId: cKhanhLinh,
    intentClass: 'sales_inquiry', productCode: 'IELTS-800', evidenceRefs: ['meta-sub-009'],
  });
  await db.query(`UPDATE lead SET created_at = now() - interval '5 days', updated_at = now() - interval '5 days' WHERE id = $1::uuid`, [lPool]);
  await execution.reclaimLeadToPool(manager, lPool, {
    reason: 'Thu hồi mẫu về Kho Lead chung sau 5 ngày chưa tương tác để Sales/CSKH nhận thử',
    forceOverride: true,
    overrideReasonCode: 'manager_rebalance',
  });

  // 5. Multi-Stage Deals (4 deals across actual workspace pipeline stages) + Approvals + Exceptions + Workflow
  const crmProfile = await crm.getProfile(admin);
  const stages = (crmProfile.pipelines?.[0]?.stages ?? []).map((s) => s.stageKey ?? s.key).filter(Boolean);
  const stQualified = stages[1] || 'qualified';
  const stProposal = stages[2] || stQualified;
  const stWon = stages.find((k) => /won/i.test(k)) || stages[stages.length - 1] || stProposal;

  const dQuanWon = (await crm.createDeal(sales, {
    leadId: lQuan, customerId: cQuan, productId: prodIelts8, title: 'IELTS 8.0 Chuyên Sâu — Khóa tháng 1',
    expectedValueMinor: 12_500_000, currency: 'VND', expectedCloseDate: '2026-12-22', forecastCategory: 'commit',
    customFieldValues: { expected_budget: 12_500_000 },
  })).deal.id;
  await crm.moveDealStage(sales, dQuanWon, { stageKey: stQualified, reason: 'Đã xác nhận trình độ đầu vào' });
  await crm.moveDealStage(sales, dQuanWon, { stageKey: stProposal, reason: 'Đã gửi báo giá chính thức' });
  await crm.moveDealStage(sales, dQuanWon, { stageKey: stWon, reason: 'Đã đối soát thanh toán sao kê', customFieldValues: { expected_budget: 12_500_000 } });

  const dQuanRepeat = (await crm.createDeal(sales, {
    leadId: lQuan, customerId: cQuan, productId: prodIeltsBase, title: 'Gói Luyện Viết 1-1 Tái Mua — Nguyễn Minh Quân',
    expectedValueMinor: 7_500_000, currency: 'VND', expectedCloseDate: '2027-01-10', episodeKind: 'repeat_purchase', forecastCategory: 'best_case',
  })).deal.id;
  await crm.moveDealStage(sales, dQuanRepeat, { stageKey: stQualified, reason: 'Khách cũ quan tâm gói kèm riêng' });

  const dB2b = (await crm.createDeal(sales2, {
    leadId: lMinhQuang, customerId: cMinhQuang, productId: prodB2b, title: 'Triển khai gói Doanh nghiệp 25 user — Minh Quang',
    expectedValueMinor: 28_000_000, currency: 'VND', expectedCloseDate: '2026-12-30', forecastCategory: 'commit',
  })).deal.id;
  await crm.moveDealStage(sales2, dB2b, { stageKey: stQualified, reason: 'Đã họp khảo sát nhu cầu với Giám đốc kinh doanh' });
  await crm.moveDealStage(sales2, dB2b, { stageKey: stProposal, reason: 'Chờ Quản lý phê duyệt chiết khấu 10%' });

  await crm.createDeal(sales, {
    leadId: lHoangNam, customerId: cHoangNam, productId: prodJlpt, title: 'Khóa Luyện Thi JLPT N2 — Lê Hoàng Nam',
    expectedValueMinor: 15_000_000, currency: 'VND', expectedCloseDate: '2027-01-05', forecastCategory: 'pipeline',
  });

  // Pending Business Approvals (Manager can approve/reject directly in UI!)
  await governance.createApproval(sales2, {
    approvalKind: 'discount_exception', targetEntityType: 'crm_deal', targetEntityId: dB2b,
    impactPreview: { requestedDiscountPct: 10, standardCapPct: 5, dealTitle: 'Triển khai gói Doanh nghiệp 25 user — Minh Quang' },
    idempotencyKey: 'prev-ap-b2b-discount-10',
  });
  await governance.createApproval(sales, {
    approvalKind: 'lead_reclaim_transfer', targetEntityType: 'lead', targetEntityId: lHoangNam,
    impactPreview: { reason: 'Đề xuất hỗ trợ điều phối ca tối thứ 7' },
    idempotencyKey: 'prev-ap-nam-transfer',
  });

  // Operational Exceptions (open + warning)
  await governance.raiseException(manager, {
    sourceKind: 'sla', severity: 'critical', sourceEntityId: lHoangNam,
    summary: 'Hồ sơ Lê Hoàng Nam vượt hạn phản hồi 30 phút ca sáng — cần phân công kiểm tra.',
  });
  await governance.raiseException(admin, {
    sourceKind: 'assignment', severity: 'warning', sourceEntityId: lMinhQuang,
    summary: 'Bàn giao B2B Minh Quang đang chờ bổ sung thông tin xuất hóa đơn VAT.',
  });

  // Published Workflow Template + Active Instance
  await execution.publishWorkflowTemplate(admin, {
    templateKey: 'wf_b2b_discount_review',
    displayName: 'Quy trình rà soát chiết khấu B2B > 5%',
    requiredBranchStepKeys: ['sales_check', 'manager_approve'],
  });
  await execution.startWorkflowInstance(admin, {
    templateKey: 'wf_b2b_discount_review', targetEntityType: 'lead', targetEntityId: lMinhQuang,
  });

  // 6. Quotes, Orders, Corroborated vs Unverified Payments, Service Case, Onboarding, Retention & Consent
  const q1 = (await revenue.createQuote(sales, {
    customerId: cQuan, leadId: lQuan, dealId: dQuanWon, currency: 'VND',
    lines: [{ productId: prodIelts8, quantity: 1, discountMinor: 0 }], discountMinor: 0, notes: 'Báo giá chuẩn IELTS 8.0',
  })).quote.id;
  await revenue.issueQuote(sales, q1);
  await revenue.acceptQuote(sales, q1);
  const ord1 = (await revenue.convertQuoteToOrder(sales, q1, { idempotencyKey: 'prev-conv-q1' })).order.id;
  const pay1 = (await revenue.recordPaymentEvidence(sales, ord1, {
    entryKind: 'payment', amountMinor: 12_500_000, currency: 'VND', paymentMethod: 'bank_transfer',
    occurredAt: '2026-12-19T09:00:00.000Z', evidenceRef: 'prev-bank-ref-01',
  })).payment.id;
  await revenue.corroboratePaymentEvidence(manager, pay1, { note: 'Đã đối soát sao kê Vietcombank #VCB-1219', evidenceRef: 'prev-stmt-01' });

  // Second order with UNVERIFIED claimed payment (6.5M VND) — demonstrates Verified Cash != Claimed Payment!
  const ord2 = (await revenue.createOrder(sales, {
    customerId: cHoangNam, leadId: lHoangNam, currency: 'VND', grossAmountMinor: 15_000_000, externalOrderRef: 'ORD-PREV-JLPT-002',
  })).order.id;
  await revenue.recordPaymentEvidence(sales, ord2, {
    entryKind: 'payment', amountMinor: 6_500_000, currency: 'VND', paymentMethod: 'bank_transfer',
    occurredAt: '2026-12-20T10:15:00.000Z', evidenceRef: 'prev-unverified-claim-02',
  });

  // Active Quote awaiting acceptance (within 5% Sales cap)
  const q2 = (await revenue.createQuote(sales, {
    customerId: cQuan, leadId: lQuan, dealId: dQuanRepeat, currency: 'VND',
    lines: [{ productId: prodIeltsBase, quantity: 1, discountMinor: 0 }], discountMinor: 375_000, notes: 'Ưu đãi học viên cũ 5% (trong hạn mức Sales)',
  })).quote.id;
  await revenue.issueQuote(sales, q2);

  // Customer Success: Open Service Case + Onboarding Plan + Retention Schedule (suppressed!) + Consent Opt-Out
  await depth.createServiceCase(manager, {
    customerId: cQuan, orderId: ord1, ownerUserId: cskh.userId,
    title: 'Hỗ trợ chuyển lịch học tối thứ 5 sang thứ 7',
    category: 'scheduling', severity: 'high',
  });
  await lifecycle.createOnboardingPlan(manager, {
    customerId: cQuan, orderId: ord1, dealId: dQuanWon, ownerUserId: cskh.userId,
    stepTitles: ['Kiểm tra đầu vào IELTS', 'Bàn giao giáo trình PDF', 'Xác nhận lịch học thứ 7'],
  });
  await lifecycle.createRetentionSchedule(sales, {
    customerId: cQuan, parentOrderId: ord1, parentDealId: dQuanWon,
    renewalDueAt: '2026-12-28T09:00:00.000Z',
  });
  await consentScope.recordConsentPreference(cskh, {
    customerId: cThuyDuong, channel: 'all', purpose: 'marketing', status: 'opted_out',
    reason: 'Khách yêu cầu dừng nhận tin nhắn quảng bá (kiểm chứng chặn tiếp thị tự động)',
  });
  await consentScope.assignWorkspaceResource(admin, {
    userId: cskh.userId, resourceKind: 'page', resourceId: 'pg-preview-hn-01', scopeRole: 'operator',
  });
  await consentScope.assignConversation(manager, {
    nativeSystem: 'pancake', pageId: 'pg-preview-hn-01', conversationId: 'conv-prev-long-32',
    assigneeUserId: cskh.userId, status: 'active', reason: 'Phân công CSKH chăm sóc hội thoại Page HN',
  });

  // 7. Omnichannel Inbox (5 threads across 2 Pages + 32-msg history + authorized synthetic PNG/PDF cache + 3 SLA obligations)
  const pngAssetId = randomUUID();
  const pdfAssetId = randomUUID();
  const creativeThumbId = randomUUID();
  const pngBuf = Buffer.from(SYNTHETIC_PNG_B64, 'base64');
  await db.query(
    `INSERT INTO media_asset_record
       (asset_id,workspace_id,domain,storage_mode,state,provider,source_object_ref,mime_type,detected_mime_type,size_bytes,sha256,cached_content_b64,retention_expires_at)
     VALUES
       ($1::uuid,$4,'conversation_attachment','temporary_cache','available','pancake','att-prev-brochure-png','image/png','image/png',$5,$6,$7,now() + interval '7 days'),
       ($2::uuid,$4,'conversation_attachment','temporary_cache','available','pancake','att-prev-syllabus-pdf','application/pdf','application/pdf',$8,$9,$10,now() + interval '7 days'),
       ($3::uuid,$4,'ad_creative','temporary_cache','available','meta-ads','cr-prev-ielts-hero','image/png','image/png',$5,$6,$7,now() + interval '7 days')`,
    [
      pngAssetId, pdfAssetId, creativeThumbId, workspaceId,
      pngBuf.byteLength, createHash('sha256').update(pngBuf).digest('hex'), SYNTHETIC_PNG_B64,
      SYNTHETIC_PDF_BUF.byteLength, createHash('sha256').update(SYNTHETIC_PDF_BUF).digest('hex'), SYNTHETIC_PDF_BUF.toString('base64'),
    ],
  );

  const baseMs = Date.parse('2026-12-18T02:00:00.000Z');
  for (let i = 0; i < 32; i += 1) {
    const envId = randomUUID();
    const ts = new Date(baseMs + i * 90_000).toISOString();
    const obs = {
      occurredAt: ts,
      displayName: 'Nguyễn Minh Quân',
      pageName: 'IELTS Master Hà Nội',
      ...(i === 30 ? { attachments: [{ id: 'att-prev-brochure-png', type: 'image', mimeType: 'image/png', filename: 'Banner-Lo-Trinh-IELTS-8.0.png' }] } : {}),
      ...(i === 31 ? { attachments: [{ id: 'att-prev-syllabus-pdf', type: 'file', mimeType: 'application/pdf', filename: 'De-Cuong-IELTS-8.0.pdf' }] } : {}),
    };
    const msgText = i === 31
      ? 'Mình đã nhận file đề cương PDF và chuyển khoản đủ 12.500.000 VND rồi, nhờ trung tâm xác nhận lịch học thứ 7 nhé!'
      : i === 30
        ? 'Trung tâm gửi mình ảnh lộ trình học 12 tuần rất rõ ràng ạ.'
        : i % 2 === 0
          ? `Cho mình hỏi chi tiết lịch học tối thứ ${(i % 3) + 2} và cam kết đầu ra IELTS 8.0 (#${i + 1})`
          : `Dạ lớp IELTS 8.0 có 3 buổi/tuần kèm chữa bài Writing 1-1 ạ (#${i + 1}).`;
    await db.query(
      `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
       VALUES($1::uuid,$2,'pancake-synthetic',$3,'message.received',$4::timestamptz,$5::jsonb,$6,true)`,
      [envId, workspaceId, `prev-long-${i}`, ts, JSON.stringify({ utterance: msgText, speaker: i % 2 === 0 ? 'customer' : 'agent', original: {} }), `prev-lh-${i}`],
    );
    await db.query(
      `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,lead_id,observation,receipt_digest,disposition,created_at)
       VALUES($1::uuid,$2,$3::uuid,$4,'pancake','pg-preview-hn-01','conv-prev-long-32',$5,$6::uuid,$7::uuid,$8::jsonb,'{"alg":"sha256"}'::jsonb,'stored',$9::timestamptz)`,
      [randomUUID(), workspaceId, panHnConn, `prev-rcpt-${String(i + 1).padStart(2, '0')}`, `pm-${i}`, envId, lQuan, JSON.stringify(obs), ts],
    );
  }

  const extraThreads = [
    { conn: panHcmConn, pageId: 'pg-preview-hcm-02', convId: 'conv-prev-same-name-p2', rcpt: 'prev-rcpt-dup', leadId: null, ts: '2026-12-20T04:15:00.000Z', utterance: 'Chào shop, mình là Nguyễn Minh Quân chi nhánh TP.HCM hỏi lớp giao tiếp buổi tối.', obs: { occurredAt: '2026-12-20T04:15:00.000Z', displayName: 'Nguyễn Minh Quân', pageName: 'IELTS Master TP.HCM' } },
    { conn: panHnConn, pageId: 'pg-preview-hn-01', convId: 'conv-prev-unnamed', rcpt: 'prev-rcpt-unnamed', leadId: null, ts: '2026-12-20T05:10:00.000Z', utterance: 'Cho mình xin học phí lớp IELTS Foundation cấp tốc tháng 1 ạ.', obs: { occurredAt: '2026-12-20T05:10:00.000Z', pageName: 'IELTS Master Hà Nội' } },
    { conn: panHnConn, pageId: 'pg-preview-hn-01', convId: 'conv-prev-support-nolead', rcpt: 'prev-rcpt-sup', leadId: null, ts: '2026-12-20T06:00:00.000Z', utterance: 'Nhờ CSKH gửi lại biên lai học phí tháng 12 giúp mình (yêu cầu hỗ trợ, không tự tạo Lead).', obs: { occurredAt: '2026-12-20T06:00:00.000Z', displayName: 'Trần Thu Hà', pageName: 'IELTS Master Hà Nội' } },
    { conn: panHcmConn, pageId: 'pg-preview-hcm-02', convId: 'conv-prev-b2b-vip', rcpt: 'prev-rcpt-b2b', leadId: lMinhQuang, ts: '2026-12-20T06:45:00.000Z', utterance: 'Bên Công ty Minh Quang cần chốt hợp đồng gói 25 nhân sự trong tuần này nếu được duyệt ưu đãi 10%.', obs: { occurredAt: '2026-12-20T06:45:00.000Z', displayName: 'Công ty TNHH Minh Quang', pageName: 'IELTS Master TP.HCM' } },
  ];
  for (const t of extraThreads) {
    const envId = randomUUID();
    await db.query(
      `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
       VALUES($1::uuid,$2,'pancake-synthetic',$3,'message.received',$4::timestamptz,$5::jsonb,$6,true)`,
      [envId, workspaceId, `ext-${t.rcpt}`, t.ts, JSON.stringify({ utterance: t.utterance, speaker: 'customer', original: {} }), `h-${t.rcpt}`],
    );
    await db.query(
      `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,lead_id,observation,receipt_digest,disposition,created_at)
       VALUES($1::uuid,$2,$3::uuid,$4,'pancake',$5,$6,$7,$8::uuid,$9::uuid,$10::jsonb,'{"alg":"sha256"}'::jsonb,'stored',$11::timestamptz)`,
      [randomUUID(), workspaceId, t.conn, t.rcpt, t.pageId, t.convId, `m-${t.rcpt}`, envId, t.leadId, JSON.stringify(t.obs), t.ts],
    );
  }

  // Attention SLA Obligations (BREACHING, OPEN_SCHEDULED, CLOSED_HUMAN)
  await db.query(
    `INSERT INTO attention_obligation
       (id,workspace_id,connection_id,native_system,page_id,conversation_id,conversation_ref_key,scope_kind,lead_scope_key,effective_lead_id,origin_lead_id,cycle_id,cycle_no,revision,lifecycle_state,chronology_status,earliest_unanswered_at,latest_trusted_inbound_at,deadline_status,due_at,is_synthetic)
     VALUES
       ($1::uuid,$4,$5::uuid,'pancake','pg-preview-hn-01','conv-prev-unnamed','pancake:pg-preview-hn-01:conv-prev-unnamed','unlinked_conversation','unlinked:conversation',NULL,NULL,$7::uuid,1,1,'BREACHING','ORDERED',now() - interval '45 minutes',now() - interval '45 minutes','COMPUTED',now() - interval '15 minutes',TRUE),
       ($2::uuid,$4,$6::uuid,'pancake','pg-preview-hcm-02','conv-prev-b2b-vip','pancake:pg-preview-hcm-02:conv-prev-b2b-vip','lead','lead:' || $10::text,$10::uuid,$10::uuid,$8::uuid,1,1,'OPEN_SCHEDULED','ORDERED',now() - interval '10 minutes',now() - interval '10 minutes','COMPUTED',now() + interval '20 minutes',TRUE),
       ($3::uuid,$4,$5::uuid,'pancake','pg-preview-hn-01','conv-prev-long-32','pancake:pg-preview-hn-01:conv-prev-long-32','lead','lead:' || $11::text,$11::uuid,$11::uuid,$9::uuid,1,1,'CLOSED_HUMAN','ORDERED',now() - interval '2 hours',now() - interval '2 hours','NOT_APPLICABLE',NULL,TRUE)`,
    [randomUUID(), randomUUID(), randomUUID(), workspaceId, panHnConn, panHcmConn, randomUUID(), randomUUID(), randomUUID(), lMinhQuang, lQuan],
  );

  // 8. 3-Level Meta (VND) + TikTok (USD) Ads Hierarchy, Creatives, Marketing Initiative & Optimization Experiment
  const adsObs = [
    [metaConn, 'meta-ads', 'act_preview_edu_01/campaigns/cmp-ielts-q4', 'act_preview_edu_01', '2026-12-18', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-q4', campaignName: 'IELTS Intensive Q4 2026' }, { spend: 4200000, impressions: 76000, clicks: 1820, leads: 13, conversions: 13 }],
    [metaConn, 'meta-ads', 'act_preview_edu_01/campaigns/cmp-ielts-q4', 'act_preview_edu_01', '2026-12-19', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-q4', campaignName: 'IELTS Intensive Q4 2026' }, { spend: 4500000, impressions: 82000, clicks: 1950, leads: 14, conversions: 14 }],
    [metaConn, 'meta-ads', 'act_preview_edu_01/campaigns/cmp-ielts-retarget', 'act_preview_edu_01', '2026-12-19', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-retarget', campaignName: 'IELTS Retargeting Học thử (CTR thấp)' }, { spend: 2650000, impressions: 41000, clicks: 210, leads: 0, conversions: 0 }],
    [metaConn, 'meta-ads', 'act_preview_edu_01/adsets/as-hn-1824', 'act_preview_edu_01', '2026-12-19', 'VND', 'ad_set', { entityLevel: 'ad_set', parentEntityId: 'cmp-ielts-q4', campaignId: 'cmp-ielts-q4', adSetName: 'AdSet Hà Nội 18-24' }, { spend: 2700000, impressions: 49000, clicks: 1200, leads: 9, conversions: 9 }],
    [metaConn, 'meta-ads', 'act_preview_edu_01/ads/ad-ielts-01', 'act_preview_edu_01', '2026-12-19', 'VND', 'ad', { entityLevel: 'ad', parentEntityId: 'as-hn-1824', campaignId: 'cmp-ielts-q4', creativeId: 'cr-prev-ielts-hero', adName: 'Video Lộ Trình IELTS 8.0 12 Tuần' }, { spend: 1900000, impressions: 34000, clicks: 880, leads: 7, conversions: 7, video_p25_watched_actions: 3100, video_thruplay_watched_actions: 1120 }],
    [tiktokConn, 'tiktok-ads', 'advertisers/77008899/campaigns/tt-crm-b2b', '77008899', '2026-12-18', 'USD', 'campaign', { entityLevel: 'campaign', campaignId: 'tt-crm-b2b', campaignName: 'CRM SaaS B2B Q4' }, { spend: 295, impressions: 38200, clicks: 790, leads: 5, conversions: 5 }],
    [tiktokConn, 'tiktok-ads', 'advertisers/77008899/campaigns/tt-crm-b2b', '77008899', '2026-12-19', 'USD', 'campaign', { entityLevel: 'campaign', campaignId: 'tt-crm-b2b', campaignName: 'CRM SaaS B2B Q4' }, { spend: 320, impressions: 41000, clicks: 860, leads: 6, conversions: 6 }],
    [tiktokConn, 'tiktok-ads', 'advertisers/77008899/adgroups/tt-ag-hcm', '77008899', '2026-12-19', 'USD', 'ad_set', { entityLevel: 'ad_set', parentEntityId: 'tt-crm-b2b', campaignId: 'tt-crm-b2b', adSetName: 'AdGroup HCM SME Founders' }, { spend: 180, impressions: 24000, clicks: 510, leads: 4, conversions: 4 }],
    [tiktokConn, 'tiktok-ads', 'advertisers/77008899/ads/tt-ad-demo-01', '77008899', '2026-12-19', 'USD', 'ad', { entityLevel: 'ad', parentEntityId: 'tt-ag-hcm', campaignId: 'tt-crm-b2b', creativeId: 'cr-prev-tt-demo', adName: 'Case Study CRM SME 60s' }, { spend: 180, impressions: 24000, clicks: 510, leads: 4, conversions: 4, video_p25_watched_actions: 4200, video_p100_watched_actions: 980, video_thruplay_watched_actions: 1850 }],
  ];
  for (const [cId, prov, nativeId, scope, day, cur, qShape, dims, mets] of adsObs) {
    await db.query(
      `INSERT INTO ads_reporting_observation
         (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness,data_origin)
       VALUES
         ($1::uuid,$2,$3::uuid,$4,'acquisition-reporting',1,$5,$6,$7,$7,'Asia/Ho_Chi_Minh',$8,'currency-major-decimal',$9,$10::jsonb,$11::jsonb,'{"executionMode":"synthetic"}'::jsonb,'complete','synthetic')`,
      [randomUUID(), workspaceId, cId, prov, nativeId, scope, day, cur, qShape, JSON.stringify(dims), JSON.stringify(mets)],
    );
  }
  await db.query(
    `INSERT INTO ads_entity_metadata
       (workspace_id,provider,advertiser_scope,entity_level,entity_id,native_resource_id,parent_entity_id,campaign_id,entity_name,status,objective,currency,account_timezone)
     VALUES
       ($1,'meta-ads','act_preview_edu_01','campaign','cmp-ielts-q4','act_preview_edu_01/campaigns/cmp-ielts-q4',NULL,'cmp-ielts-q4','IELTS Intensive Q4 2026','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_preview_edu_01','campaign','cmp-ielts-retarget','act_preview_edu_01/campaigns/cmp-ielts-retarget',NULL,'cmp-ielts-retarget','IELTS Retargeting Học thử (CTR thấp)','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_preview_edu_01','ad_set','as-hn-1824','act_preview_edu_01/adsets/as-hn-1824','cmp-ielts-q4','cmp-ielts-q4','AdSet Hà Nội 18-24','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_preview_edu_01','ad','ad-ielts-01','act_preview_edu_01/ads/ad-ielts-01','as-hn-1824','cmp-ielts-q4','Video Lộ Trình IELTS 8.0 12 Tuần','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77008899','campaign','tt-crm-b2b','advertisers/77008899/campaigns/tt-crm-b2b',NULL,'tt-crm-b2b','CRM SaaS B2B Q4','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77008899','ad_set','tt-ag-hcm','advertisers/77008899/adgroups/tt-ag-hcm','tt-crm-b2b','tt-crm-b2b','AdGroup HCM SME Founders','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77008899','ad','tt-ad-demo-01','advertisers/77008899/ads/tt-ad-demo-01','tt-ag-hcm','tt-crm-b2b','Case Study CRM SME 60s','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh')
     ON CONFLICT (workspace_id, provider, advertiser_scope, entity_level, entity_id) DO NOTHING`,
    [workspaceId],
  );
  await db.query(
    `INSERT INTO adaptive_reconciled_record
       (workspace_id,canonical_key,provider,account_or_resource,object_type,native_key,partition_day,lifecycle_state,latest_effective_at,occurred_at,first_ingested_at,last_ingested_at,resolved_fields,field_provenance)
     VALUES
       ($1,'meta-ads|act_preview_edu_01|ads_creative|cr-prev-ielts-hero','meta-ads','act_preview_edu_01','ads_creative','cr-prev-ielts-hero','2026-12-19','active',now(),now(),now(),now(),'{"title":"Video Lộ Trình IELTS 8.0 Trong 12 Tuần","currency":"VND","videoP25":3100,"thruplay":1120,"impressions":82000,"clicks":1950,"spend":4500000,"linkedAdIds":["ad-ielts-01"]}'::jsonb,'{}'::jsonb),
       ($1,'tiktok-ads|77008899|ads_creative|cr-prev-tt-demo','tiktok-ads','77008899','ads_creative','cr-prev-tt-demo','2026-12-19','active',now(),now(),now(),now(),'{"title":"Case Study CRM SME 60s — Tăng 2x tỷ lệ chốt","currency":"USD","videoP25":4200,"videoP100":980,"thruplay":1850,"impressions":24000,"clicks":510,"spend":180,"linkedAdIds":["tt-ad-demo-01"]}'::jsonb,'{}'::jsonb)`,
    [workspaceId],
  );
  await lifecycle.createInitiative(marketing, {
    code: 'PREV-Q1-2027', displayName: 'Chiến dịch Tuyển sinh Q1/2027 (Đa nền tảng)',
    goalDescription: 'Mở rộng tệp học viên IELTS 8.0 và doanh nghiệp B2B',
    linkedCampaignRefs: ['meta-ads:cmp-ielts-q4', 'tiktok-ads:tt-crm-b2b'],
  });
  await lifecycle.createExperiment(marketing, {
    provider: 'meta-ads', targetEntityRef: 'meta-ads:cmp-ielts-retarget',
    hypothesis: 'Thay mới video hook 3 giây đầu cho nhóm Retargeting CTR 0.51% để cải thiện tỷ lệ nhấp.',
    decision: 'accepted_manual_applied',
  });

  // 9. Knowledge Base (2 approved + 1 draft + 1 AI-excluded) + AI Workspace / Workforce / Automation Drafts
  const kbProv = { sourceKind: 'synthetic_fixture', sourceSystem: 'owner-preview', sourceRef: 'preview-kb', capturedAt: '2026-12-20T00:00:00.000Z' };
  await knowledge.ingestDocument(admin, {
    externalKey: 'kb:prev:tuition-2026', title: 'Chính sách học phí & hoàn trả IELTS / JLPT 2026 (Chính thức)',
    content: 'Học phí IELTS 8.0: 12.500.000 VND (12 tuần), IELTS Foundation: 7.500.000 VND, JLPT N2: 15.000.000 VND. Hoàn học phí trong 7 ngày đầu nếu chưa phù hợp.',
    isSynthetic: true, approvalStatus: 'approved', allowedRoles: null, excludeFromAiRetrieval: false, provenance: kbProv,
  });
  await knowledge.ingestDocument(admin, {
    externalKey: 'kb:prev:discount-governance', title: 'Quy định hạn mức chiết khấu & Phê duyệt Quản lý',
    content: 'Nhân viên kinh doanh được áp dụng chiết khấu tối đa 5%. Mức trên 5% bắt buộc gửi Yêu cầu phê duyệt cho Quản lý thương mại trước khi xuất báo giá.',
    isSynthetic: true, approvalStatus: 'approved', allowedRoles: null, excludeFromAiRetrieval: false, provenance: kbProv,
  });
  await knowledge.ingestDocument(admin, {
    externalKey: 'kb:prev:draft-promo', title: 'Bản nháp ưu đãi Tết 20% (Chưa duyệt — AI không được dẫn)',
    content: 'Bản nháp nội bộ thử nghiệm mức giảm 20% chưa phê duyệt.',
    isSynthetic: true, approvalStatus: 'draft', allowedRoles: null, excludeFromAiRetrieval: false, provenance: kbProv,
  });
  await knowledge.ingestDocument(admin, {
    externalKey: 'kb:prev:salary-excluded', title: 'Bảng lương & hoa hồng nội bộ (Loại trừ khỏi AI)',
    content: 'Tài liệu nhạy cảm nội bộ, gắn cờ excludeFromAiRetrieval=true.',
    isSynthetic: true, approvalStatus: 'approved', allowedRoles: ['admin'], excludeFromAiRetrieval: true, provenance: kbProv,
  });

  await db.query(
    `INSERT INTO ai_memory_entry(id,workspace_id,tier,scope_kind,scope_id,memory_key,fact_kind,content,provenance_json,status,created_by)
     VALUES
       ($1::uuid,$3,'semantic','workspace','workspace','sales_discount_cap','verified_fact','Hạn mức chiết khấu Sales là 5%; vượt mức cần Quản lý phê duyệt.','{"source":"kb:prev:discount-governance"}'::jsonb,'active',$4),
       ($2::uuid,$3,'episodic','customer',$5,'schedule_preference','verified_fact','Học viên Nguyễn Minh Quân ưu tiên lịch học cuối tuần (thứ 7).','{"source":"conv-prev-long-32"}'::jsonb,'active',$4)`,
    [randomUUID(), randomUUID(), workspaceId, admin.userId, cQuan],
  );
  const runId = randomUUID();
  await db.query(
    `INSERT INTO agent_run(id,workspace_id,agent_id,agent_version,trigger_kind,status,generation_mode,actor_user_id,actor_role,input_summary,tools_invoked,step_count)
     VALUES($1::uuid,$2,'AG-03_MANAGER_OPS_COPILOT','1.0','manual','completed','DETERMINISTIC_RULES',$3,'admin','{"scope":"owner-preview"}'::jsonb,'{}',2)`,
    [runId, workspaceId, admin.userId],
  );
  await db.query(
    `INSERT INTO agent_action_proposal(id,workspace_id,run_id,agent_id,template_id,proposal_kind,target_entity_type,target_entity_id,title,rationale,payload_json,idempotency_key,status,version,created_by)
     VALUES
       ($1::uuid,$3,$4::uuid,'AG-03_MANAGER_OPS_COPILOT','AUT-T02','handoff_review','lead',$5,'Rà soát hồ sơ Lê Hoàng Nam quá hạn công việc 6 giờ','Phát hiện từ dữ liệu giả lập Owner Preview — chờ Quản lý phê duyệt trước khi tạo nhắc việc.','{"overdueHours":6}'::jsonb,'prev-prop-01','pending_review',1,$6),
       ($2::uuid,$3,$4::uuid,'AG-05_MARKETING_INTELLIGENCE','AUT-T03','follow_up_work_item','lead',$7,'Kiểm tra chiến dịch Retargeting CTR thấp 0.51%','Chỉ đề xuất kiểm tra nội bộ — tuyệt đối không tự sửa chiến dịch Meta Ads.','{"ctrPct":0.51}'::jsonb,'prev-prop-02','pending_review',1,$6)`,
    [randomUUID(), randomUUID(), workspaceId, runId, lHoangNam, admin.userId, lQuan],
  );
  await db.query(
    `INSERT INTO workflow_automation_draft(id,workspace_id,version,status,prompt_text,name,spec_json,validation_json,created_by)
     VALUES
       ($1::uuid,$3,1,'draft','Khi hội thoại quá hạn SLA 30 phút thì lập nhắc việc cho Quản lý','Cảnh báo quá hạn phản hồi SLA 30 phút','{"trigger":"sla.breach.30m","action":"create_manager_work_item","draftOnly":true}'::jsonb,'{"valid":true}'::jsonb,$4),
       ($2::uuid,$3,1,'draft','Nhắc nhân viên kinh doanh khi công việc tư vấn quá hạn 4 giờ','Nhắc việc quá hạn 4 giờ cho Sales','{"trigger":"work_item.overdue.4h","action":"create_follow_up_proposal","draftOnly":true}'::jsonb,'{"valid":true}'::jsonb,$4)`,
    [randomUUID(), randomUUID(), workspaceId, admin.userId],
  );

  return {
    alreadySeeded: false,
    customers: 6,
    leads: 5,
    deals: 4,
    inboxThreads: 5,
    inboxMessages: 36,
    adsObservations: adsObs.length,
    knowledgeDocs: 4,
  };
}
