import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (rel) => readFileSync(resolve(root, rel), 'utf8');

const WAVE_BC_FILES = [
  'src/modules/inbox/InboxConversationQueue.tsx',
  'src/modules/inbox/NativeConversationPanel.tsx',
  'src/modules/crm/Customer360MediaAndNotesTab.tsx',
  'src/modules/crm/Customer360RecordWorkspace.tsx',
  'src/modules/crm/CustomerSuccessRetentionPanel.tsx',
  'src/modules/ads/AdsHierarchyExplorer.tsx',
  'src/modules/ads/CreativeIntelligenceTab.tsx',
  'src/modules/ads/MarketingIntelligenceAgentCard.tsx',
  'src/modules/ads/AdsAiDiagnosisCard.tsx',
  'src/modules/ads/AdsTrendAndCoverageRow.tsx',
  'src/modules/ads/AdsPage.tsx',
  'src/modules/integrations/AdaptiveRepairAndCsvPanel.tsx',
  'src/modules/integrations/AdaptiveRouteCoverageCard.tsx',
  'src/modules/dashboard/PageTagStaffPerformanceCard.tsx',
  'src/modules/dashboard/Overview.tsx',
  'src/modules/dashboard/ManagerOperationalCockpit.tsx',
  'src/modules/assist/CopilotMemoryInspector.tsx',
  'src/modules/assist/UniversalCopilotDrawer.tsx',
  'src/modules/assist/WorkforceQueueAndControlsPanel.tsx',
  'src/modules/assist/AiCenterPage.tsx',
  'src/modules/assist/ProposalDetailAndAuditDrawer.tsx',
  'src/modules/assist/AiCenterProposalInbox.tsx',
  'src/modules/operations/AutomationSavedDraftsPanel.tsx',
  'src/modules/operations/AutomationAiDraftCard.tsx',
  'src/modules/revenue/RevenueIntelligencePage.tsx',
];

test('Wave B & Wave C components exist, stay under 500 lines, and never use browser storage', () => {
  for (const rel of WAVE_BC_FILES) {
    assert.equal(existsSync(resolve(root, rel)), true, `Missing ${rel}`);
    const content = read(rel);
    const lines = content.split(/\r?\n/).length;
    assert.ok(lines <= 500, `${rel} has ${lines} lines (> 500 limit)`);
    assert.doesNotMatch(content, /\b(localStorage|sessionStorage)\b/, `${rel} must not use browser storage`);
  }
});

test('W06-08 removes all 3 static AiIntelligenceBanner placeholders from Customer 360, Ads, and Overview', () => {
  assert.doesNotMatch(read('src/modules/crm/Customer360RecordWorkspace.tsx'), /<AiIntelligenceBanner/);
  assert.doesNotMatch(read('src/modules/ads/AdsTrendAndCoverageRow.tsx'), /<AiIntelligenceBanner/);
  assert.doesNotMatch(read('src/modules/dashboard/Overview.tsx'), /<AiIntelligenceBanner/);
});

test('Wave B & Wave C wire real durable PG16 API contracts', () => {
  assert.match(read('src/modules/inbox/conversation-history-loader.ts'), /\/v1\/source-integrations\/conversations\/.*\/messages/);
  assert.match(read('src/modules/crm/Customer360MediaAndNotesTab.tsx'), /\/v1\/crm\/customers\/.*\/timeline/);
  assert.match(read('src/modules/ads/AdsHierarchyExplorer.tsx'), /entityLevel/);
  assert.match(read('src/modules/ads/CreativeIntelligenceTab.tsx'), /\/v1\/ads\/creatives-intelligence/);
  assert.match(read('src/modules/ads/MarketingIntelligenceAgentCard.tsx'), /\/v1\/ai-center\/runs\/marketing-intelligence/);
  assert.match(read('src/modules/integrations/AdaptiveRepairAndCsvPanel.tsx'), /\/v1\/integrations\/adaptive\/ads\/reconcile-csv/);
  assert.match(read('src/modules/dashboard/PageTagStaffPerformanceCard.tsx'), /\/v1\/dashboard\/channel-performance/);
  assert.match(read('src/modules/assist/CopilotMemoryInspector.tsx'), /\/v1\/ai-center\/memory/);
  assert.match(read('src/modules/assist/WorkforceQueueAndControlsPanel.tsx'), /\/v1\/ai-center\/workforce\/schedules\//);
  assert.match(read('src/modules/assist/ProposalDetailAndAuditDrawer.tsx'), /\/v1\/ai-center\/proposals\/.*\/edit/);
  assert.match(read('src/modules/assist/ProposalDetailAndAuditDrawer.tsx'), /\/v1\/ai-center\/proposals\/.*\/dispatch/);
  assert.match(read('src/modules/operations/AutomationSavedDraftsPanel.tsx'), /\/v1\/automation\/drafts/);
  assert.match(read('src/modules/revenue/RevenueIntelligencePage.tsx'), /revenue-unallocated-bucket-row/);
});
