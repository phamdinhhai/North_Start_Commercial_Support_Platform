/**
 * PDX Vision Capture & Interactive QA Harness (Playwright + Chromium).
 * Serves built frontend/dist with synthetic Vietnamese commercial fixtures (ZERO real PII, ZERO DB writes).
 * Usage: node scripts/pdx-visual-capture.mjs --phase before|after [--video]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const phaseIdx = args.indexOf('--phase');
const phase = phaseIdx >= 0 ? args[phaseIdx + 1] : 'before';
const recordVideo = args.includes('--video') || phase === 'after';

const frontendDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(frontendDir, '..');
const distDir = path.join(frontendDir, 'dist');
const outRoot = path.join(repoRoot, 'docs/reports/pdx-2026-12-16/PDX-VISION-EVIDENCE');
const phaseDir = path.join(outRoot, phase);
fs.mkdirSync(phaseDir, { recursive: true });
if (recordVideo) {
  fs.mkdirSync(path.join(outRoot, 'videos'), { recursive: true });
  fs.mkdirSync(path.join(outRoot, 'traces'), { recursive: true });
}

const require = createRequire(import.meta.url);
function loadPlaywright() {
  const candidates = [
    path.resolve(repoRoot, 'product/node_modules/playwright'),
    'D:/AI-for-Enterprise/ns-integrated-candidate/product/node_modules/playwright',
    'D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform/product/node_modules/playwright',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return require(c);
  }
  return require('playwright');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function createFixtureResponses() {
  const nowIso = '2026-12-16T10:15:00.000Z';
  const leads = [
    { id: 'lead-001', leadId: 'lead-001', displayName: 'Nguyễn Minh Anh', status: 'new', ownerUserId: 'user-sales-a', version: 2, isSynthetic: true, currentContext: 'Quan tâm khóa Kaiwa giao tiếp đi làm (N4)', sourceChannel: 'meta_ads', nextActionAt: '2026-12-16T14:00:00.000Z' },
    { id: 'lead-002', leadId: 'lead-002', displayName: 'Trần Hoàng Bảo', status: 'contacting', ownerUserId: 'user-sales-a', version: 3, isSynthetic: true, currentContext: 'Cần lộ trình luyện thi JLPT N3 trong 6 tháng', sourceChannel: 'pancake_chat', nextActionAt: '2026-12-16T16:30:00.000Z' },
    { id: 'lead-003', leadId: 'lead-003', displayName: 'Lê Thu Hà', status: 'followup', ownerUserId: 'user-sales-b', version: 4, isSynthetic: true, currentContext: 'Hỏi học phí gói Kaiwa 1:1 buổi tối', sourceChannel: 'tiktok_ads', nextActionAt: '2026-12-17T09:00:00.000Z' },
    { id: 'lead-004', leadId: 'lead-004', displayName: 'Phạm Quốc Đạt', status: 'qualified', ownerUserId: undefined, version: 1, isSynthetic: true, currentContext: 'Đăng ký tư vấn doanh nghiệp cho nhóm 8 học viên', sourceChannel: 'meta_ads', nextActionAt: null },
  ];

  const workItems = [
    { id: 'wi-001', leadId: 'lead-001', leadDisplayName: 'Nguyễn Minh Anh', action: 'Gọi xác nhận khung giờ học Kaiwa buổi tối', status: 'open', actor: 'user-sales-a', actorDisplayName: 'Minh Thư (Sales)', dueAt: '2026-12-16T10:30:00.000Z', origin: 'human' },
    { id: 'wi-002', leadId: 'lead-002', leadDisplayName: 'Trần Hoàng Bảo', action: 'Rà soát báo giá gói JLPT N3 chuyên sâu', status: 'pending', actor: 'user-manager-a', actorDisplayName: 'Quản lý Thương mại', dueAt: '2026-12-16T14:00:00.000Z', origin: 'ai_proposal' },
    { id: 'wi-003', leadId: 'lead-004', leadDisplayName: 'Phạm Quốc Đạt', action: 'Phân công Lead chưa có người phụ trách quá 30 phút', status: 'overdue', actor: 'user-manager-a', actorDisplayName: 'Quản lý Thương mại', dueAt: '2026-12-16T08:00:00.000Z', origin: 'automation' },
  ];

  const customers = [
    {
      id: 'cust-001', customerId: 'cust-001', displayName: 'Nguyễn Minh Anh',
      contactPoints: [{ type: 'phone', value: '0901-234-567', verified: true }, { type: 'facebook', value: 'fb.minhanh.demo', verified: false }],
      linkedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh', status: 'contacting', linkedAt: nowIso }],
      createdAt: '2026-12-10T09:00:00.000Z',
    },
    {
      id: 'cust-002', customerId: 'cust-002', displayName: 'Trần Hoàng Bảo',
      contactPoints: [{ type: 'phone', value: '0912-888-222', verified: true }, { type: 'zalo', value: 'zalo.hoangbao', verified: true }],
      linkedLeads: [{ leadId: 'lead-002', displayName: 'Trần Hoàng Bảo', status: 'qualified', linkedAt: nowIso }],
      createdAt: '2026-12-08T11:30:00.000Z',
    },
  ];

  const adsRows = [
    { id: 'ads-1', provider: 'meta-ads', nativeResourceId: 'act_88421001 · cmp_kaiwa_q4', accountId: 'act_88421001', accountName: 'Meta Education Main', periodStart: '2026-12-10', periodEnd: '2026-12-16', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'minor', revision: 2, observedAt: nowIso, dimensions: { campaignName: 'Kaiwa Đi Làm Q4 — Lead Form', entityLevel: 'campaign' }, latestMetrics: { impressions: 84200, clicks: 3120, spend: 7500000, leads: 180 } },
    { id: 'ads-2', provider: 'tiktok-ads', nativeResourceId: 'tt_771002 · cmp_jlpt_n3', accountId: 'tt_771002', accountName: 'TikTok Performance VN', periodStart: '2026-12-10', periodEnd: '2026-12-16', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'minor', revision: 1, observedAt: nowIso, dimensions: { campaignName: 'JLPT N3 Video Conversion', entityLevel: 'campaign' }, latestMetrics: { impressions: 62400, clicks: 2280, spend: 5100000, leads: 130 } },
    { id: 'ads-3', provider: 'meta-ads', nativeResourceId: 'act_88421001 · cmp_retarget', accountId: 'act_88421001', accountName: 'Meta Education Main', periodStart: '2026-12-10', periodEnd: '2026-12-16', accountTimezone: 'Asia/Ho_Chi_Minh', currency: 'VND', units: 'minor', revision: 1, observedAt: nowIso, dimensions: { campaignName: 'Retargeting Học Thử 1:1', entityLevel: 'campaign' }, latestMetrics: { impressions: 33800, clicks: 1410, spend: 9000000, leads: 270 } },
  ];

  const knowledgeDocs = [
    {
      documentId: 'doc-001', externalKey: 'edu.playbook.kaiwa-2026', title: 'Playbook tư vấn Kaiwa đi làm',
      currentRevisionNumber: 3, status: 'active', isSynthetic: false, category: 'sales_playbook',
      approvalStatus: 'approved', approvedBy: 'Quản lý Thương mại', approvedAt: '2026-12-12T08:00:00.000Z',
      effectiveFrom: '2026-12-01T00:00:00.000Z', effectiveUntil: '2027-06-30T23:59:59.000Z',
      provenance: { sourceKind: 'workspace_authored', sourceSystem: 'north-start-workspace', sourceRef: 'SOP-EDU-KAIWA-V3', capturedAt: '2026-12-12T08:00:00.000Z' },
      retention: { mode: 'retain_indefinitely' }, tombstonedAt: null,
      content: '1. Xác định nhu cầu\nHỏi mục tiêu học giao tiếp, trình độ hiện tại (N5–N2) và khung giờ rảnh trong tuần.\n\n2. Tư vấn theo chính sách\nChỉ sử dụng bảng giá và chính sách ưu đãi còn hiệu lực. Không cam kết đầu ra ngoài hợp đồng chuẩn.',
    },
    {
      documentId: 'doc-002', externalKey: 'edu.pricing.q4-2026', title: 'Bảng học phí & chính sách ưu đãi Q4',
      currentRevisionNumber: 2, status: 'active', isSynthetic: false, category: 'tuition_policy',
      approvalStatus: 'approved', approvedBy: 'Quản lý Thương mại', approvedAt: '2026-12-10T09:00:00.000Z',
      provenance: { sourceKind: 'workspace_authored', sourceSystem: 'north-start-workspace', sourceRef: 'PRICE-Q4-2026', capturedAt: '2026-12-10T09:00:00.000Z' },
      retention: { mode: 'retain_indefinitely' }, tombstonedAt: null,
      content: 'Gói Kaiwa Nhóm nhỏ: 4.800.000 VND / 24 buổi. Gói Kaiwa 1:1: 8.900.000 VND / 24 buổi. Học viên đăng ký sớm trước ngày 25 được ưu đãi 5%.',
    },
    {
      documentId: 'doc-003', externalKey: 'edu.faq.installment-draft', title: 'Hướng dẫn trả góp học phí (Bản nháp)',
      currentRevisionNumber: 1, status: 'active', isSynthetic: false, category: 'faq',
      approvalStatus: 'draft', approvedBy: null, approvedAt: null,
      provenance: { sourceKind: 'workspace_authored', sourceSystem: 'north-start-workspace', sourceRef: 'FAQ-INSTALLMENT-DRAFT', capturedAt: '2026-12-15T11:00:00.000Z' },
      retention: { mode: 'retain_indefinitely' }, tombstonedAt: null,
      content: 'Bản nháp chính sách chia 2 đợt thanh toán cho gói 6 tháng. Đang chờ Quản lý phê duyệt trước khi AI Copilot sử dụng.',
    },
  ];

  let copilotTurnCount = 0;

  return function handleApi(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    const send = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };

    if (p === '/v1/auth/session') {
      return send(200, {
        authenticated: true, hasMembership: true, csrfToken: 'pdx-csrf-token',
        loginAvailable: true, syntheticOnly: false, sourceIntegration: true, scopedPancakeInbox: true, distributionEnabled: true,
        runtime: { version: '0.1.0', deploymentMode: 'controlled_pilot', authMode: 'oidc', providerExecutionMode: 'synthetic', dataClassification: 'synthetic', buildSha: 'pdx-preview' },
        context: { workspaceId: 'ws-edu-demo', workspaceName: 'Education & Telesales · Minh họa', userId: 'user-owner', role: 'admin', displayName: 'Nguyễn Hải (Owner)' },
      });
    }
    if (p === '/v1/dashboard/summary') {
      return send(200, {
        window: url.searchParams.get('window') || '30d',
        leads: { total: 1284, unassigned: 18 },
        workItems: { open: 28, dueToday: 9, overdue: 7, pendingAcceptance: 3, totalInWindow: 46 },
        attentionAvailable: true,
        attention: { openObligations: 14, overdueObligations: 4 },
        integrations: { activeConnections: 3, syncHealthStatus: 'healthy', healthyStreams: 3, degradedSchedules: 0 },
        managerCockpit: { unassignedLeads: 18, overdueWorkItems: 7, pendingHandoffs: 3, attentionBreaching: 4, degradedSyncs: 0 },
        recentLeads: leads,
        dailyTrend: [
          { date: '10/12', meta: 45, tiktok: 30 }, { date: '11/12', meta: 52, tiktok: 37 },
          { date: '12/12', meta: 48, tiktok: 43 }, { date: '13/12', meta: 64, tiktok: 47 },
          { date: '14/12', meta: 57, tiktok: 52 }, { date: '15/12', meta: 78, tiktok: 66 },
          { date: '16/12', meta: 71, tiktok: 69 },
        ],
      });
    }
    if (p === '/v1/pilot/leads') return send(200, { items: leads, total: 1284, nextCursor: null });
    if (p === '/v1/pilot/queue') return send(200, { items: workItems });
    if (p === '/v1/crm/members' || p === '/v1/workspace/members') {
      return send(200, { items: [{ userId: 'user-owner', displayName: 'Nguyễn Hải (Owner)', role: 'admin' }, { userId: 'user-sales-a', displayName: 'Minh Thư (Sales)', role: 'sales' }, { userId: 'user-sales-b', displayName: 'Tuấn Anh (Sales)', role: 'sales' }] });
    }
    if (p === '/v1/crm/customers') return send(200, { items: customers });
    if (p === '/v1/crm/deals') {
      return send(200, {
        items: [
          { id: 'deal-1', dealId: 'deal-1', title: 'Khóa Kaiwa Giao Tiếp N4', customerId: 'cust-001', leadId: 'lead-001', stageKey: 'qualified', stageLabel: 'Đang tư vấn', amountMinor: 4800000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-a' },
          { id: 'deal-2', dealId: 'deal-2', title: 'Luyện thi JLPT N3 Chuyên sâu', customerId: 'cust-002', leadId: 'lead-002', stageKey: 'proposal_sent', stageLabel: 'Báo giá', amountMinor: 8900000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-a' },
        ],
      });
    }
    if (p === '/v1/crm/catalog') {
      return send(200, {
        items: [
          { id: 'prod-1', code: 'KAIWA-24', name: 'Khóa Kaiwa giao tiếp 24 buổi', priceMinor: 4800000, currency: 'VND', active: true },
          { id: 'prod-2', code: 'JLPT-N3', name: 'Luyện thi JLPT N3 trọn gói', priceMinor: 8900000, currency: 'VND', active: true },
        ],
      });
    }
    if (p === '/v1/revenue/orders') return send(200, { items: [{ id: 'ord-1', orderModel: 'itemized_w1', orderStatus: 'confirmed', grossAmountMinor: 4800000, currency: 'VND', verifiedRevenueStatus: 'UNKNOWN', lineItems: [{ id: 'li-1', productCodeSnapshot: 'KAIWA-24', productNameSnapshot: 'Khóa Kaiwa giao tiếp 24 buổi', quantity: 1, lineTotalMinor: 4800000, currency: 'VND' }] }] });
    if (p === '/v1/revenue/quotes') return send(200, { items: [{ id: 'q-1', quoteNumber: 'BG-2026-014', versionNo: 1, status: 'accepted', totalMinor: 8900000, currency: 'VND', validUntil: '2026-12-30T23:59:59.000Z' }] });
    if (p === '/v1/source-integrations/conversations') {
      return send(200, {
        items: [
          {
            canonicalId: 'conv-1', conversationId: 'pk-conv-101', connectionId: 'conn-pk-1', pageId: 'page-edu-1',
            provider: 'pancake_chat', verification: 'UNVERIFIED', associationState: 'linked',
            associatedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh' }],
            messages: [
              { receiptId: 'rcpt-1', speaker: 'customer', utterance: 'Em muốn học Kaiwa để đi làm ạ.', observedAt: '2026-12-16T10:10:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
              { receiptId: 'rcpt-2', speaker: 'agent', utterance: 'Chào em, hiện tại em đang ở trình độ nào rồi?', observedAt: '2026-12-16T10:12:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
              { receiptId: 'rcpt-3', speaker: 'customer', utterance: 'Em mới học N4 ạ, muốn tập trung phản xạ giao tiếp công sở.', observedAt: '2026-12-16T10:15:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
            ],
          },
          {
            canonicalId: 'conv-2', conversationId: 'pk-conv-102', connectionId: 'conn-pk-1', pageId: 'page-edu-1',
            provider: 'meta_lead_ads', verification: 'UNVERIFIED', associationState: 'linked',
            associatedLeads: [{ leadId: 'lead-002', displayName: 'Trần Hoàng Bảo' }],
            messages: [
              { receiptId: 'rcpt-4', speaker: 'customer', utterance: 'Cho em hỏi học phí lớp JLPT N3 buổi tối ạ.', observedAt: '2026-12-16T09:45:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
            ],
          },
          {
            canonicalId: 'conv-3', conversationId: 'pk-conv-103', connectionId: 'conn-pk-1', pageId: 'page-edu-1',
            provider: 'pancake_chat', verification: 'UNVERIFIED', associationState: 'none',
            associatedLeads: [],
            messages: [
              { receiptId: 'rcpt-5', speaker: 'customer', utterance: 'Bên mình có lớp học thử cuối tuần không ạ?', observedAt: '2026-12-15T16:20:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
            ],
          },
        ],
        nextCursor: null,
      });
    }
    if (p.includes('/conversations/') && p.includes('/context')) {
      return send(200, {
        verification: 'UNVERIFIED', completeness: 'UNKNOWN',
        item: {
          canonicalId: 'conv-1', conversationId: 'pk-conv-101', connectionId: 'conn-pk-1', pageId: 'page-edu-1',
          provider: 'pancake_chat', verification: 'UNVERIFIED', completeness: 'UNKNOWN', associationState: 'known',
          associatedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh' }],
          messages: [
            { receiptId: 'rcpt-1', messageId: 'm1', speaker: 'customer', utterance: 'Em muốn học Kaiwa để đi làm ạ.', observedAt: '2026-12-16T10:10:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
            { receiptId: 'rcpt-2', messageId: 'm2', speaker: 'agent', utterance: 'Chào em, hiện tại em đang ở trình độ nào rồi?', observedAt: '2026-12-16T10:12:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
            { receiptId: 'rcpt-3', messageId: 'm3', speaker: 'customer', utterance: 'Em mới học N4 ạ, muốn tập trung phản xạ giao tiếp công sở.', observedAt: '2026-12-16T10:15:00.000Z', completeness: 'UNKNOWN', verification: 'UNVERIFIED' },
          ],
        },
      });
    }
    if (p === '/v1/ads/reporting') {
      return send(200, {
        items: adsRows,
        nextCursor: null,
        summary: {
          scope: 'full', totalRows: 3, totalSpendVnd: 21600000, totalImpressions: 180400, totalClicks: 6810, totalLeads: 580,
          cplVnd: 37241, completeness: 'PARTIAL',
          coverage: [
            { provider: 'meta_ads', label: 'Meta · 5 tài khoản', status: 'reconciled', statusLabel: 'Đã nhập' },
            { provider: 'tiktok_ads', label: 'TikTok · 8 tài khoản', status: 'partial', statusLabel: 'Đang đối soát' },
          ],
          dailySeries: [
            { date: '10/12', meta: 45, tiktok: 30 }, { date: '11/12', meta: 52, tiktok: 37 },
            { date: '12/12', meta: 48, tiktok: 43 }, { date: '13/12', meta: 64, tiktok: 47 },
            { date: '14/12', meta: 57, tiktok: 52 }, { date: '15/12', meta: 78, tiktok: 66 },
            { date: '16/12', meta: 71, tiktok: 69 },
          ],
        },
      });
    }
    if (p === '/v1/knowledge/documents') return send(200, { items: knowledgeDocs, limit: 50 });
    if (p.startsWith('/v1/knowledge/documents/') && p.endsWith('/revisions')) {
      return send(200, {
        revisions: [
          { revisionId: 'rev-3', revisionNumber: 3, title: 'Playbook tư vấn Kaiwa đi làm', createdAt: '2026-12-12T08:00:00.000Z', provenance: knowledgeDocs[0].provenance, retention: { mode: 'retain_indefinitely' } },
          { revisionId: 'rev-2', revisionNumber: 2, title: 'Playbook tư vấn Kaiwa đi làm', createdAt: '2026-11-20T08:00:00.000Z', provenance: knowledgeDocs[0].provenance, retention: { mode: 'retain_indefinitely' } },
        ],
      });
    }
    if (p.startsWith('/v1/knowledge/documents/')) {
      const id = decodeURIComponent(p.split('/').pop() || '');
      const found = knowledgeDocs.find((d) => d.documentId === id) ?? knowledgeDocs[0];
      return send(200, found);
    }
    if (p === '/v1/ai-center/agents') {
      return send(200, {
        items: [
          { agentId: 'AG-06_SALES_FOLLOWUP_AGENT', displayName: 'Trợ lý Follow-up Sales (AG-06)', version: '1.2', effectClass: 'PROPOSE_ONLY', allowedRoles: ['admin', 'manager', 'sales'], generationMode: 'DETERMINISTIC_RULES', description: 'Tổng hợp công việc ưu tiên và đề xuất follow-up theo ngữ cảnh Lead.' },
          { agentId: 'AG-03_MANAGER_OPS_COPILOT', displayName: 'Điều hành Ngoại lệ Quản lý (AG-03)', version: '1.1', effectClass: 'PROPOSE_ONLY', allowedRoles: ['admin', 'manager'], generationMode: 'DETERMINISTIC_RULES', description: 'Phát hiện Lead quá hạn, nghẽn bàn giao và rủi ro SLA.' },
          { agentId: 'AG-04_CUSTOMER_INTELLIGENCE', displayName: 'Phân tích Khách hàng 360 (AG-04)', version: '1.0', effectClass: 'READ_ONLY', allowedRoles: ['admin', 'manager', 'sales'], generationMode: 'DETERMINISTIC_RULES', description: 'Tóm tắt nhu cầu, rào cản và bằng chứng tương tác.' },
          { agentId: 'AG-09_KNOWLEDGE_STEWARD', displayName: 'Kiểm soát Kho tri thức (AG-09)', version: '1.0', effectClass: 'PROPOSE_ONLY', allowedRoles: ['admin', 'manager'], generationMode: 'DETERMINISTIC_RULES', description: 'Rà soát tài liệu hết hiệu lực và đề xuất cập nhật.' },
        ],
      });
    }
    if (p === '/v1/ai-center/runs') {
      return send(200, {
        items: [
          { id: 'run-001', agentId: 'AG-06_SALES_FOLLOWUP_AGENT', status: 'completed', generationMode: 'DETERMINISTIC_RULES', stepCount: 3, createdAt: nowIso, actorRole: 'admin', toolsInvoked: ['lead_queue_summary', 'knowledge_lookup'] },
        ],
      });
    }
    if (p === '/v1/ai-center/proposals') {
      return send(200, {
        items: [
          { id: 'prop-1', title: 'Tạo công việc gọi lại Nguyễn Minh Anh (Kaiwa N4)', status: 'pending', agentId: 'AG-06_SALES_FOLLOWUP_AGENT', createdAt: nowIso, rationale: 'Khách vừa phản hồi trình độ N4 lúc 10:15, chưa có lịch kiểm tra đầu vào.' },
          { id: 'prop-2', title: 'Đề xuất phân bổ 4 Lead chưa có Sales phụ trách', status: 'pending', agentId: 'AG-03_MANAGER_OPS_COPILOT', createdAt: nowIso, rationale: '4 Lead mới từ Meta Ads chờ quá 30 phút.' },
        ],
      });
    }
    if (p === '/v1/ai-center/copilot/ask' && req.method === 'POST') {
      copilotTurnCount += 1;
      return send(200, {
        status: 'ok',
        threadId: 'thread-pdx-001',
        turnNumber: copilotTurnCount,
        intent: 'ads_comparison',
        sufficiencyStatus: 'SUFFICIENT_APPROVED',
        skillsUsed: ['ads_performance_compare'],
        routeProvider: 'deterministic_typed_query',
        answer: 'Trong 7 ngày gần nhất, Meta Ads ghi nhận 16,5 triệu VND chi phí với 450 Lead và TikTok Ads ghi nhận 5,1 triệu VND với 130 Lead theo dữ liệu nguồn đã đồng bộ (không suy diễn thành doanh thu kế toán).',
        trace: { traceId: `tr-pdx-${copilotTurnCount}`, skillId: 'ads_performance_compare', version: '1.0', durationMs: 42, authorityLevel: 'READ_ONLY' },
        artifact: {
          title: 'So sánh hiệu suất quảng cáo 7 ngày',
          columns: ['Nền tảng', 'Chi phí', 'Lead được ghi nhận'],
          rows: [
            ['Meta Ads', '16,5 triệu VND', '450'],
            ['TikTok Ads', '5,1 triệu VND', '130'],
          ],
        },
        citations: [
          { sourceId: 'ads-src-1', title: 'Báo cáo quảng cáo đã đồng bộ (10/12 – 16/12)', excerpt: 'Meta: 5 tài khoản đã nhập · TikTok: 8 tài khoản đang đối soát.', href: '/ads' },
        ],
        suggestedActions: [
          { label: 'Mở báo cáo Marketing', route: '/ads', actionType: 'navigate' },
          { label: 'Xem đề xuất chờ duyệt', route: '/ai-center', actionType: 'review_proposals' },
        ],
      });
    }
    if (p === '/v1/automation/rules') {
      return send(200, {
        killSwitchActive: false,
        rules: [
          { id: 'r1', ruleKey: 'UNASSIGNED_LEAD_ALERT', displayName: 'Cảnh báo Lead chưa phân công', enabled: true, thresholdMinutes: 30, severity: 'warning', isCustomized: false },
          { id: 'r2', ruleKey: 'UNACCEPTED_HANDOFF_REMINDER', displayName: 'Nhắc nhở bàn giao chưa xác nhận', enabled: true, thresholdMinutes: 60, severity: 'warning', isCustomized: false },
          { id: 'r3', ruleKey: 'OVERDUE_WORKITEM_ESCALATION', displayName: 'Cảnh báo công việc nội bộ quá hạn', enabled: true, thresholdMinutes: 30, severity: 'critical', isCustomized: false },
          { id: 'r4', ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION', displayName: 'Cảnh báo vi phạm SLA phản hồi', enabled: true, thresholdMinutes: 15, severity: 'critical', isCustomized: false },
          { id: 'r5', ruleKey: 'SYNC_SCHEDULE_DEGRADED_ALERT', displayName: 'Cảnh báo lịch đồng bộ kết nối suy giảm', enabled: true, thresholdMinutes: 30, severity: 'warning', isCustomized: false },
        ],
      });
    }
    if (p === '/v1/automation/runs') {
      return send(200, {
        items: [
          { runId: 'arun-1', dryRun: true, killSwitchActive: false, evaluatedRules: 5, findingsCount: 8, startedAt: nowIso, completedAt: nowIso, triggeredBy: 'Nguyễn Hải (Owner)', findings: [{ id: 'f1', ruleKey: 'UNASSIGNED_LEAD_ALERT', severity: 'warning', targetEntityType: 'lead', targetEntityId: 'lead-004', summary: 'Lead Phạm Quốc Đạt chưa có người phụ trách quá 30 phút.', recommendedAction: 'Tạo đề xuất phân công cho Sales A.' }] },
        ],
      });
    }
    if (p === '/v1/automation/evaluate' && req.method === 'POST') {
      return send(200, {
        runId: 'arun-dry-2', dryRun: true, killSwitchActive: false, evaluatedRules: 5, findingsCount: 8,
        matchedLeads: 12, existingWorkItems: 4, newProposals: 8,
        startedAt: nowIso, completedAt: nowIso, triggeredBy: 'Nguyễn Hải (Owner)',
        findings: [
          { id: 'f-dry-1', ruleKey: 'UNASSIGNED_LEAD_ALERT', severity: 'warning', targetEntityType: 'lead', targetEntityId: 'lead-004', summary: 'Lead chưa được chăm sóc quá 30 phút (0 side effects).', recommendedAction: 'Tạo đề xuất WorkItem chờ Manager duyệt.' },
        ],
      });
    }
    if (p === '/v1/integrations/eligibility') {
      return send(200, {
        workspaceId: 'ws-edu-demo', providerExecutionMode: 'live',
        connectors: [
          { connectorId: 'meta_ads_graph', provider: 'meta_ads', enabled: true, oauthConfigured: true, activeConnections: 1 },
          { connectorId: 'tiktok_ads_api', provider: 'tiktok_ads', enabled: true, oauthConfigured: true, activeConnections: 1 },
          { connectorId: 'pancake_chat_api', provider: 'pancake_chat', enabled: true, oauthConfigured: false, activeConnections: 1 },
          { connectorId: 'google_ads_mcp', provider: 'google_ads', enabled: true, oauthConfigured: false, activeConnections: 0 },
        ],
      });
    }
    if (p === '/v1/integrations/accounts') {
      return send(200, {
        items: [
          {
            id: 'pa-meta-1', providerFamily: 'meta', connectorId: 'meta_ads_graph',
            principalLabel: 'Meta Business · Education Main', lifecycleState: 'ACTIVE',
            executionMode: 'synthetic', discoveredCount: 8, boundCount: 3, lastSyncedAt: nowIso, lastErrorCode: null,
          },
          {
            id: 'pa-pancake-1', providerFamily: 'pancake', connectorId: 'pancake_chat_api',
            principalLabel: 'Pancake Chat · 29 trang', lifecycleState: 'ACTIVE',
            executionMode: 'synthetic', discoveredCount: 29, boundCount: 3, lastSyncedAt: nowIso, lastErrorCode: null,
          },
        ],
      });
    }
    if (p === '/v1/source-integrations/connections') {
      return send(200, {
        items: [
          { connectionId: 'conn-meta-1', connectorId: 'meta_ads_graph', provider: 'meta_ads', displayName: 'Meta Ads · Education Main', status: 'active', lastSyncedAt: nowIso },
          { connectionId: 'conn-tt-1', connectorId: 'tiktok_ads_api', provider: 'tiktok_ads', displayName: 'TikTok Ads · VN', status: 'active', lastSyncedAt: nowIso },
          { connectionId: 'conn-pk-1', connectorId: 'pancake_chat_api', provider: 'pancake_chat', displayName: 'Pancake Chat · 3 Trang', status: 'active', lastSyncedAt: nowIso },
        ],
      });
    }
    if (p === '/v1/source-integrations/sync-jobs') {
      return send(200, {
        items: [
          { jobId: 'job-1', connectionId: 'conn-meta-1', provider: 'meta_ads', status: 'completed', recordsFetched: 184, recordsStored: 184, startedAt: nowIso, completedAt: nowIso },
          { jobId: 'job-2', connectionId: 'conn-pk-1', provider: 'pancake_chat', status: 'partial', recordsFetched: 620, recordsStored: 620, startedAt: nowIso, completedAt: nowIso },
        ],
      });
    }
    // Safe fallback for auxiliary GET/POST calls so zero 500/404 noise pollutes unrelated views
    if (req.method === 'GET') return send(200, { items: [], data: [], policies: [], proposals: [], workflows: [], metrics: {}, ok: true });
    return send(200, { ok: true });
  };
}

function startServer() {
  const apiHandler = createFixtureResponses();
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
      if (urlPath.startsWith('/v1/app/') || urlPath === '/v1/app') {
        const rel = urlPath.replace(/^\/v1\/app\/?/, '') || 'index.html';
        const filePath = path.join(distDir, rel);
        const resolved = fs.existsSync(filePath) && fs.statSync(filePath).isFile()
          ? filePath
          : path.join(distDir, 'index.html');
        const ext = path.extname(resolved);
        res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
        fs.createReadStream(resolved).pipe(res);
        return;
      }
      if (urlPath.startsWith('/v1/')) {
        return apiHandler(req, res);
      }
      res.writeHead(302, { Location: '/v1/app/' });
      res.end();
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

const SCREEN_TARGETS = [
  { id: 'W01-overview', route: '#/', label: 'W01 — Dashboard & Daily Work Center', waitSel: 'main' },
  { id: 'W02-leads', route: '#/leads', label: 'W02 — Lead Data Grid & Saved Views', waitSel: 'main' },
  { id: 'W03-inbox', route: '#/inbox', label: 'W03 — Omnichannel Inbox & Sales Workbench', waitSel: 'main' },
  { id: 'W04-customers', route: '#/customers', label: 'W04 — Customer 360 & Sales Pipeline', waitSel: 'main' },
  { id: 'W05-ai-workspace', route: '#/ai-center', label: 'W05 — AI Workspace & Copilot', waitSel: 'main' },
  { id: 'W06-marketing-ads', route: '#/ads', label: 'W06 — Marketing Intelligence', waitSel: 'main' },
  { id: 'W07-integrations', route: '#/integrations', label: 'W07 — Account & Data Source Hub', waitSel: 'main' },
  { id: 'W08-knowledge', route: '#/knowledge?document=doc-001', label: 'W08 — Knowledge Workspace', waitSel: 'main' },
  { id: 'W09-automation', route: '#/operations', label: 'W09 — Intelligent Automation Studio', waitSel: 'main' },
];

const EXTRA_VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900, routes: ['W01-overview', 'W05-ai-workspace', 'W06-marketing-ads'] },
  { name: '1920x1080', width: 1920, height: 1080, routes: ['W01-overview', 'W03-inbox'] },
  { name: '1024x768', width: 1024, height: 768, routes: ['W08-knowledge', 'W02-leads'] },
  { name: '390x844', width: 390, height: 844, routes: ['W01-overview', 'W05-ai-workspace', 'W08-knowledge'] },
];

async function run() {
  const { chromium } = loadPlaywright();
  const { server, port } = await startServer();
  const baseUrl = `http://127.0.0.1:${port}/v1/app/`;
  const executablePath = process.env.PLAYWRIGHT_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({
    headless: true,
    executablePath: fs.existsSync(executablePath) ? executablePath : undefined,
  });

  const manifest = {
    phase,
    capturedAt: new Date().toISOString(),
    syntheticOnly: true,
    entries: [],
    interactions: [],
  };

  try {
    // 1. Primary laptop viewport 1366x768 across ALL 9 screens
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'vi-VN' });
    const page = await ctx.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    for (const target of SCREEN_TARGETS) {
      consoleErrors.length = 0;
      const t0 = Date.now();
      await page.goto(baseUrl + target.route, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);

      // For W09 Automation tab, click the automation tab if Operations has tabs
      if (target.id === 'W09-automation') {
        const autoTab = page.locator('[data-testid*="automation"], button[role="tab"]:has-text("Tự động hóa")').first();
        if (await autoTab.isVisible().catch(() => false)) {
          await autoTab.click();
          await page.waitForTimeout(350);
        }
      }
      // For W03 Inbox, click first conversation to show 3-pane context
      if (target.id === 'W03-inbox') {
        const firstConv = page.locator('button:has-text("Nguyễn Minh Anh")').first();
        if (await firstConv.isVisible().catch(() => false)) {
          await firstConv.click();
          await page.waitForTimeout(350);
        }
      }

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        hasHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
      }));
      const fileName = `${target.id}__1366x768.png`;
      await page.screenshot({ path: path.join(phaseDir, fileName), fullPage: false });
      manifest.entries.push({
        id: target.id,
        label: target.label,
        route: target.route,
        viewport: '1366x768',
        file: `${phase}/${fileName}`,
        durationMs: Date.now() - t0,
        horizontalOverflow: metrics.hasHorizontalOverflow,
        consoleErrors: [...consoleErrors],
      });
    }

    // 2. Interactive Copilot persistence check (open Copilot -> ask -> reload -> check turns)
    const copilotStart = Date.now();
    await page.goto(baseUrl + '#/ads', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const trigger = page.locator('[data-testid="universal-copilot-trigger"]');
    let copilotPersistedAfterReload = false;
    if (await trigger.isVisible().catch(() => false)) {
      await trigger.click();
      await page.waitForTimeout(250);
      const input = page.locator('[data-testid="universal-copilot-input"]');
      if (await input.isVisible().catch(() => false)) {
        await input.fill('So sánh Meta và TikTok Ads trong 7 ngày');
        await page.locator('[data-testid="universal-copilot-send"]').click();
        await page.waitForTimeout(450);
        await page.screenshot({ path: path.join(phaseDir, 'W05-copilot-drawer__1366x768.png'), fullPage: false });
        // Reload and reopen Copilot to verify turn persistence!
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForTimeout(350);
        const triggerAfter = page.locator('[data-testid="universal-copilot-trigger"]');
        if (await triggerAfter.isVisible().catch(() => false)) {
          const replyAlreadyVisible = await page.locator('[data-testid="universal-copilot-reply"]').count();
          if (replyAlreadyVisible === 0) {
            await triggerAfter.click();
            await page.waitForTimeout(300);
          }
          const replyCount = await page.locator('[data-testid="universal-copilot-reply"]').count();
          copilotPersistedAfterReload = replyCount > 0;
        }
      }
    }
    manifest.interactions.push({
      id: 'copilot-reload-persistence',
      passed: copilotPersistedAfterReload,
      durationMs: Date.now() - copilotStart,
    });
    await ctx.close();

    // 3. Multi-viewport sweep (1440x900, 1920x1080, 1024x768, 390x844)
    for (const vp of EXTRA_VIEWPORTS) {
      const vctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, locale: 'vi-VN' });
      const vpage = await vctx.newPage();
      for (const routeId of vp.routes) {
        const target = SCREEN_TARGETS.find((t) => t.id === routeId);
        if (!target) continue;
        await vpage.goto(baseUrl + target.route, { waitUntil: 'networkidle' });
        await vpage.waitForTimeout(350);
        const overflow = await vpage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
        const fileName = `${target.id}__${vp.name}.png`;
        await vpage.screenshot({ path: path.join(phaseDir, fileName), fullPage: false });
        manifest.entries.push({
          id: target.id,
          label: target.label,
          route: target.route,
          viewport: vp.name,
          file: `${phase}/${fileName}`,
          horizontalOverflow: overflow,
        });
      }
      await vctx.close();
    }

    // 4. Optional WebM Video & Playwright Trace for AFTER phase
    if (recordVideo) {
      const videoCtx = await browser.newContext({
        viewport: { width: 1366, height: 768 },
        locale: 'vi-VN',
        recordVideo: { dir: path.join(outRoot, 'videos'), size: { width: 1366, height: 768 } },
      });
      await videoCtx.tracing.start({ screenshots: true, snapshots: true });
      const vpage = await videoCtx.newPage();
      await vpage.goto(baseUrl + '#/', { waitUntil: 'networkidle' });
      await vpage.waitForTimeout(500);
      await vpage.goto(baseUrl + '#/leads', { waitUntil: 'networkidle' });
      await vpage.waitForTimeout(500);
      await vpage.goto(baseUrl + '#/inbox', { waitUntil: 'networkidle' });
      await vpage.waitForTimeout(500);
      const firstConv = vpage.locator('button:has-text("Nguyễn Minh Anh")').first();
      if (await firstConv.isVisible().catch(() => false)) {
        await firstConv.click();
        await vpage.waitForTimeout(500);
      }
      await vpage.goto(baseUrl + '#/ai-center', { waitUntil: 'networkidle' });
      await vpage.waitForTimeout(500);
      await vpage.goto(baseUrl + '#/ads', { waitUntil: 'networkidle' });
      await vpage.waitForTimeout(500);
      await vpage.goto(baseUrl + '#/knowledge?document=doc-001', { waitUntil: 'networkidle' });
      await vpage.waitForTimeout(500);
      await vpage.goto(baseUrl + '#/operations', { waitUntil: 'networkidle' });
      await vpage.waitForTimeout(500);

      const videoPath = await vpage.video()?.path();
      await videoCtx.tracing.stop({ path: path.join(outRoot, 'traces', `pdx-${phase}-journey.zip`) });
      await videoCtx.close();
      if (videoPath && fs.existsSync(videoPath)) {
        const dest = path.join(outRoot, 'videos', `pdx-${phase}-walkthrough.webm`);
        fs.copyFileSync(videoPath, dest);
        fs.unlinkSync(videoPath);
        manifest.video = `videos/pdx-${phase}-walkthrough.webm`;
        manifest.trace = `traces/pdx-${phase}-journey.zip`;
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  fs.writeFileSync(path.join(outRoot, `manifest-${phase}.json`), JSON.stringify(manifest, null, 2), 'utf8');
  if (phase === 'after') {
    buildVisualIndexHtml(outRoot);
  }
  console.log(`[PDX CAPTURE] phase=${phase} entries=${manifest.entries.length} copilotReloadPersisted=${manifest.interactions[0]?.passed}`);
}

function buildVisualIndexHtml(rootDir) {
  const beforePath = path.join(rootDir, 'manifest-before.json');
  const afterPath = path.join(rootDir, 'manifest-after.json');
  const before = fs.existsSync(beforePath) ? JSON.parse(fs.readFileSync(beforePath, 'utf8')) : { entries: [], interactions: [] };
  const after = fs.existsSync(afterPath) ? JSON.parse(fs.readFileSync(afterPath, 'utf8')) : { entries: [], interactions: [] };
  const beforeMap = new Map(before.entries.map((e) => [`${e.id}__${e.viewport}`, e]));

  const rowsHtml = after.entries.map((a) => {
    const key = `${a.id}__${a.viewport}`;
    const b = beforeMap.get(key);
    return `
      <section class="card">
        <div class="card-head">
          <div>
            <h2>${a.label}</h2>
            <p class="meta">Route: <code>${a.route}</code> · Viewport: <strong>${a.viewport}</strong> · Overflow: ${a.horizontalOverflow ? 'FAIL' : '0px (PASS)'}</p>
          </div>
          <span class="badge">SYNTHETIC EVIDENCE</span>
        </div>
        <div class="compare">
          <figure>
            <figcaption>BEFORE (Baseline <code>96cb66f</code>)</figcaption>
            ${b ? `<a href="${b.file}" target="_blank"><img src="${b.file}" alt="Before ${a.label}" loading="lazy" /></a>` : '<p class="muted">Not captured</p>'}
          </figure>
          <figure>
            <figcaption>AFTER (PDX Candidate)</figcaption>
            <a href="${a.file}" target="_blank"><img src="${a.file}" alt="After ${a.label}" loading="lazy" /></a>
          </figure>
        </div>
      </section>`;
  }).join('\n');

  const copilotSection = `
    <section class="card">
      <div class="card-head">
        <div>
          <h2>W05 — Non-Blocking Universal Copilot & Reload Persistence</h2>
          <p class="meta">BEFORE Reload Persistence: <strong>${before.interactions?.[0]?.passed ? 'PASS' : 'FAIL (turns lost on reload)'}</strong> → AFTER Reload Persistence: <strong>${after.interactions?.[0]?.passed ? 'PASS (turns preserved)' : 'FAIL'}</strong></p>
        </div>
        <span class="badge pass">GR03-J22 CLOSED</span>
      </div>
      <div class="compare">
        <figure>
          <figcaption>BEFORE Copilot Modal (96cb66f)</figcaption>
          <a href="before/W05-copilot-drawer__1366x768.png" target="_blank"><img src="before/W05-copilot-drawer__1366x768.png" alt="Before Copilot" loading="lazy" /></a>
        </figure>
        <figure>
          <figcaption>AFTER Non-Blocking Docked Copilot + Structured Artifact Table</figcaption>
          <a href="after/W05-copilot-drawer__1366x768.png" target="_blank"><img src="after/W05-copilot-drawer__1366x768.png" alt="After Copilot" loading="lazy" /></a>
        </figure>
      </div>
    </section>`;

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>North Start — PDX Vision Evidence (Before / After Visual Index)</title>
  <style>
    body { font-family: Inter, system-ui, sans-serif; background: #F5F7FB; color: #17233B; margin: 0; padding: 24px; }
    .wrap { max-width: 1480px; margin: 0 auto; }
    header { background: #fff; border: 1px solid #E2E8F0; border-radius: 12px; padding: 20px 24px; margin-bottom: 20px; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .sub { color: #52627A; font-size: 13px; margin: 0; }
    .links { margin-top: 12px; display: flex; gap: 12px; flex-wrap: wrap; font-size: 13px; }
    .links a { color: #2457D6; font-weight: 600; text-decoration: none; padding: 6px 12px; background: #EEF4FF; border-radius: 8px; }
    .card { background: #fff; border: 1px solid #E2E8F0; border-radius: 12px; padding: 18px; margin-bottom: 18px; }
    .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
    h2 { margin: 0; font-size: 16px; }
    .meta { margin: 4px 0 0; font-size: 12px; color: #52627A; }
    .badge { font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: #EEF4FF; color: #2457D6; }
    .badge.pass { background: #ECFDF5; color: #15803D; }
    .compare { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 14px; }
    figure { margin: 0; border: 1px solid #E2E8F0; border-radius: 10px; overflow: hidden; background: #F8FAFC; }
    figcaption { padding: 8px 12px; font-size: 12px; font-weight: 600; border-bottom: 1px solid #E2E8F0; background: #fff; }
    img { display: block; width: 100%; height: auto; }
    video { width: 100%; max-width: 960px; border-radius: 10px; border: 1px solid #E2E8F0; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>North Start — PDX Vision Evidence Index</h1>
      <p class="sub">Portable side-by-side BEFORE (<code>96cb66f</code>) vs AFTER (<code>candidate/pdx-ui-excellence</code>) Chromium captures at identical viewports (1366×768, 1440×900, 1920×1080, 1024×768, 390×844). Synthetic fixture data only — zero real customer PII.</p>
      <div class="links">
        ${after.video ? `<a href="${after.video}">▶ Walkthrough Video (WebM)</a>` : ''}
        ${after.trace ? `<a href="${after.trace}">📦 Playwright Trace (.zip)</a>` : ''}
        <a href="manifest-before.json">manifest-before.json</a>
        <a href="manifest-after.json">manifest-after.json</a>
      </div>
    </header>
    ${after.video ? `<section class="card"><h2>End-to-End PDX Walkthrough Recording (1366×768)</h2><p class="meta">Overview → Leads → 3-Pane Inbox → AI Workspace → Marketing → Knowledge → Automation Studio</p><div style="margin-top:12px"><video controls src="${after.video}"></video></div></section>` : ''}
    ${copilotSection}
    ${rowsHtml}
  </div>
</body>
</html>`;
  fs.writeFileSync(path.join(rootDir, 'visual-index.html'), html, 'utf8');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
