import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function listTsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...listTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

test('all frontend src TypeScript/TSX files stay strictly below 500 lines', () => {
  const files = listTsFiles(resolve(root, 'src'));
  for (const file of files) {
    const lineCount = readFileSync(file, 'utf8').split(/\r?\n/).length;
    assert.ok(lineCount < 500, `${file} has ${lineCount} lines (must be < 500)`);
  }
});

test('App and LeadCreate enable governed real lead intake for admin/manager/sales and preserve synthetic flow', () => {
  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  const leadList = readFileSync(resolve(root, 'src/modules/crm/LeadList.tsx'), 'utf8');
  const leadCreate = readFileSync(resolve(root, 'src/modules/crm/LeadCreate.tsx'), 'utf8');
  const crmContracts = readFileSync(resolve(root, 'src/modules/crm/crm-payload-contracts.ts'), 'utf8');
  const csvCard = readFileSync(resolve(root, 'src/modules/crm/CsvLeadImportCard.tsx'), 'utf8');

  assert.match(provider, /canIntake:\(s:Session\)=>\[['"]admin['"],['"]manager['"],['"]sales['"]\]\.includes/);
  assert.match(app, /create=\{NorthStartPermissionProvider\.canIntake\(session\) \? LeadCreate : undefined\}/);
  assert.match(app, /<Route path="\/customers" element=\{<CustomerDirectoryPage \/>\} \/>/);
  assert.match(app, /<Route path="\/pipeline" element=\{<EducationPipelinePage \/>\} \/>/);
  assert.match(leadList, /canCreate = NorthStartPermissionProvider\.canIntake\(session\)/);

  assert.match(leadCreate, /\/v1\/crm\/intake/);
  assert.match(leadCreate, /buildManualLeadIntakePayload/);
  assert.match(crmContracts, /intakeMode:\s*'manual_capture'/);
  for (const field of ['current_level', 'target_course', 'learning_goal', 'preferred_schedule', 'expected_start_date']) {
    assert.ok(crmContracts.includes(field), `LeadCreate payload contract must include Education field ${field}`);
  }
  assert.match(leadCreate, /createDeal/);
  assert.match(leadCreate, /expectedValueMinor/);
  assert.match(leadCreate, /data-testid="duplicate-candidates-warning"/);
  assert.match(leadCreate, /I-06/);
  assert.match(leadCreate, /CsvLeadImportCard/);
  assert.match(leadCreate, /workspaceClassification\(session\) === 'synthetic'/);

  assert.match(csvCard, /NorthStartPermissionProvider\.canManage\(session\)/);
  assert.match(csvCard, /\/v1\/crm\/import\/preview/);
  assert.match(csvCard, /\/v1\/crm\/import\/commit/);
});

test('Native CRM Education Pipeline, Customer 360, and Lead CRM Context follow CE-1/I-01/I-05/I-06 boundaries', () => {
  const pipeline = readFileSync(resolve(root, 'src/modules/crm/EducationPipelinePage.tsx'), 'utf8');
  const customers = readFileSync(resolve(root, 'src/modules/crm/CustomerDirectoryPage.tsx'), 'utf8');
  const layout = readFileSync(resolve(root, 'src/app/Layout.tsx'), 'utf8');
  const contextPanel = readFileSync(resolve(root, 'src/modules/crm/LeadCrmContextPanel.tsx'), 'utf8');
  const detail = readFileSync(resolve(root, 'src/modules/crm/LeadDetail.tsx'), 'utf8');

  assert.match(pipeline, /\/v1\/crm\/profile/);
  assert.match(pipeline, /\/v1\/crm\/deals/);
  assert.match(pipeline, /\/v1\/crm\/catalog/);
  assert.match(pipeline, /\/v1\/crm\/catalog\/seed-education/);
  assert.match(pipeline, /\/v1\/crm\/deals\/\$\{encodeURIComponent\(dealId\)\}\/stage/);
  assert.match(pipeline, /<TasksPage board \/>/);
  assert.match(pipeline, /data-testid="ce1-stage-boundary-badge"/);
  assert.match(pipeline, /Business Stage/);
  assert.match(pipeline, /Canonical State \(CE-1\)/);

  const nav = readFileSync(resolve(root, 'src/design-system/navigation.ts'), 'utf8');
  assert.match(layout, /getVisibleNavGroups/);
  assert.match(nav, /to:\s*'\/customers'[\s\S]*label:\s*'Khách hàng 360'/);
  assert.match(customers, /\/v1\/crm\/customers/);
  assert.match(customers, /link-lead/);
  assert.match(customers, /unlink-lead/);
  assert.match(customers, /I-01/);
  assert.match(customers, /I-05/);

  assert.match(contextPanel, /\/v1\/crm\/leads\/\$\{encodeURIComponent\(leadId\)\}\/context/);
  assert.match(detail, /<LeadCrmContextPanel leadId=\{id\} revision=\{revision\}\/>/);
});

