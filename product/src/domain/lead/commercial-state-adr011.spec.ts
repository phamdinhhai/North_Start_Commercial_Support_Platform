import { describe, expect, it } from 'vitest';
import {
  ADR011_VALID_TRANSITIONS,
  CANONICAL_COMMERCIAL_STATES,
  CommercialStateTransitionError,
  canTransitionCanonicalState,
  evaluateGovernedCommercialTransition,
  evaluateGuidedPipelineHint,
  normalizeCommercialState,
  toLegacyLeadStatus,
  type GovernedTransitionInput,
} from './commercial-state-adr011';

function baseInput(overrides: Partial<GovernedTransitionInput> = {}): GovernedTransitionInput {
  return {
    leadId: 'lead-001',
    workspaceId: 'ws-edu-1',
    currentState: 'New',
    currentStateVersion: 1,
    expectedStateVersion: 1,
    toState: 'Accepted',
    actorUserId: 'user-sales-1',
    actorRole: 'sales',
    isAssignedOwnerOrRecipient: true,
    reason: 'Accepted admissions handoff',
    ...overrides,
  };
}

function expectErrorCode(fn: () => unknown, code: string) {
  try {
    fn();
    expect.unreachable(`Expected error code ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(CommercialStateTransitionError);
    expect((err as CommercialStateTransitionError).code).toBe(code);
  }
}

describe('ADR-011 CE-1 Canonical CommercialState Transition Engine', () => {
  it('freezes exactly 7 canonical states and normalizes legacy Follow-up cleanly', () => {
    expect(CANONICAL_COMMERCIAL_STATES).toEqual([
      'New',
      'Accepted',
      'Contacting',
      'FollowUp',
      'Won',
      'Lost',
      'Unknown',
    ]);
    expect(normalizeCommercialState('Follow-up')).toBe('FollowUp');
    expect(normalizeCommercialState('FollowUp')).toBe('FollowUp');
    expect(toLegacyLeadStatus('FollowUp')).toBe('Follow-up');
    expect(toLegacyLeadStatus('Contacting')).toBe('Contacting');
    expectErrorCode(() => normalizeCommercialState('Qualified'), 'INVALID_STATE_TRANSITION');
  });

  it('enforces ADR-011 Part B matrix including allowed edges and forbidden skips', () => {
    // Allowed forward & consultative paths
    expect(canTransitionCanonicalState('New', 'Accepted')).toBe(true);
    expect(canTransitionCanonicalState('New', 'Lost')).toBe(true);
    expect(canTransitionCanonicalState('Accepted', 'Contacting')).toBe(true);
    expect(canTransitionCanonicalState('Accepted', 'Lost')).toBe(true);
    expect(canTransitionCanonicalState('Contacting', 'FollowUp')).toBe(true);
    expect(canTransitionCanonicalState('Contacting', 'Follow-up')).toBe(true);
    expect(canTransitionCanonicalState('Contacting', 'Won')).toBe(true);
    expect(canTransitionCanonicalState('FollowUp', 'Contacting')).toBe(true);
    expect(canTransitionCanonicalState('FollowUp', 'Won')).toBe(true);
    expect(canTransitionCanonicalState('FollowUp', 'Lost')).toBe(true);
    expect(canTransitionCanonicalState('Lost', 'Contacting')).toBe(true);

    // Forbidden skips
    expect(canTransitionCanonicalState('New', 'Contacting')).toBe(false);
    expect(canTransitionCanonicalState('New', 'FollowUp')).toBe(false);
    expect(canTransitionCanonicalState('New', 'Won')).toBe(false);
    expect(canTransitionCanonicalState('Accepted', 'FollowUp')).toBe(false);
    expect(canTransitionCanonicalState('Accepted', 'Won')).toBe(false);
    expect(ADR011_VALID_TRANSITIONS.Unknown).toHaveLength(7);
  });

  it('blocks AI mutations (I-03), viewers, unassigned sales, and stale versions', () => {
    expectErrorCode(
      () => evaluateGovernedCommercialTransition(baseInput({ actorRole: 'ai' })),
      'AI_MUTATION_FORBIDDEN',
    );
    expectErrorCode(
      () => evaluateGovernedCommercialTransition(baseInput({ actorRole: 'viewer' })),
      'UNAUTHORIZED_ACTOR',
    );
    expectErrorCode(
      () =>
        evaluateGovernedCommercialTransition(
          baseInput({ actorRole: 'sales', isAssignedOwnerOrRecipient: false }),
        ),
      'UNAUTHORIZED_ACTOR',
    );
    expectErrorCode(
      () => evaluateGovernedCommercialTransition(baseInput({ expectedStateVersion: 0 })),
      'STALE_VERSION_CONFLICT',
    );
    expectErrorCode(
      () =>
        evaluateGovernedCommercialTransition(
          baseInput({ currentState: 'Accepted', toState: 'Accepted' }),
        ),
      'NO_OP_TRANSITION_REJECTED',
    );
  });

  it('enforces evidence, lostReasonCode, outcomeAssertionRef, and unknownReason per row', () => {
    expectErrorCode(
      () => evaluateGovernedCommercialTransition(baseInput({ reason: '   ' })),
      'REASON_REQUIRED',
    );
    expectErrorCode(
      () => evaluateGovernedCommercialTransition(baseInput({ toState: 'Lost' })),
      'LOST_REASON_REQUIRED',
    );
    expectErrorCode(
      () => evaluateGovernedCommercialTransition(baseInput({ toState: 'Unknown' })),
      'UNKNOWN_REASON_REQUIRED',
    );
    expectErrorCode(
      () =>
        evaluateGovernedCommercialTransition(
          baseInput({ currentState: 'Accepted', toState: 'Contacting', evidenceRefs: [] }),
        ),
      'EVIDENCE_REQUIRED',
    );
    expectErrorCode(
      () =>
        evaluateGovernedCommercialTransition(
          baseInput({
            currentState: 'Follow-up',
            toState: 'Won',
            evidenceRefs: ['ev-receipt-1'],
            outcomeAssertionRef: null,
          }),
        ),
      'EVIDENCE_REQUIRED',
    );

    const won = evaluateGovernedCommercialTransition(
      baseInput({
        currentState: 'Follow-up',
        currentStateVersion: 4,
        expectedStateVersion: 4,
        toState: 'Won',
        evidenceRefs: ['ev-receipt-1'],
        outcomeAssertionRef: 'assertion-won-1',
      }),
    );
    expect(won.fromState).toBe('FollowUp');
    expect(won.toState).toBe('Won');
    expect(won.stateVersion).toBe(5);
    expect(won.requiresAttributionRecalculation).toBe(false);
  });

  it('enforces manager/admin supersession rules on terminal corrections and flags Won attribution recalculation', () => {
    expectErrorCode(
      () =>
        evaluateGovernedCommercialTransition(
          baseInput({
            currentState: 'Won',
            toState: 'Lost',
            actorRole: 'sales',
            lostReasonCode: 'REFUNDED',
            supersedesTransitionId: 'tr-5',
            correctionReason: 'Student refunded before class start',
            evidenceRefs: ['ev-refund-1'],
          }),
        ),
      'UNAUTHORIZED_ACTOR',
    );

    expectErrorCode(
      () =>
        evaluateGovernedCommercialTransition(
          baseInput({
            currentState: 'Won',
            toState: 'Lost',
            actorRole: 'manager',
            lostReasonCode: 'REFUNDED',
            evidenceRefs: ['ev-refund-1'],
          }),
        ),
      'CORRECTION_REQUIRES_SUPERSESSION',
    );

    const corrected = evaluateGovernedCommercialTransition(
      baseInput({
        currentState: 'Won',
        currentStateVersion: 5,
        expectedStateVersion: 5,
        toState: 'Lost',
        actorRole: 'manager',
        lostReasonCode: 'REFUNDED',
        supersedesTransitionId: 'tr-5',
        correctionReason: 'Student refunded before class start',
        evidenceRefs: ['ev-refund-1'],
      }),
    );
    expect(corrected.toState).toBe('Lost');
    expect(corrected.stateVersion).toBe(6);
    expect(corrected.requiresAttributionRecalculation).toBe(true);
    expect(corrected.supersedesTransitionId).toBe('tr-5');
  });

  it('evaluates advisory configurable pipeline hints without ever mutating canonical state (Part C)', () => {
    const sameHint = evaluateGuidedPipelineHint('Follow-up', 'FollowUp');
    expect(sameHint.canonicalStateMutated).toBe(false);
    expect(sameHint.suggestedTransition).toBeNull();

    const guided = evaluateGuidedPipelineHint('Contacting', 'FollowUp');
    expect(guided.canonicalStateMutated).toBe(false);
    expect(guided.suggestedTransition).toEqual({
      from: 'Contacting',
      to: 'FollowUp',
      allowedByMatrix: true,
      requiredInputs: ['reason', 'expectedStateVersion', 'evidenceRefs'],
    });

    const forbiddenJump = evaluateGuidedPipelineHint('New', 'Won');
    expect(forbiddenJump.canonicalStateMutated).toBe(false);
    expect(forbiddenJump.suggestedTransition?.allowedByMatrix).toBe(false);
  });
});
