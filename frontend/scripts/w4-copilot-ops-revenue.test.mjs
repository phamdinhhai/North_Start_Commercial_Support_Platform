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

  assert.match(app, /<Route path="\/operations" element=\{<OperationsCenterPage \/>\} \/>/);
  assert.match(layout, /\['\/operations',\s*'Điều hành & SLA'/);
  assert.match(layout, /to !== '\/operations' \|\| canManage/);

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
  assert.match(autoTab, /Kill-Switch/);
  assert.match(autoTab, /Chạy thử \(Dry-run\)/);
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
});

test('Revenue Intelligence page replaces /intelligence route cleanly with currency-safe cards, ADR-008 table, and NCB-SASHI-03 cohort', () => {
  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const revPage = readFileSync(resolve(root, 'src/modules/revenue/RevenueIntelligencePage.tsx'), 'utf8');

  assert.match(app, /<Route path="\/intelligence" element=\{<RevenueIntelligencePage \/>\} \/>/);
  assert.match(app, /<Route path="\/reports" element=\{<ReportsPage \/>\} \/>/);

  assert.match(revPage, /\/v1\/revenue\/intelligence\?window=/);
  assert.match(revPage, /'7d'/);
  assert.match(revPage, /'30d'/);
  assert.match(revPage, /'all'/);
  assert.match(revPage, /Không cộng gộp đa tiền tệ/);
  assert.match(revPage, /Doanh thu đã xác minh \(Verified Revenue\)/);
  assert.match(revPage, /ADR-008/);
  assert.match(revPage, /Last-Touch/);
  assert.match(revPage, /First-Touch/);
  assert.match(revPage, /ROAS/);
  assert.match(revPage, /NCB-SASHI-03/);
  assert.match(revPage, /ONLY_CORROBORATED_PAYMENTS_MINUS_REFUNDS/);
  assert.match(revPage, /UNKNOWN/);
});

test('LeadOrdersPanel supports order creation, payment/refund append, manager/admin corroboration, and silent 404 in LeadDetail', () => {
  const panel = readFileSync(resolve(root, 'src/modules/revenue/LeadOrdersPanel.tsx'), 'utf8');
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
  assert.match(panel, /Xác minh đối soát chứng từ/);
  assert.match(panel, /Claimed \(Chưa xác minh -&gt; Revenue: UNKNOWN\)/);
  assert.match(panel, /Corroborated \(Đã xác minh\)/);
  assert.match(panel, /if \(unavailable \|\| orders === null\) return null;/);
});
