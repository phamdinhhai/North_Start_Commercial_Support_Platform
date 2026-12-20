import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const read = (rel) => readFileSync(resolve(ROOT, rel), 'utf8');

test('Business Depth operator UI panels stay < 500 lines and wire real authenticated endpoints', () => {
  const specs = [
    ['src/modules/operations/BusinessApprovalsTab.tsx', ['/v1/governance/approvals', 'redirectOnForbidden: false', 'isRequester']],
    ['src/modules/operations/OperationalExceptionsTab.tsx', ['/v1/governance/exceptions', 'redirectOnForbidden: false']],
    ['src/modules/operations/CommercialExecutionTab.tsx', ['/v1/execution/candidates', '/v1/execution/lead-pool', '/v1/execution/workflows/']],
    ['src/modules/crm/CustomerServiceCasesPanel.tsx', ['/v1/commercial/service-cases', 'human_first_reply', 'reopen_after_failed_fix', 'canEdit ?']],
    ['src/modules/crm/CustomerOnboardingRetentionPanel.tsx', ['/v1/lifecycle/onboarding', '/v1/lifecycle/retention', 'salesPushSuppressed', 'canEdit ?']],
    ['src/modules/crm/CustomerConsentPanel.tsx', ['/v1/governance/consent', '/v1/governance/consent/evaluate', 'canEdit ?']],
    ['src/modules/crm/OrganizationIdentityPanel.tsx', ['/v1/crm/identity/links', 'promoteCandidateToLink']],
    ['src/modules/crm/LeadHandoffLifecyclePanel.tsx', ['/v1/governance/leads/', '/v1/execution/nurture', '/v1/execution/leads/', 'canProposeHandoff', "handoffStatus === 'info_requested'"]],
    ['src/modules/crm/ScopedPipelineForecastCard.tsx', ['/v1/commercial/forecast']],
    ['src/modules/crm/DeterministicPricingWidget.tsx', ['/v1/commercial/pricing/evaluate', "useState<'new_buyer'"]],
    ['src/modules/revenue/RevenuePeriodsAndAttributionPanels.tsx', ['/v1/commercial/revenue-periods?asOfIso=', 'byCurrency']],
    ['src/modules/ads/MarketingInitiativesExperimentsPanel.tsx', ['/v1/lifecycle/initiatives', '/v1/lifecycle/experiments', 'canManage']],
    ['src/modules/settings/ResourceScopeAndOffboardingPanel.tsx', ['/v1/governance/resources', '/v1/governance/offboarding/preview']],
  ];

  for (const [rel, needles] of specs) {
    const content = read(rel);
    const lines = content.split(/\r?\n/).length;
    assert.ok(lines < 500, `${rel} must be < 500 lines (got ${lines})`);
    for (const needle of needles) {
      assert.ok(content.includes(needle), `${rel} must include ${needle}`);
    }
    // Impeccable distill/clarify hygiene: forbid engineering tracking codes in operator-facing JSX
    assert.ok(!/\(BG-\d+/i.test(content), `${rel} must not leak internal BG-xx codes to operators`);
    assert.ok(!/O-ACTIONS HOLD/.test(content), `${rel} must not leak O-ACTIONS HOLD gate jargon to operators`);
    assert.ok(!/\(append-only\)/i.test(content), `${rel} must not leak (append-only) jargon to operators`);
  }
  const labels = read('src/modules/operations/business-labels.ts');
  assert.ok(labels.split(/\r?\n/).length < 500, 'business-labels.ts must be < 500 lines');
  assert.ok(labels.includes('labelStatus') && labels.includes('labelSuppression'));
});
