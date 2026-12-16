import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { InMemoryWorkflowAutomationStore } from '../../infra/automation/in-memory-workflow-automation.store';
import { WorkflowAutomationService } from './workflow-automation.service';

const ADMIN: AuthContext = { workspaceId: 'ws-auto-life', userId: 'u-admin', role: 'admin', isDemo: false };
const SALES: AuthContext = { workspaceId: 'ws-auto-life', userId: 'u-sales', role: 'sales', isDemo: false };
const CLOCK = () => new Date('2026-12-16T06:30:00.000Z');

describe('Automation Execution Maturity Lifecycle: Draft -> Validate -> Dry-Run -> Save -> Explicit Activation -> Receipt -> Pause (§15)', () => {
  it('enforces explicit confirmation, kill-switch guard, RBAC, audited activation receipt, and pause recovery', async () => {
    const store = new InMemoryWorkflowAutomationStore();
    const svc = new WorkflowAutomationService(store, CLOCK);

    // 1. Draft from natural language prompt (always inactive, draft-only)
    const draft = await svc.draftFromPrompt(ADMIN, {
      prompt: 'Cảnh báo khẩn cấp nếu khách hàng nhắn tin quá 15 phút chưa được phản hồi SLA',
    });
    expect(draft.draftOnly).toBe(true);
    expect(draft.activated).toBe(false);
    expect(draft.matchedRuleKey).toBe('ATTENTION_SLA_BREACH_ESCALATION');

    // 2. Dry-run validates schema/permissions with zero side effects
    const dryRun = await svc.dryRunDraft(ADMIN, {
      matchedRuleKey: draft.matchedRuleKey,
      displayName: draft.displayName,
      thresholdMinutes: draft.suggestedThresholdMinutes,
      severity: draft.suggestedSeverity,
      prompt: draft.prompt,
      triggerSummary: draft.triggerSummary,
      activated: false,
    });
    expect(dryRun.valid).toBe(true);
    expect(dryRun.sideEffectsBlocked).toBe(true);

    // 3. Save versioned draft (remains inactive)
    const saved = await svc.saveVersionedDraft(ADMIN, {
      matchedRuleKey: draft.matchedRuleKey,
      displayName: draft.displayName,
      thresholdMinutes: draft.suggestedThresholdMinutes,
      severity: draft.suggestedSeverity,
      prompt: draft.prompt,
      triggerSummary: draft.triggerSummary,
      activated: false,
    });
    expect(saved.activated).toBe(false);
    expect(saved.activationState).toBe('DRAFT_INACTIVE');

    // 4. Reject Sales role and missing explicit confirmActivation
    await expect(svc.activateSavedDraft(SALES, saved.draftId, { confirmActivation: true })).rejects.toMatchObject({ status: 403 });
    await expect(svc.activateSavedDraft(ADMIN, saved.draftId, { confirmActivation: false })).rejects.toMatchObject({ status: 400 });

    // 5. Block activation while workspace kill-switch is active
    await svc.updateRules(ADMIN, { killSwitchActive: true });
    await expect(svc.activateSavedDraft(ADMIN, saved.draftId, { confirmActivation: true })).rejects.toMatchObject({
      code: 'KILL_SWITCH_ACTIVE',
      status: 409,
    });

    // 6. Disable kill-switch -> explicit activation succeeds with audited receipt & runId
    await svc.updateRules(ADMIN, { killSwitchActive: false });
    const receipt = await svc.activateSavedDraft(ADMIN, saved.draftId, { confirmActivation: true });
    expect(receipt.status).toBe('ACTIVATED');
    expect(receipt.activationReceiptId).toBeTruthy();
    expect(receipt.runId).toBeTruthy();
    expect(receipt.killSwitchReversible).toBe(true);
    expect(receipt.draft.activated).toBe(true);

    const rulesAfterActivate = await svc.getRules(ADMIN);
    const activeRule = rulesAfterActivate.rules.find((r) => r.ruleKey === 'ATTENTION_SLA_BREACH_ESCALATION');
    expect(activeRule?.enabled).toBe(true);
    expect(activeRule?.thresholdMinutes).toBe(15);

    // 7. Pause recovery disables the rule and records PAUSED receipt
    const paused = await svc.pauseSavedDraft(ADMIN, saved.draftId);
    expect(paused.status).toBe('PAUSED');
    expect(paused.draft.activated).toBe(false);

    const rulesAfterPause = await svc.getRules(ADMIN);
    const pausedRule = rulesAfterPause.rules.find((r) => r.ruleKey === 'ATTENTION_SLA_BREACH_ESCALATION');
    expect(pausedRule?.enabled).toBe(false);
  });
});
