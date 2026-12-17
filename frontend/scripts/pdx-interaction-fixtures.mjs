/**
 * Interactive synthetic loopback fixture server for PDX Vision Acceptance.
 * Supports stateful in-memory persistence for W1 Quotes/Orders (HTTP 201 + canonical readback),
 * Copilot 503->Retry recovery, and Inbox 403 fail-closed testing.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
};

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

export function createInteractiveFixtureServer({ distDir, buildSha }) {
  const nowIso = '2026-12-16T10:15:00.000Z';
  let copilotCalls = 0;
  const fixtureThread = {
    threadId: '00000000-0000-4000-8000-000000000504', title: 'Đối chiếu quảng cáo',
    route: '/ads', updatedAt: nowIso, turnCount: 0, archived: false, turns: [],
  };

  const leads = [
    { id: 'lead-001', leadId: 'lead-001', displayName: 'Nguyễn Minh Anh', status: 'new', ownerUserId: 'user-sales-a', version: 2, isSynthetic: true, currentContext: 'Quan tâm khóa Kaiwa giao tiếp đi làm (N4)', sourceChannel: 'meta_ads', nextActionAt: '2026-12-16T14:00:00.000Z' },
    { id: 'lead-002', leadId: 'lead-002', displayName: 'Trần Hoàng Bảo', status: 'contacting', ownerUserId: 'user-sales-a', version: 3, isSynthetic: true, currentContext: 'Cần lộ trình luyện thi JLPT N3 trong 6 tháng', sourceChannel: 'pancake_chat', nextActionAt: '2026-12-16T16:30:00.000Z' },
    { id: 'lead-003', leadId: 'lead-003', displayName: 'Lê Thu Hà', status: 'followup', ownerUserId: 'user-sales-b', version: 4, isSynthetic: true, currentContext: 'Hỏi học phí gói Kaiwa 1:1 buổi tối', sourceChannel: 'tiktok_ads', nextActionAt: '2026-12-17T09:00:00.000Z' },
  ];

  const deals = [
    {
      id: 'deal-1', dealId: 'deal-1', title: 'Khóa Kaiwa Giao Tiếp N4', customerId: 'cust-001', leadId: 'lead-001',
      leadDisplayName: 'Nguyễn Minh Anh', stageKey: 'qualified', stageLabel: 'Đang tư vấn',
      expectedValueMinor: 4800000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-a',
      canonicalLeadStatus: 'contacting', rotting: { daysInStage: 2, isWarning: false, isRotting: false },
    },
    {
      id: 'deal-rotting-1', dealId: 'deal-rotting-1', title: 'Gói JLPT N3 Doanh nghiệp (8 HV)', customerId: 'cust-002', leadId: 'lead-002',
      leadDisplayName: 'Trần Hoàng Bảo', stageKey: 'proposal_sent', stageLabel: 'Báo giá',
      expectedValueMinor: 38400000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-a',
      canonicalLeadStatus: 'followup', rotting: { daysInStage: 8, isWarning: true, isRotting: true },
    },
    {
      id: 'deal-3', dealId: 'deal-3', title: 'Kaiwa 1:1 Lộ trình 3 tháng', customerId: 'cust-001', leadId: 'lead-003',
      leadDisplayName: 'Lê Thu Hà', stageKey: 'new_inquiry', stageLabel: 'Tiếp nhận mới',
      expectedValueMinor: 8900000, currency: 'VND', status: 'open', ownerUserId: 'user-sales-b',
      canonicalLeadStatus: 'new', rotting: { daysInStage: 4, isWarning: true, isRotting: false },
    },
  ];

  const customers = [
    {
      id: 'cust-001', customerId: 'cust-001', displayName: 'Nguyễn Minh Anh',
      contactPoints: [{ kind: 'SĐT', value: '0901-234-567' }, { kind: 'Facebook', value: 'fb.minhanh.demo' }],
      linkedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh', status: 'contacting', linkedAt: nowIso }],
      createdAt: '2026-12-10T09:00:00.000Z',
    },
    {
      id: 'cust-002', customerId: 'cust-002', displayName: 'Trần Hoàng Bảo',
      contactPoints: [{ kind: 'SĐT', value: '0912-888-222' }, { kind: 'Zalo', value: 'zalo.hoangbao' }],
      linkedLeads: [{ leadId: 'lead-002', displayName: 'Trần Hoàng Bảo', status: 'qualified', linkedAt: nowIso }],
      createdAt: '2026-12-08T11:30:00.000Z',
    },
  ];

  const catalogProducts = [
    { id: 'prod-1', code: 'KAIWA-24', name: 'Khóa Kaiwa giao tiếp 24 buổi', priceMinor: 4800000, currency: 'VND', active: true },
    { id: 'prod-2', code: 'JLPT-N3', name: 'Lộ trình luyện thi JLPT N3 (6 tháng)', priceMinor: 8900000, currency: 'VND', active: true },
  ];
  const orders = [
    { id: 'ord-1', customerId: 'cust-001', orderModel: 'itemized_w1', orderStatus: 'confirmed', grossAmountMinor: 4800000, currency: 'VND', verifiedRevenueStatus: 'UNKNOWN', lineItems: [] },
  ];
  const quotes = [
    { id: 'q-1', customerId: 'cust-001', quoteNumber: 'BG-2026-014', versionNo: 1, status: 'accepted', totalMinor: 8900000, currency: 'VND', validUntil: '2026-12-30T23:59:59.000Z' },
  ];

  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const p = url.pathname;
      const send = (code, data) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
      };

      if (p.startsWith('/v1/app/') || p === '/v1/app') {
        const rel = p.replace(/^\/v1\/app\/?/, '') || 'index.html';
        const fp = path.join(distDir, rel);
        const resolved = fs.existsSync(fp) && fs.statSync(fp).isFile() ? fp : path.join(distDir, 'index.html');
        res.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] ?? 'application/octet-stream' });
        fs.createReadStream(resolved).pipe(res);
        return;
      }

      if (p === '/v1/auth/session') {
        return send(200, {
          authenticated: true, hasMembership: true, csrfToken: 'pdx-csrf',
          loginAvailable: true, syntheticOnly: false, sourceIntegration: true, scopedPancakeInbox: true, distributionEnabled: true,
          runtime: { version: '0.1.0', deploymentMode: 'controlled_pilot', authMode: 'oidc', providerExecutionMode: 'synthetic', dataClassification: 'synthetic', buildSha },
          context: { workspaceId: 'ws-edu-demo', workspaceName: 'Education & Telesales · Minh họa', userId: 'user-owner', role: 'admin', displayName: 'Nguyễn Hải (Owner)' },
        });
      }
      if (p === '/v1/dashboard/summary') {
        return send(200, {
          window: '30d', leads: { total: 1284, unassigned: 18 }, workItems: { open: 28, dueToday: 9, overdue: 7, pendingAcceptance: 3 },
          attentionAvailable: true, attention: { openObligations: 14, overdueObligations: 4 },
          integrations: { activeConnections: 3, syncHealthStatus: 'healthy' }, recentLeads: leads,
          leadTrend: [{ date: '2026-12-10', count: 75 }, { date: '2026-12-13', count: 111 }, { date: '2026-12-16', count: 140 }],
        });
      }
      if (p === '/v1/pilot/leads') return send(200, { items: leads, total: leads.length, nextCursor: null });
      if (p === '/v1/pilot/queue') {
        return send(200, {
          items: [
            { id: 'wi-1', leadId: 'lead-001', action: 'Gọi xác nhận lịch học Kaiwa tối 2-4-6', status: 'open', actorDisplayName: 'Minh Thư (Sales)', dueAt: '2026-12-16T14:00:00.000Z' },
          ],
        });
      }
      if (p === '/v1/crm/customers') return send(200, { items: customers });
      if (p === '/v1/crm/deals') return send(200, { items: deals });
      if (p === '/v1/crm/profile') {
        return send(200, {
          templateKey: 'education_telesales', templateName: 'Education & Telesales',
          pipelines: [{
            id: 'pipe-edu', name: 'Quy trình Tư vấn Khóa học', isDefault: true,
            stages: [
              { key: 'new_inquiry', stageKey: 'new_inquiry', label: 'Tiếp nhận mới', levelCode: 'L1', probabilityPct: 15, rottingAfterDays: 3 },
              { key: 'qualified', stageKey: 'qualified', label: 'Đang tư vấn', levelCode: 'L2', probabilityPct: 45, rottingAfterDays: 5 },
              { key: 'proposal_sent', stageKey: 'proposal_sent', label: 'Báo giá', levelCode: 'L3', probabilityPct: 75, rottingAfterDays: 5 },
              { key: 'won', stageKey: 'won', label: 'Chốt đơn', levelCode: 'L4', probabilityPct: 100 },
            ],
          }],
        });
      }
      if (p === '/v1/crm/catalog') return send(200, { items: catalogProducts });
      if ((p === '/v1/revenue/orders' || p === '/v1/commerce/orders') && req.method === 'POST') {
        const body = await readJsonBody(req);
        const rawLines = Array.isArray(body.lines) ? body.lines : [];
        const lineItems = rawLines.map((l, idx) => {
          const prod = catalogProducts.find((c) => c.id === l.productId) ?? catalogProducts[0];
          const qty = Math.max(1, Number(l.quantity) || 1);
          const lineTotalMinor = Math.max(0, prod.priceMinor * qty - (Number(l.discountMinor) || 0));
          return {
            id: `li-${orders.length + 1}-${idx + 1}`, productId: prod.id,
            productCodeSnapshot: prod.code, productNameSnapshot: prod.name,
            quantity: qty, unitPriceMinor: prod.priceMinor, lineTotalMinor, currency: 'VND',
          };
        });
        const grossAmountMinor = Math.max(0, lineItems.reduce((s, li) => s + li.lineTotalMinor, 0) - (Number(body.orderDiscountMinor) || 0));
        const created = {
          id: `ord-${orders.length + 1}`, customerId: body.customerId || 'cust-001',
          orderModel: 'itemized_w1', orderStatus: 'confirmed', grossAmountMinor,
          currency: 'VND', verifiedRevenueStatus: 'UNKNOWN', lineItems,
        };
        orders.unshift(created);
        return send(201, { item: created, ...created });
      }
      if (p === '/v1/revenue/orders' || p === '/v1/commerce/orders') {
        const cid = url.searchParams.get('customerId');
        return send(200, { items: cid ? orders.filter((o) => o.customerId === cid) : orders });
      }
      if ((p === '/v1/revenue/quotes' || p === '/v1/commerce/quotes') && req.method === 'POST') {
        const body = await readJsonBody(req);
        const rawLines = Array.isArray(body.lines) ? body.lines : [];
        const subtotal = rawLines.reduce((sum, l) => {
          const prod = catalogProducts.find((c) => c.id === l.productId) ?? catalogProducts[0];
          return sum + Math.max(0, prod.priceMinor * (Math.max(1, Number(l.quantity) || 1)) - (Number(l.discountMinor) || 0));
        }, 0);
        const totalMinor = Math.max(0, subtotal - (Number(body.orderDiscountMinor) || 0));
        const nextNum = 14 + quotes.length;
        const created = {
          id: `q-${quotes.length + 1}`, customerId: body.customerId || 'cust-001',
          quoteNumber: `BG-2026-0${nextNum}`, versionNo: 1, status: 'draft',
          totalMinor, currency: 'VND', validUntil: '2026-12-31T23:59:59.000Z',
        };
        quotes.unshift(created);
        return send(201, { item: created, ...created });
      }
      if (p === '/v1/revenue/quotes' || p === '/v1/commerce/quotes') {
        const cid = url.searchParams.get('customerId');
        return send(200, { items: cid ? quotes.filter((q) => q.customerId === cid) : quotes });
      }
      if (p === '/v1/ai-center/copilot/threads') {
        const { turns, ...summary } = fixtureThread;
        return send(200, { items: turns.length ? [summary] : [] });
      }
      if (p === `/v1/ai-center/copilot/threads/${fixtureThread.threadId}`) {
        return fixtureThread.turns.length ? send(200, fixtureThread) : send(404, { code: 'NOT_FOUND' });
      }
      if (p === '/v1/ai-center/copilot/ask' && req.method === 'POST') {
        copilotCalls += 1;
        if (copilotCalls === 1) {
          return send(503, { code: 'COPILOT_TEMP_UNAVAILABLE', message: 'Dịch vụ Trợ lý AI tạm bận (503). Vui lòng thử lại.' });
        }
        const reply = {
          status: 'OK', threadId: fixtureThread.threadId, turnNumber: copilotCalls - 1,
          intent: 'ads_marketing_summary', sufficiencyStatus: 'INSUFFICIENT_EVIDENCE',
          skillsUsed: ['report_explain'], routeProvider: 'deterministic_typed_query',
          answer: 'Chưa có dữ liệu quảng cáo trong kỳ đã chọn.',
          trace: { traceId: `tr-int-${copilotCalls}`, skillId: 'report_explain', version: '1.0', durationMs: 38, authorityLevel: 'READ_ONLY' },
          citations: [],
          suggestedActions: [{ label: 'Mở báo cáo Marketing', route: '/ads', actionType: 'navigate' }],
        };
        fixtureThread.turns.push({ ...reply, question: 'So sánh Meta và TikTok Ads', createdAt: nowIso });
        fixtureThread.turnCount = fixtureThread.turns.length;
        return send(200, reply);
      }
      if (p === '/v1/source-integrations/conversations') {
        return send(200, {
          items: [
            {
              canonicalId: 'conv-1', conversationId: 'pk-conv-101', connectionId: '00000000-0000-4000-8000-000000000001',
              pageId: 'page-edu-1', provider: 'pancake', verification: 'UNVERIFIED', completeness: 'UNKNOWN', associationState: 'known',
              associatedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh' }],
              messages: [{ receiptId: 'r1', messageId: 'm1', speaker: 'customer', utterance: 'Em muốn học Kaiwa đi làm buổi tối ạ.', observedAt: nowIso, completeness: 'UNKNOWN', verification: 'UNVERIFIED' }],
            },
            {
              canonicalId: 'conv-denied', conversationId: 'pk-conv-denied', connectionId: '00000000-0000-4000-8000-000000000002',
              pageId: 'page-restricted', provider: 'pancake', verification: 'UNVERIFIED', completeness: 'UNKNOWN', associationState: 'none',
              associatedLeads: [], messages: [],
            },
          ],
          nextCursor: null,
        });
      }
      if (p.includes('/pk-conv-denied/context')) {
        return send(403, { code: 'FORBIDDEN', message: 'Không có quyền đọc hội thoại ngoài phạm vi.' });
      }
      if (p.includes('/pk-conv-101/context')) {
        return send(200, {
          verification: 'UNVERIFIED', completeness: 'UNKNOWN',
          item: {
            canonicalId: 'conv-1', conversationId: 'pk-conv-101', connectionId: '00000000-0000-4000-8000-000000000001',
            pageId: 'page-edu-1', provider: 'pancake', verification: 'UNVERIFIED', completeness: 'UNKNOWN', associationState: 'known',
            associatedLeads: [{ leadId: 'lead-001', displayName: 'Nguyễn Minh Anh' }],
            messages: [{ receiptId: 'r1', messageId: 'm1', speaker: 'customer', utterance: 'Em muốn học Kaiwa đi làm buổi tối ạ.', observedAt: nowIso, completeness: 'UNKNOWN', verification: 'UNVERIFIED' }],
          },
        });
      }
      if (p === '/v1/ads/reporting') return send(200, { items: [], nextCursor: null });
      if (p === '/v1/ai-center/agents') return send(200, { items: [] });
      if (p === '/v1/ai-center/runs') return send(200, { items: [] });
      if (p === '/v1/ai-center/proposals') return send(200, { items: [] });
      return send(200, { items: [], ok: true });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}
