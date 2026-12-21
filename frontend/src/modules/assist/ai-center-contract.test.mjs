import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const read = (rel) => readFileSync(resolve(root, rel), 'utf8');

const TARGET_FILES = [
  'src/api/ai-center-types.ts',
  'src/modules/assist/AiCenterProposalInbox.tsx',
  'src/modules/assist/AiCenterPage.tsx',
  'src/modules/assist/AiGatewayAndOpsPanel.tsx',
  'src/modules/assist/ModelConnectionCard.tsx',
  'src/modules/assist/ModelManagementCenterPanel.tsx',
  'src/modules/tasks/SalesDailyIntelligenceCard.tsx',
];

test('H2 Track C files all exist, stay strictly under 500 lines, and never persist secrets in browser storage', () => {
  for (const rel of TARGET_FILES) {
    const abs = resolve(root, rel);
    assert.equal(existsSync(abs), true, `Missing required file: ${rel}`);
    const src = read(rel);
    const lineCount = src.split(/\r?\n/).length;
    assert.ok(lineCount < 500, `${rel} must stay < 500 lines (got ${lineCount})`);
    assert.doesNotMatch(src, /\b(localStorage|sessionStorage)\b/, `${rel} must not use browser storage`);
  }
});

test('H2 ai-center-types exports all required /v1/ai-center/* contract interfaces', () => {
  const src = read('src/api/ai-center-types.ts');
  for (const name of [
    'DurableAgentId',
    'AgentCatalogEntry',
    'AgentCatalogResponse',
    'AgentRunRecord',
    'AgentStepRecord',
    'AgentRunDetailResponse',
    'AgentRunsListResponse',
    'AgentActionProposalRecord',
    'AgentProposalsListResponse',
    'SalesDailyBriefResponse',
  ]) {
    assert.match(src, new RegExp(`export (type|interface) ${name}\\b`));
  }
});

test('H2 AiCenterProposalInbox wires /v1/ai-center/proposals review and execute-work-item with I-03 & optimistic version', () => {
  const src = read('src/modules/assist/AiCenterProposalInbox.tsx');
  assert.match(src, /\/v1\/ai-center\/proposals/);
  assert.match(src, /\/review`/);
  assert.match(src, /\/execute-work-item`/);
  assert.match(src, /expectedVersion/);
  assert.match(src, /proposal-approve-btn-/);
  assert.match(src, /proposal-reject-btn-/);
  assert.match(src, /proposal-execute-btn-/);
  assert.match(src, /I-03/);
  assert.match(src, /follow_up_work_item/);
});

test('H2 AiCenterPage exposes 4 tabs, runnable agents with Fastify JSON body, durable run trace, and honest model governance', () => {
  const src = read('src/modules/assist/AiCenterPage.tsx');
  assert.match(src, /data-testid="ai-center-page"/);
  assert.match(src, /data-testid="ai-center-tab-catalog"/);
  assert.match(src, /data-testid="ai-center-tab-proposals"/);
  assert.match(src, /data-testid="ai-center-tab-runs"/);
  assert.match(src, /data-testid="ai-center-tab-governance"/);
  assert.match(src, /\/v1\/ai-center\/agents/);
  assert.match(src, /\/v1\/ai-center\/runs\?limit=25/);
  assert.match(src, /\/v1\/ai-center\/runs\/\$\{encodeURIComponent\(runId\)\}/);
  assert.match(src, /\/v1\/ai-center\/runs\/sales-daily-brief/);
  assert.match(src, /\/v1\/ai-center\/runs\/AG-03_MANAGER_OPS_COPILOT/);
  assert.match(src, /\/v1\/ai-center\/runs\/AG-09_KNOWLEDGE_STEWARD/);
  assert.match(src, /ai-center-run-agent-/);
  assert.match(src, /ai-center-run-trace-/);
  assert.match(src, /body: JSON\.stringify\(\{\}\)/);
  assert.match(src, /DETERMINISTIC_RULES/);
  assert.match(src, /MODEL_ASSISTED_TEST_DOUBLE/);
  assert.match(src, /MODEL_ASSISTED/);
  assert.match(src, /Tư thế thực thi Model/);
  assert.match(src, /ai-center-eval-status-badges/);
  assert.match(src, /chỉ tạo bản nháp và đề xuất chờ duyệt/);
  assert.match(src, /Chờ phê duyệt mô hình trực tuyến/);
});

test('H2 SalesDailyIntelligenceCard wires POST /v1/ai-center/runs/sales-daily-brief with JSON body, I-03, and AI Center link', () => {
  const src = read('src/modules/tasks/SalesDailyIntelligenceCard.tsx');
  assert.match(src, /data-testid="sales-daily-intelligence-card"/);
  assert.match(src, /data-testid="sales-daily-brief-run-btn"/);
  assert.match(src, /data-testid="sales-daily-brief-result"/);
  assert.match(src, /\/v1\/ai-center\/runs\/sales-daily-brief/);
  assert.match(src, /body: JSON\.stringify\(\{\}\)/);
  assert.match(src, /DETERMINISTIC_RULES/);
  assert.match(src, /I-03/);
  assert.match(src, /#\/ai-center/);
});

test('W07-02 ModelManagementCenterPanel wires full CRUD, server-side AES-GCM credential custody, per-capability qualification, task assignment, and governed playground', () => {
  const panel = read('src/modules/assist/ModelManagementCenterPanel.tsx');
  const card = read('src/modules/assist/ModelConnectionCard.tsx');
  const combined = `${panel}\n${card}`;
  assert.match(combined, /data-testid="ai-model-management-center"/);
  assert.match(combined, /data-testid="model-mgmt-create-connection-form"/);
  assert.match(combined, /\/v1\/ai-center\/models\/connections/);
  assert.match(combined, /\/credential`/);
  assert.match(combined, /method: 'PUT'/);
  assert.match(combined, /method: 'DELETE'/);
  assert.match(combined, /type="password"/);
  assert.match(combined, /\/qualify`/);
  assert.match(combined, /structured_output/);
  assert.match(combined, /tool_calling/);
  assert.match(combined, /text_generation/);
  assert.match(combined, /\/v1\/ai-center\/models\/assign/);
  assert.match(combined, /\/v1\/ai-center\/core-brain\/ask/);
  assert.match(combined, /data-testid="model-mgmt-playground"/);
});