test('Commercial Inbox supports base64 conversationIds, InboxLeadIntakeDrawer, and role-gated Attention actions', async () => {
  const helper = await import(new URL('../src/modules/inbox/protected-conversation-context.ts', import.meta.url));
  const connectionId = '00000000-0000-4000-8000-000000000001';
  const b64Id = 't_1000123+abc:def.456==';
  const path = helper.buildProtectedConversationContextPath({
    conversationId: b64Id,
    connectionId,
    pageId: 'page-1',
    provider: 'pancake',
  });
  assert.equal(
    path,
    `/v1/source-integrations/conversations/${encodeURIComponent(b64Id)}/context?connectionId=${connectionId}&pageId=page-1&provider=pancake`,
  );
  assert.throws(() => helper.buildProtectedConversationContextPath({ conversationId: 'conv..escape' }), /CONVERSATION_ID_INVALID/);

  const nativePanel = readFileSync(resolve(root, 'src/modules/inbox/NativeConversationPanel.tsx'), 'utf8');
  const intakeDrawer = readFileSync(resolve(root, 'src/modules/inbox/InboxLeadIntakeDrawer.tsx'), 'utf8');
  const attention = readFileSync(resolve(root, 'src/modules/inbox/AttentionReadPanel.tsx'), 'utf8');

  assert.match(nativePanel, /InboxLeadIntakeDrawer/);
  assert.match(intakeDrawer, /\/v1\/crm\/intake/);
  assert.match(intakeDrawer, /intakeMode:\s*'conversation_link'/);
  assert.match(intakeDrawer, /externalRecordId/);
  assert.match(intakeDrawer, /data-testid="inbox-intake-trigger"/);
  assert.match(attention, /canOperate = NorthStartPermissionProvider\.canIntake\(session\)/);
  assert.match(attention, /canReconcile = NorthStartPermissionProvider\.canManage\(session\)/);
});

test('Overview uses server-side dashboard summary with 7d/30d/all windows, 404 fallback, UNKNOWN revenue, and persona actions', () => {
  const overview = readFileSync(resolve(root, 'src/modules/dashboard/Overview.tsx'), 'utf8');
  assert.match(overview, /\/v1\/dashboard\/summary\?classification=/);
  assert.match(overview, /'7d'/);
  assert.match(overview, /'30d'/);
  assert.match(overview, /'all'/);
  assert.match(overview, /cause\.status === 404/);
  assert.match(overview, /Chưa xác định \(UNKNOWN\)/);
  assert.match(overview, /data-testid="persona-quick-actions"/);
});

test('KnowledgePage supports real approved workspace docs and ConnectWizard supports Account-First Pancake page discovery without retaining secrets', () => {
  const knowledge = readFileSync(resolve(root, 'src/modules/knowledge/KnowledgePage.tsx'), 'utf8');
  const wizard = readFileSync(resolve(root, 'src/modules/integrations/ConnectWizard.tsx'), 'utf8');
  const authStep = readFileSync(resolve(root, 'src/modules/integrations/AccountAuthStep.tsx'), 'utf8');
  const explorerStep = readFileSync(resolve(root, 'src/modules/integrations/ResourceExplorerStep.tsx'), 'utf8');
  const helpers = readFileSync(resolve(root, 'src/modules/integrations/integration-onboarding-helpers.ts'), 'utf8');

  assert.match(knowledge, /const canManage = NorthStartPermissionProvider\.canManage\(session\);/);
  assert.match(knowledge, /sourceKind:\s*'workspace_authored'/);
  assert.match(knowledge, /mode:\s*'retain_indefinitely'/);
  for (const cat of ['course_catalog', 'tuition_policy', 'faq', 'sales_playbook', 'sop', 'general']) {
    assert.ok(knowledge.includes(cat), `KnowledgePage must include category ${cat}`);
  }
  assert.match(knowledge, /approvalStatus/);
  assert.match(knowledge, /\/documents\/\$\{encodeURIComponent\(documentId\)\}\/approve/);
  assert.match(knowledge, /body:\s*JSON\.stringify\(\{\s*expectedRevision\s*\}\)/);
  assert.match(knowledge, /expectedRevision:\s*doc\.currentRevisionNumber/);
  assert.match(knowledge, /name="effectiveFrom"/);
  assert.match(knowledge, /name="effectiveUntil"/);
  assert.match(knowledge, /Phê duyệt tài liệu/);

  assert.match(wizard, /<AccountAuthStep/);
  assert.match(wizard, /<ResourceExplorerStep/);
  assert.match(authStep, /\/v1\/integrations\/accounts\/authenticate-token/);
  assert.match(helpers, /Tiếp tục & Khám phá Trang/);
  assert.match(explorerStep, /MultiResourcePicker/);
  assert.doesNotMatch(authStep, /localStorage|sessionStorage/);
  assert.doesNotMatch(explorerStep, /localStorage|sessionStorage/);
});
