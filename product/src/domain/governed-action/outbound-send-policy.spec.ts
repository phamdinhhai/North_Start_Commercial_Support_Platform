import { describe, expect, it } from 'vitest';
import {
  evaluateOutboundSendPolicy,
  type OutboundSendPolicyInput,
} from './outbound-send-policy';

function baseInput(overrides: Partial<OutboundSendPolicyInput> = {}): OutboundSendPolicyInput {
  return {
    workspaceId: 'ws-edu-pilot',
    provider: 'pancake',
    capabilityId: 'pancake.reply.send',
    actorRole: 'sales',
    actorId: 'user-sales-1',
    globalKillSwitchActive: false,
    workspaceKillSwitchActive: false,
    providerRightsStatus: 'APPROVED',
    providerRightsArtifactRef: 'docs/provider-rights/pancake-page-reply-2026-12-08.md',
    humanApproval: {
      humanApprovalId: 'appr-001',
      approvedByUserId: 'user-manager-1',
      approvedAt: '2026-12-08T04:00:00Z',
    },
    idempotencyKey: 'send-key-001',
    alreadySentKeys: new Set<string>(),
    evaluatedAt: '2026-12-08T04:01:00Z',
    ...overrides,
  };
}

describe('evaluateOutboundSendPolicy (NCB-PROV-03 / ADR-007 / I-03)', () => {
  it('permits consequential outbound send only when all 5 safety gates pass', () => {
    const decision = evaluateOutboundSendPolicy(baseInput());
    expect(decision.allowed).toBe(true);
    expect(decision.reasonCode).toBe('OUTBOUND_PERMITTED');
    expect(decision.auditRecord).toMatchObject({
      workspaceId: 'ws-edu-pilot',
      provider: 'pancake',
      allowed: true,
      reasonCode: 'OUTBOUND_PERMITTED',
      humanApprovalId: 'appr-001',
      idempotencyKey: 'send-key-001',
    });
  });

  it('unconditionally blocks AI actors even when every other gate is satisfied (I-03)', () => {
    const decision = evaluateOutboundSendPolicy(baseInput({ actorRole: 'ai', actorId: 'copilot-v1' }));
    expect(decision.allowed).toBe(false);
    expect(decision.reasonCode).toBe('OUTBOUND_AI_FORBIDDEN');
  });

  it('blocks read-only viewer role (ADR-006)', () => {
    const decision = evaluateOutboundSendPolicy(baseInput({ actorRole: 'viewer' }));
    expect(decision.allowed).toBe(false);
    expect(decision.reasonCode).toBe('OUTBOUND_ACTOR_ROLE_FORBIDDEN');
  });

  it('halts immediately when global or workspace kill-switch is active', () => {
    expect(evaluateOutboundSendPolicy(baseInput({ globalKillSwitchActive: true })).reasonCode).toBe(
      'OUTBOUND_KILL_SWITCH_ACTIVE',
    );
    expect(evaluateOutboundSendPolicy(baseInput({ workspaceKillSwitchActive: true })).reasonCode).toBe(
      'OUTBOUND_KILL_SWITCH_ACTIVE',
    );
  });

  it('denies when provider rights are UNKNOWN, PENDING_REVIEW, REVOKED, or missing artifact reference', () => {
    for (const status of ['UNKNOWN', 'PENDING_REVIEW', 'REVOKED'] as const) {
      expect(evaluateOutboundSendPolicy(baseInput({ providerRightsStatus: status })).reasonCode).toBe(
        'OUTBOUND_PROVIDER_RIGHTS_UNVERIFIED',
      );
    }
    expect(evaluateOutboundSendPolicy(baseInput({ providerRightsArtifactRef: '   ' })).reasonCode).toBe(
      'OUTBOUND_PROVIDER_RIGHTS_UNVERIFIED',
    );
  });

  it('denies when human approval record is absent or incomplete', () => {
    expect(evaluateOutboundSendPolicy(baseInput({ humanApproval: null })).reasonCode).toBe(
      'OUTBOUND_HUMAN_APPROVAL_REQUIRED',
    );
    expect(
      evaluateOutboundSendPolicy(
        baseInput({ humanApproval: { humanApprovalId: '', approvedByUserId: 'u1', approvedAt: '2026-12-08T04:00:00Z' } }),
      ).reasonCode,
    ).toBe('OUTBOUND_HUMAN_APPROVAL_REQUIRED');
  });

  it('suppresses missing or duplicate idempotency keys via send-ledger', () => {
    expect(evaluateOutboundSendPolicy(baseInput({ idempotencyKey: '' })).reasonCode).toBe(
      'OUTBOUND_IDEMPOTENCY_KEY_MISSING',
    );
    const duplicate = evaluateOutboundSendPolicy(
      baseInput({ alreadySentKeys: new Set(['send-key-001']) }),
    );
    expect(duplicate.allowed).toBe(false);
    expect(duplicate.reasonCode).toBe('OUTBOUND_DUPLICATE_SUPPRESSED');
  });
});
