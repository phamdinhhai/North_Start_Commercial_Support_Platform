import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const read = (rel) => readFileSync(resolve(root, rel), 'utf8');

test('AIX-01 AiCopilotPanel separates General Sales vs Education labels and discloses deterministic/test-double/fallback modes', () => {
  const src = read('src/modules/assist/AiCopilotPanel.tsx');
  assert.match(src, /GENERIC_NEED_LABELS/);
  assert.match(src, /EDUCATION_NEED_LABELS/);
  assert.match(src, /GENERIC_OBJECTION_LABELS/);
  assert.match(src, /MODEL_ASSISTED_TEST_DOUBLE/);
  assert.match(src, /modelFallbackCode/);
  assert.match(src, /CopilotCorrectionSection/);
});

test('AIX-01 CopilotCorrectionSection uses I-03 correction readback and submission without state mutation', () => {
  const src = read('src/modules/assist/CopilotCorrectionSection.tsx');
  assert.match(src, /\/v1\/copilot\/corrections\/\$\{encodeURIComponent\(leadId\)\}/);
  assert.match(src, /\/v1\/copilot\/corrections'/);
  assert.match(src, /data-testid="copilot-correction-form"/);
  assert.match(src, /data-testid="copilot-corrections-list"/);
  assert.doesNotMatch(src, /\/v1\/pilot\/leads\/.*\/(status|outcome|handoff)/);
});

test('AIX-01 WorkflowGovernedActionsSection exposes actions list, WorkItem sync, resolve, cancel, and workerTopology', () => {
  const src = read('src/modules/operations/WorkflowGovernedActionsSection.tsx');
  const tab = read('src/modules/operations/WorkflowAutomationTab.tsx');
  assert.match(src, /\/v1\/automation\/actions/);
  assert.match(src, /\/v1\/automation\/actions\/sync/);
  assert.match(src, /data-testid="automation-worker-topology"/);
  assert.match(src, /authoritative_pilot_work_item/);
  assert.match(tab, /WorkflowGovernedActionsSection/);
});

test('KB-01 KnowledgePage defaults new documents to draft and allows approval across modes', () => {
  const src = read('src/modules/knowledge/KnowledgePage.tsx');
  assert.match(src, /approvalStatus: String\(fields\.get\('approvalStatus'\) \?\? 'draft'\)/);
  assert.match(src, /defaultValue=\{document\?\.approvalStatus \?\? 'draft'\}/);
  assert.doesNotMatch(src, /canManage && !isSyntheticMode && doc\.status === 'active'/);
  assert.match(src, /KnowledgeStewardCard/);
});

test('H1 AG-03 ManagerOpsCopilotCard, AG-04 CustomerIntelligenceSection, AG-09 KnowledgeStewardCard and AUT-T01..03 follow I-03 and Fastify JSON body rules', () => {
  const mgr = read('src/modules/operations/ManagerOpsCopilotCard.tsx');
  const cust = read('src/modules/crm/CustomerIntelligenceSection.tsx');
  const kb = read('src/modules/knowledge/KnowledgeStewardCard.tsx');
  const tpl = read('src/modules/operations/WorkflowTemplatesCard.tsx');
  assert.match(mgr, /\/v1\/copilot\/manager-brief/);
  assert.match(mgr, /body: JSON\.stringify\(\{\}\)/);
  assert.match(mgr, /data-testid="manager-ops-copilot-run-btn"/);
  assert.match(cust, /\/v1\/copilot\/customer-intelligence/);
  assert.match(cust, /data-testid="customer-intelligence-run-btn"/);
  assert.match(kb, /\/v1\/copilot\/knowledge-steward/);
  assert.match(kb, /body: JSON\.stringify\(\{\}\)/);
  assert.match(kb, /data-testid="knowledge-steward-run-btn"/);
  assert.match(tpl, /AUT-T01/);
  assert.match(tpl, /AUT-T02/);
  assert.match(tpl, /AUT-T03/);
  assert.match(tpl, /PilotWorkItem/);
});
