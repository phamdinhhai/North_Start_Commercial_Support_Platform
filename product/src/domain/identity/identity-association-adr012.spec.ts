import { describe, expect, it } from 'vitest';
import {
  ADR012_ENTITY_PRIMITIVES,
  IDENTITY_DUPLICATE_POLICY_DEFAULTS,
  IDENTITY_DUPLICATE_SCORE_SEMANTICS,
  IDENTITY_LINK_REVERSED_ALERT,
  IdentityAssociationError,
  assertZeroAutoMerge,
  validateCandidateDismiss,
  validateIdentityUnlink,
  validateManualIdentityLink,
} from './identity-association-adr012';

function expectCode(fn: () => unknown, code: string) {
  try {
    fn();
    expect.unreachable(`Expected error code ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(IdentityAssociationError);
    expect((err as IdentityAssociationError).code).toBe(code);
  }
}

describe('ADR-012 ID-1 Identity Association & Reversible Linking Policy', () => {
  it('freezes all six distinct identity/commercial entity primitives and bans auto-merge even at confidence 1.0', () => {
    expect(ADR012_ENTITY_PRIMITIVES).toEqual([
      'customer',
      'contact_point',
      'external_identity',
      'organization',
      'lead',
      'deal',
    ]);
    expect(assertZeroAutoMerge({ confidence: 1.0 }).autoMergePermitted).toBe(false);
    expectCode(() => assertZeroAutoMerge({ autoMergeRequested: true, confidence: 1.0 }), 'AUTO_MERGE_FORBIDDEN');
  });

  it('governs duplicate candidate scoring explicitly as heuristic signal tier, never measured probability', () => {
    expect(Object.isFrozen(IDENTITY_DUPLICATE_POLICY_DEFAULTS)).toBe(true);
    expect(IDENTITY_DUPLICATE_POLICY_DEFAULTS).toEqual({
      windowDays: 7,
      signalStrengthScore: 0.9,
      scoreSemantics: IDENTITY_DUPLICATE_SCORE_SEMANTICS,
    });
    expect(IDENTITY_DUPLICATE_POLICY_DEFAULTS.scoreSemantics).toBe(
      'heuristic_signal_tier_not_measured_probability',
    );
  });

  it('enforces admin/manager authority, closed linkType, workspace isolation, and mandatory evidence + reason', () => {
    const valid = validateManualIdentityLink({
      actorWorkspaceId: 'ws-edu',
      sourceWorkspaceId: 'ws-edu',
      targetWorkspaceId: 'ws-edu',
      actorRole: 'manager',
      linkType: 'customer_household_guardian_link',
      sourceEntityRef: 'customer:cust-1',
      targetEntityRef: 'customer:cust-2',
      evidenceRefs: ['receipt:r-100'],
      reason: 'Parent phone shared for sibling enrollment',
    });
    expect(valid.evidenceTier).toBe('known');
    expect(valid.autoMerged).toBe(false);

    expectCode(
      () =>
        validateManualIdentityLink({
          actorWorkspaceId: 'ws-edu',
          sourceWorkspaceId: 'ws-edu',
          targetWorkspaceId: 'ws-edu',
          actorRole: 'ai',
          linkType: 'customer_same_person_alias',
          sourceEntityRef: 'customer:1',
          targetEntityRef: 'customer:2',
          evidenceRefs: ['ev:1'],
          reason: 'AI guess',
        }),
      'AI_MUTATION_FORBIDDEN',
    );

    expectCode(
      () =>
        validateManualIdentityLink({
          actorWorkspaceId: 'ws-edu',
          sourceWorkspaceId: 'ws-edu',
          targetWorkspaceId: 'ws-edu',
          actorRole: 'sales',
          linkType: 'customer_same_person_alias',
          sourceEntityRef: 'customer:1',
          targetEntityRef: 'customer:2',
          evidenceRefs: ['ev:1'],
          reason: 'Sales attempt',
        }),
      'UNAUTHORIZED_ACTOR',
    );

    expectCode(
      () =>
        validateManualIdentityLink({
          actorWorkspaceId: 'ws-edu',
          sourceWorkspaceId: 'ws-edu',
          targetWorkspaceId: 'ws-foreign',
          actorRole: 'admin',
          linkType: 'customer_same_person_alias',
          sourceEntityRef: 'customer:1',
          targetEntityRef: 'customer:2',
          evidenceRefs: ['ev:1'],
          reason: 'Cross-tenant attempt',
        }),
      'CROSS_WORKSPACE_DENIED',
    );

    expectCode(
      () =>
        validateManualIdentityLink({
          actorWorkspaceId: 'ws-edu',
          sourceWorkspaceId: 'ws-edu',
          targetWorkspaceId: 'ws-edu',
          actorRole: 'admin',
          linkType: 'merge_customers',
          sourceEntityRef: 'customer:1',
          targetEntityRef: 'customer:2',
          evidenceRefs: ['ev:1'],
          reason: 'Invalid type',
        }),
      'INVALID_LINK_TYPE',
    );

    expectCode(
      () =>
        validateManualIdentityLink({
          actorWorkspaceId: 'ws-edu',
          sourceWorkspaceId: 'ws-edu',
          targetWorkspaceId: 'ws-edu',
          actorRole: 'admin',
          linkType: 'customer_same_person_alias',
          sourceEntityRef: 'customer:1',
          targetEntityRef: 'customer:2',
          evidenceRefs: [],
          reason: 'No evidence',
        }),
      'EVIDENCE_REQUIRED',
    );
  });

  it('enforces append-only reversible unlink and emits IDENTITY_LINK_REVERSED_REVIEW when downstream references exist', () => {
    const withAlert = validateIdentityUnlink({
      actorWorkspaceId: 'ws-edu',
      linkWorkspaceId: 'ws-edu',
      actorRole: 'admin',
      currentStatus: 'active',
      reason: 'Confirmed two distinct learners sharing parent phone',
      evidenceRef: 'call-log:99',
      hasDownstreamReference: true,
    });
    expect(withAlert.physicalDeletionPerformed).toBe(false);
    expect(withAlert.emittedAlertCode).toBe(IDENTITY_LINK_REVERSED_ALERT);

    const noAlert = validateIdentityUnlink({
      actorWorkspaceId: 'ws-edu',
      linkWorkspaceId: 'ws-edu',
      actorRole: 'manager',
      currentStatus: 'active',
      reason: 'Reverting manual test link',
      hasDownstreamReference: false,
    });
    expect(noAlert.emittedAlertCode).toBeNull();

    expectCode(
      () =>
        validateIdentityUnlink({
          actorWorkspaceId: 'ws-edu',
          linkWorkspaceId: 'ws-edu',
          actorRole: 'manager',
          currentStatus: 'unlinked',
          reason: 'Double unlink',
          hasDownstreamReference: false,
        }),
      'ALREADY_UNLINKED',
    );
  });

  it('validates duplicate candidate dismissal reasons including SHARED_GUARDIAN_PHONE', () => {
    expect(
      validateCandidateDismiss({ actorRole: 'manager', dismissReasonCode: 'SHARED_GUARDIAN_PHONE' }),
    ).toBe('SHARED_GUARDIAN_PHONE');
    expectCode(
      () => validateCandidateDismiss({ actorRole: 'sales', dismissReasonCode: 'SHARED_GUARDIAN_PHONE' }),
      'UNAUTHORIZED_ACTOR',
    );
    expectCode(
      () => validateCandidateDismiss({ actorRole: 'admin', dismissReasonCode: 'AUTO_IGNORE' }),
      'INVALID_DISMISS_REASON',
    );
  });
});
