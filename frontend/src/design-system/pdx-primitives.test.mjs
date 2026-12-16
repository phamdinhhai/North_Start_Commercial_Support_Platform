import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const frontendSrc = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(frontendSrc, rel), 'utf8');

test('PDX design tokens and shared primitives stay under 500 lines with calm enterprise palette', () => {
  const styles = read('styles.css');
  for (const token of ['#2457d6', '#17233b', '#f5f7fb', '#e2e8f0', '#0d9488']) {
    assert.ok(styles.toLowerCase().includes(token), `styles.css must define PDX token ${token}`);
  }
  const primitives = read('design-system/pdx-primitives.tsx');
  assert.ok(primitives.split(/\r?\n/).length < 500);
  for (const sym of ['AiIntelligenceBanner', 'SparkLineChart', 'DataCoveragePanel', 'StageStepper', 'SyncProgressBar']) {
    assert.match(primitives, new RegExp(`export function ${sym}\\b`));
  }
});

test('PDX-05 Copilot side panel is non-blocking, persists turns by workspace+user, and renders structured artifacts', () => {
  const drawer = read('modules/assist/UniversalCopilotDrawer.tsx');
  const store = read('modules/assist/copilot-thread-store.ts');
  const workspace = read('modules/assist/AiWorkspaceConversationView.tsx');
  assert.doesNotMatch(drawer, /bg-black\/30|aria-modal="true"/, 'Copilot panel must not block main workspace with a dimmed modal backdrop');
  assert.match(drawer, /data-testid="copilot-context-chip"/);
  assert.match(drawer, /loadCopilotState/);
  assert.match(drawer, /saveCopilotState/);
  assert.match(store, /\$\{KEY_PREFIX\}\$\{ws\}:\$\{uid\}/, 'Copilot persistence must be strictly scoped by workspaceId + userId');
  assert.match(workspace, /data-testid="ai-workspace-main"/);
  assert.match(workspace, /Evidence & giới hạn/);
});

test('PDX-02..09 upgraded modules stay under 500 lines and close GR03 UI/UX regressions', () => {
  const files = [
    'app/Layout.tsx',
    'modules/dashboard/Overview.tsx',
    'modules/crm/LeadList.tsx',
    'modules/crm/CustomerW1CommerceDialog.tsx',
    'modules/inbox/NativeConversationPanel.tsx',
    'modules/ads/DurableAdsReporting.tsx',
    'modules/knowledge/KnowledgePage.tsx',
    'modules/knowledge/KnowledgeReaderPanel.tsx',
    'modules/operations/AutomationFlowStudioCard.tsx',
    'modules/operations/WorkflowAutomationTab.tsx',
  ];
  for (const rel of files) {
    const src = read(rel);
    assert.ok(src.split(/\r?\n/).length < 500, `${rel} must stay < 500 lines`);
  }
  assert.match(read('modules/crm/LeadList.tsx'), /data-testid="lead-column-picker-btn"/);
  assert.match(read('modules/crm/LeadList.tsx'), /data-testid="lead-density-toggle"/);
  assert.match(read('modules/crm/LeadList.tsx'), /data-testid="lead-stage-counter-strip"/);
  assert.match(read('modules/crm/LeadQuickPreviewDrawer.tsx'), /data-testid="lead-quick-preview-drawer"/);
  assert.match(read('app/QuickCommandPalette.tsx'), /data-testid="global-quick-search-trigger"/);
  assert.match(read('modules/inbox/NativeConversationPanel.tsx'), /data-testid="inbox-channel-filter-strip"/);
  assert.match(read('modules/inbox/InboxInternalNoteComposer.tsx'), /Ghi chú nội bộ \/ bản nháp \(không gửi ra ngoài\)/);
  assert.match(read('modules/operations/AutomationFlowStudioCard.tsx'), /0 — dry-run/);
  assert.match(read('design-system/EnterpriseDataGrid.tsx'), /aria-sort/);
  assert.match(read('modules/crm/Customer360RecordWorkspace.tsx'), /data-testid="customer-360-workspace"/);
  assert.match(read('modules/crm/PipelineDealListGrid.tsx'), /EnterpriseDataGrid/);
  assert.match(read('modules/assist/copilot-thread-store.ts'), /INTERIM_SESSION_COPILOT_STORE/);
  assert.match(read('modules/assist/AiWorkspaceConversationView.tsx'), /data-testid="ai-workspace-mobile-bar"/);
  assert.match(read('styles.css'), /prefers-reduced-motion:\s*reduce/);
});
