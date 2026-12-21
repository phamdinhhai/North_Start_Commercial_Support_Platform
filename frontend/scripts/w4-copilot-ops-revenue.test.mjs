import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

test('AI Sales Copilot panel enforces I-03 draft-only, 3-tier display, KB citations, and wires into Inbox and LeadDetail cleanly', () => {
  const copilot = readFileSync(resolve(root, 'src/modules/assist/AiCopilotPanel.tsx'), 'utf8');
  const nativePanel = readFileSync(resolve(root, 'src/modules/inbox/NativeConversationPanel.tsx'), 'utf8');
  const leadDetail = readFileSync(resolve(root, 'src/modules/crm/LeadDetail.tsx'), 'utf8');

  assert.match(copilot, /NorthStartPermissionProvider\.canIntake\(session\)/);
  assert.match(copilot, /\/v1\/copilot\/analyze-conversation/);
  assert.match(copilot, /\/v1\/copilot\/analyze-lead/);
  assert.match(copilot, /Phân tích & Gợi ý trả lời \(AI Copilot\)/);
  assert.match(copilot, /Confirmed/);
  assert.match(copilot, /Inferred/);
  assert.match(copilot, /Unknown/);
  assert.match(copilot, /Next Best Action/);
  assert.match(copilot, /Sao chép nháp/);
  assert.match(copilot, /Chỉ tạo nháp — cần nhân sự xem xét, không tự gửi/);
  assert.match(copilot, /to="\/knowledge"/);
  assert.match(copilot, /useEffect\([\s\S]*?\[scopeKey, generation\]/);

  // GR06-F01: AiCopilotPanel and w4-types align strictly with backend CopilotAnalysisResult schema
  const w4Types = readFileSync(resolve(root, 'src/api/w4-types.ts'), 'utf8');
  assert.match(w4Types, /readonly extractedNeeds:\s*readonly CopilotExtractedNeed\[\]/);
  assert.match(w4Types, /readonly suggestedQualification:\s*CopilotSuggestedQualification/);
  assert.match(w4Types, /readonly actionCode:\s*CopilotNextBestActionCode/);
  assert.match(w4Types, /readonly draftStatus:\s*CopilotDraftStatus/);
  assert.match(w4Types, /readonly review:\s*'REQUIRES_HUMAN_REVIEW'/);
  assert.match(w4Types, /readonly autoSendForbidden:\s*true/);
  assert.match(copilot, /analysis\?\.extractedNeeds/);
  assert.match(copilot, /need\.evidenceTier/);
  assert.match(copilot, /analysis\?\.suggestedQualification\?\.fields/);
  assert.match(copilot, /analysis\.nextBestAction\.actionCode/);
  assert.match(copilot, /analysis\.nextBestAction\.label/);
  assert.match(copilot, /analysis\.draftStatus/);
  assert.match(copilot, /src\.revisionNumber/);
  assert.doesNotMatch(copilot, /data\.extractedFacts|analysis\.qualification\b/);

  assert.match(nativePanel, /import \{ AiCopilotPanel \} from '@\/modules\/assist\/AiCopilotPanel'/);
  assert.match(nativePanel, /<AiCopilotPanel[\s\S]*?mode="conversation"/);
  assert.doesNotMatch(nativePanel, /method:\s*['"]POST['"]|\/send\b|\/messages\b/i);

  assert.match(leadDetail, /import \{AiCopilotPanel\} from '@\/modules\/assist\/AiCopilotPanel'/);
  assert.match(leadDetail, /<AiCopilotPanel mode="lead" leadId=\{id\}\/>/);
});

test('Operations Center routes, sidebar RBAC, and Distribution/Attention/Automation tabs match Wave 4 contracts', () => {
  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const layout = readFileSync(resolve(root, 'src/app/Layout.tsx'), 'utf8');
  const opsPage = readFileSync(resolve(root, 'src/modules/operations/OperationsCenterPage.tsx'), 'utf8');
  const distTab = readFileSync(resolve(root, 'src/modules/operations/DistributionCenterTab.tsx'), 'utf8');
  const slaTab = readFileSync(resolve(root, 'src/modules/operations/AttentionSlaTab.tsx'), 'utf8');
  const autoTab = readFileSync(resolve(root, 'src/modules/operations/WorkflowAutomationTab.tsx'), 'utf8');

  const nav = readFileSync(resolve(root, 'src/design-system/navigation.ts'), 'utf8');
  assert.match(app, /<Route path="\/operations" element=\{<OperationsCenterPage \/>\} \/>/);
  assert.match(layout, /getVisibleNavGroups\(resolveNavCapabilities/);
  assert.match(nav, /to:\s*'\/operations'[\s\S]*label:\s*'Điều hành & SLA'[\s\S]*isVisible:\s*isManagerOrAdmin/);

  assert.match(opsPage, /NorthStartPermissionProvider\.canManage\(session\)/);
  assert.match(opsPage, /DistributionCenterTab/);
  assert.match(opsPage, /AttentionSlaTab/);
  assert.match(opsPage, /WorkflowAutomationTab/);

  assert.match(distTab, /\/v1\/distribution\/proposals/);
  assert.match(distTab, /Đề xuất đang chờ/);
  assert.match(distTab, /Đã hết hạn/);
  assert.match(distTab, /Cần rà soát/);
  assert.match(distTab, /I-03 \/ DIST-POL-04/);
  assert.match(distTab, /Đề xuất phân bổ không tự đổi người chịu trách nhiệm cho tới khi Sales xác nhận/);

  assert.match(slaTab, /\/v1\/attention\/policy/);
  assert.match(slaTab, /\/v1\/attention\/obligations/);
  assert.match(slaTab, /Asia\/Ho_Chi_Minh/);
  assert.match(slaTab, /archivePolicy:\s*'lifecycle_only'/);
  assert.match(slaTab, /weeklySchedule/);
  assert.match(slaTab, /expectedRevision/);

  assert.match(autoTab, /\/v1\/automation\/rules/);
  assert.match(autoTab, /\/v1\/automation\/runs/);
  assert.match(autoTab, /\/v1\/automation\/evaluate/);
  assert.match(autoTab, /Công tắc dừng khẩn cấp|Kill-Switch/);
  assert.match(autoTab, /Chạy thử/);
  assert.match(autoTab, /Đánh giá ngay/);
  for (const ruleCode of [
    'UNASSIGNED_LEAD_ALERT',
    'UNACCEPTED_HANDOFF_REMINDER',
    'OVERDUE_WORKITEM_ESCALATION',
    'ATTENTION_SLA_BREACH_ESCALATION',
    'SYNC_SCHEDULE_DEGRADED_ALERT',
  ]) {
    assert.ok(autoTab.includes(ruleCode), `WorkflowAutomationTab must include bounded rule ${ruleCode}`);
  }

  // GR06-F02: WorkflowAutomationTab payload & response schemas match backend WorkflowAutomationService
  assert.match(autoTab, /killSwitchActive:\s*nextKillSwitch/);
  assert.match(autoTab, /ruleKey:\s*r\.ruleKey/);
  assert.match(autoTab, /thresholdMinutes:/);
  assert.match(autoTab, /severity:\s*r\.severity/);
  assert.match(autoTab, /run\.completedAt/);
  assert.match(autoTab, /run\.evaluatedRules/);
  assert.match(autoTab, /f\.recommendedAction/);
  assert.doesNotMatch(autoTab, /\bkillSwitchEnabled\b|\bglobalKillSwitch\b|\bruleCode\b|\bcooldownMinutes\b|\bkillSwitchBlocked\b/);
});

test('Revenue Intelligence page replaces /intelligence route cleanly with currency-safe cards, ADR-008 table, and NCB-SASHI-03 cohort', () => {
  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const revPage = readFileSync(resolve(root, 'src/modules/revenue/RevenueIntelligencePage.tsx'), 'utf8');
  const w4Types = readFileSync(resolve(root, 'src/api/w4-types.ts'), 'utf8');

  assert.match(app, /<Route path="\/intelligence" element=\{<RevenueIntelligencePage \/>\} \/>/);
  assert.match(app, /<Route path="\/reports" element=\{<ReportsPage \/>\} \/>/);

  assert.match(revPage, /\/v1\/revenue\/intelligence\?window=/);
  assert.match(revPage, /'7d'/);
  assert.match(revPage, /'30d'/);
  assert.match(revPage, /'all'/);
  assert.match(revPage, /Không cộng gộp đa tiền tệ/);
  assert.match(revPage, /Doanh thu đã xác minh/);
  assert.match(revPage, /ADR-008/);
  assert.match(revPage, /Last-Touch/);
  assert.match(revPage, /First-Touch/);
  assert.match(revPage, /ROAS/);
  assert.match(revPage, /NCB-SASHI-03/);
  assert.match(revPage, /ONLY_CORROBORATED_PAYMENTS_MINUS_REFUNDS/);
  assert.match(revPage, /UNKNOWN/);

  // Backend RevenueIntelligenceReport contract alignment (GRAND-REVIEW P0-1)
  assert.match(revPage, /data\?\.currencyTotals/);
  assert.match(revPage, /data\?\.statusOccurrence/);
  assert.match(revPage, /data\?\.disclosures\?\.completeness/);
  assert.match(revPage, /data\?\.disclosures\?\.revenueRule/);
  assert.match(revPage, /row\.grossOrdersMinor/);
  assert.match(revPage, /row\.claimedPaymentsMinor/);
  assert.match(revPage, /row\.refundedMinor/);
  assert.match(revPage, /row\.corroboratedOrdersCount/);
  assert.match(revPage, /row\.wonDeals/);
  assert.match(revPage, /row\.corroboratedOrders/);
  assert.match(revPage, /row\.lastTouchVerifiedByCurrency/);
  assert.match(revPage, /row\.firstTouchVerifiedByCurrency/);
  assert.match(revPage, /formatChannelRoas\(row\)/);
  assert.match(revPage, /row\.stageKey/);
  assert.match(revPage, /row\.distinctLeads/);
  assert.match(revPage, /row\.totalTransitions/);
  assert.match(revPage, /row\.currentlyInStage/);
  assert.doesNotMatch(revPage, /data\?\.currencies|data\?\.byCurrency|data\?\.channels|data\?\.statusOccurrenceCohort|data\?\.revenueDefinition/);
  assert.doesNotMatch(w4Types, /statusOccurrenceCohort|grossOrderAmountMinor|pendingPaymentsMinor|refundsMinor/);
});

test('LeadOrdersPanel supports order creation, payment/refund append, manager/admin corroboration, and silent 404 in LeadDetail', () => {
  const panel = readFileSync(resolve(root, 'src/modules/revenue/LeadOrdersPanel.tsx'), 'utf8');
  const orderCard = readFileSync(resolve(root, 'src/modules/revenue/LeadOrderCard.tsx'), 'utf8');
  const w4Types = readFileSync(resolve(root, 'src/api/w4-types.ts'), 'utf8');
  const leadDetail = readFileSync(resolve(root, 'src/modules/crm/LeadDetail.tsx'), 'utf8');

  assert.match(leadDetail, /import \{LeadOrdersPanel\} from '@\/modules\/revenue\/LeadOrdersPanel'/);
  assert.match(leadDetail, /<LeadOrdersPanel leadId=\{id\} revision=\{revision\}\/>/);

  assert.match(panel, /\/v1\/revenue\/orders\?leadId=\$\{encodeURIComponent\(leadId\)\}/);
  assert.match(panel, /\/v1\/revenue\/orders',\s*\{[\s\S]*?method:\s*'POST'/);
  assert.match(panel, /\/v1\/revenue\/orders\/\$\{encodeURIComponent\(orderId\)\}\/payments/);
  assert.match(panel, /\/v1\/revenue\/payments\/\$\{encodeURIComponent\(paymentId\)\}\/corroborate/);
  assert.match(panel, /NorthStartPermissionProvider\.canIntake\(session\)/);
  assert.match(panel, /NorthStartPermissionProvider\.canManage\(session\)/);
  assert.match(panel, /native_crm/);
  assert.match(panel, /pancake_pos/);
  assert.match(panel, /external_crm/);
  assert.match(panel, /if \(unavailable \|\| orders === null\) return null;/);

  // Order & payment identifiers match backend CrmOrder.id / CrmPaymentEvidence.id (GRAND-REVIEW P0-1)
  assert.match(panel, /key=\{order\.id\}/);
  assert.match(panel, /const orderId = order\.id;/);
  assert.match(orderCard, /data-testid=\{`order-card-\$\{order\.id\}`\}/);
  assert.match(orderCard, /key=\{payment\.id\}/);
  assert.match(orderCard, /data-testid=\{`corroborate-payment-\$\{payment\.id\}`\}/);
  assert.doesNotMatch(panel, /order\.orderId|payment\.paymentId/);
  assert.doesNotMatch(orderCard, /order\.orderId|payment\.paymentId/);

  // Payment entryKind & paymentMethod strictly match backend validators (no 'deposit' or 'ewallet')
  assert.match(panel, /useState<RevenuePaymentEntryKind>\('payment'\)/);
  assert.doesNotMatch(panel, /'deposit'|'ewallet'/);
  assert.doesNotMatch(orderCard, /value="deposit"|value="ewallet"/);
  assert.doesNotMatch(w4Types, /'deposit'/);
  assert.match(orderCard, /value="payment"/);
  assert.match(orderCard, /value="refund"/);
  assert.match(orderCard, /value="bank_transfer"/);
  assert.match(orderCard, /value="cod"/);
  assert.match(orderCard, /value="other"/);

  // Corroborate sends required evidenceRef (not empty `{}`)
  assert.match(panel, /buildCorroboratePaymentPayload/);
  assert.doesNotMatch(panel, /body:\s*JSON\.stringify\(\{\}\)/);
  assert.match(orderCard, /Xác minh đối soát chứng từ/);
  assert.match(orderCard, /corroborate-payment-form-/);
  assert.match(orderCard, /Claimed \(Chưa xác minh -&gt; Revenue: UNKNOWN\)/);
  assert.match(orderCard, /Corroborated \(Đã xác minh\)/);
});

test('Revenue contract helpers build backend-valid payment/corroborate payloads and format RevenueIntelligenceReport accurately', async () => {
  const contract = await import(new URL('../src/modules/revenue/revenue-contract.ts', import.meta.url));
  const w4 = await import(new URL('../src/api/w4-types.ts', import.meta.url));

  // Payment payload includes currency from order and trims evidenceRef
  const paymentPayload = contract.buildRecordPaymentPayload({
    order: { currency: 'vnd' },
    entryKind: 'payment',
    amountMinor: 3000000.4,
    paymentMethod: 'bank_transfer',
    evidenceRef: '  FT261208-0099  ',
  });
  assert.deepEqual(paymentPayload, {
    entryKind: 'payment',
    amountMinor: 3000000,
    currency: 'VND',
    paymentMethod: 'bank_transfer',
    evidenceRef: 'FT261208-0099',
  });
  assert.deepEqual([...contract.REVENUE_PAYMENT_ENTRY_KINDS], ['payment', 'refund']);
  assert.deepEqual([...contract.REVENUE_PAYMENT_METHODS], ['bank_transfer', 'cash', 'card', 'cod', 'other']);

  // Corroborate payload requires evidenceRef and includes optional note only when non-empty
  assert.deepEqual(
    contract.buildCorroboratePaymentPayload({ evidenceRef: '  BANK-STMT-01  ', note: '   ' }),
    { evidenceRef: 'BANK-STMT-01' },
  );
  assert.deepEqual(
    contract.buildCorroboratePaymentPayload({ evidenceRef: 'BANK-STMT-01', note: '  Matched bank statement  ' }),
    { evidenceRef: 'BANK-STMT-01', note: 'Matched bank statement' },
  );

  // FunnelLeakageReport object maps cleanly to display stages
  assert.deepEqual(contract.buildFunnelStages({
    totalLeads: 0,
    unassignedLeads: 0,
    leadsWithDeal: 0,
    dealsWon: 0,
    ordersCreated: 0,
    ordersCorroborated: 0,
    conversionLeadToOrderPct: null,
    conversionOrderToVerifiedPct: null,
  }), []);

  const stages = contract.buildFunnelStages({
    totalLeads: 10,
    unassignedLeads: 2,
    leadsWithDeal: 6,
    dealsWon: 3,
    ordersCreated: 2,
    ordersCorroborated: 1,
    conversionLeadToOrderPct: 20,
    conversionOrderToVerifiedPct: 50,
  });
  assert.equal(stages.length, 5);
  assert.equal(stages[0].count, 10);
  assert.match(stages[0].note, /2/);
  assert.equal(stages[3].ratePct, 20);
  assert.equal(stages[4].count, 1);
  assert.equal(stages[4].ratePct, 50);

  // Currency-safe channel revenue & honest ROAS formatting
  assert.equal(w4.formatCurrencyRecord({}), 'UNKNOWN');
  const formattedMulti = w4.formatCurrencyRecord({ VND: 5000000, USD: 12000 });
  assert.match(formattedMulti, /·/);
  assert.equal(
    w4.formatChannelRoas({
      roasStatus: 'UNKNOWN',
      lastTouchVerifiedByCurrency: { VND: 5000000 },
      adSpendByCurrency: { VND: 1000000 },
    }),
    'UNKNOWN',
  );
  assert.equal(
    w4.formatChannelRoas({
      roasStatus: 'COMPUTED',
      lastTouchVerifiedByCurrency: { VND: 5000000 },
      adSpendByCurrency: { VND: 1000000 },
    }),
    '5.00x (VND)',
  );
});

test('W8 §9 PosOrdersContextPanel reads /v1/crm/pos-orders with ADR-008 separation, mounts in CRM & Revenue pages, and Ads Workspace displays latestMetrics + revision', () => {
  const posPanel = readFileSync(resolve(root, 'src/modules/crm/PosOrdersContextPanel.tsx'), 'utf8');
  const customerPage = readFileSync(resolve(root, 'src/modules/crm/CustomerDirectoryPage.tsx'), 'utf8');
  const revenuePage = readFileSync(resolve(root, 'src/modules/revenue/RevenueIntelligencePage.tsx'), 'utf8');
  const adsReporting = readFileSync(resolve(root, 'src/modules/ads/DurableAdsReporting.tsx'), 'utf8');

  assert.ok(posPanel.split(/\r?\n/).length < 240, 'PosOrdersContextPanel.tsx must stay strictly < 240 lines');
  assert.ok(customerPage.split(/\r?\n/).length < 500, 'CustomerDirectoryPage.tsx must stay strictly < 500 lines');
  assert.ok(revenuePage.split(/\r?\n/).length < 500, 'RevenueIntelligencePage.tsx must stay strictly < 500 lines');
  assert.doesNotMatch(posPanel, /role="status"/, 'PosOrdersContextPanel must have zero role="status"');

  // Reads /v1/crm/pos-orders gated for admin/manager/sales with redirectOnForbidden: false
  assert.match(posPanel, /\/v1\/crm\/pos-orders/);
  assert.match(posPanel, /redirectOnForbidden:\s*false/);
  assert.match(posPanel, /role === 'admin' \|\| role === 'manager' \|\| role === 'sales'/);

  // Explicit ADR-008 truth notice & payment/refund observation separation
  assert.match(posPanel, /ADR-008/);
  assert.match(posPanel, /Quan sát đơn hàng Pancake POS/);
  assert.match(posPanel, /KHÔNG tự động cộng vào Doanh thu đã xác thực \(Verified Revenue\)/);
  assert.match(posPanel, /KHÔNG tự tạo Lead hay SLA hội thoại/);
  assert.match(posPanel, /UNVERIFIED_ORDER_OBSERVATION/);
  assert.match(posPanel, /UNVERIFIED_PAYMENT_OBSERVATION/);
  assert.match(posPanel, /UNVERIFIED_REFUND_OBSERVATION/);
  assert.match(posPanel, /order\.externalOrderId/);
  assert.match(posPanel, /order\.shopId/);
  assert.match(posPanel, /order\.customerName/);
  assert.match(posPanel, /order\.orderStatus/);
  assert.match(posPanel, /order\.refundAmountMinor/);
  assert.match(posPanel, /order\.lineItems/);
  assert.match(posPanel, /order\.providerUpdatedAt/);

  // Mounted cleanly inside both CustomerDirectoryPage and RevenueIntelligencePage
  assert.match(customerPage, /import \{ PosOrdersContextPanel \} from '\.\/PosOrdersContextPanel'/);
  assert.match(customerPage, /<PosOrdersContextPanel revision=\{revision\} \/>/);
  assert.match(revenuePage, /import \{ PosOrdersContextPanel \} from '@\/modules\/crm\/PosOrdersContextPanel'/);
  assert.match(revenuePage, /<PosOrdersContextPanel revision=\{revision\} \/>/);

  // Ads Workspace DurableAdsReporting + extracted AdsDailyObservationsTable displays latestMetrics and revision
  const adsDaily = readFileSync(resolve(root, 'src/modules/ads/AdsDailyObservationsTable.tsx'), 'utf8');
  const adsCombined = `${adsReporting}\n${adsDaily}`;
  assert.match(adsCombined, /row\.latestMetrics\.impressions/);
  assert.match(adsCombined, /row\.latestMetrics\.clicks/);
  assert.match(adsCombined, /row\.latestMetrics\.spend \?\? row\.latestMetrics\.costMicros \?\? row\.latestMetrics\.cost_micros/);
  assert.match(adsCombined, /row\.revision/);
});
