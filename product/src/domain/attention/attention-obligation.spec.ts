import { describe, it, expect } from 'vitest';
import {
  AttentionDomainError,
  assertNoCe1CommercialStateMutation,
  buildLeadScope,
  observeCustomerInbound,
  observeHumanResponse,
  serializeConversationRef,
  type ConversationRef,
  type VerifiedReceiptEvidence,
} from './attention-obligation';

const WS = 'ws-1';
const CONN_A = '11111111-1111-4111-8111-111111111111';
const CONN_B = '22222222-2222-4222-8222-222222222222';
const LEAD_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LEAD_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const refA: ConversationRef = {
  workspaceId: WS,
  sourceSystem: 'pancake',
  connectionId: CONN_A,
  pageId: 'page-1',
  nativeConversationId: 'conv-n7',
};

const refB: ConversationRef = {
  workspaceId: WS,
  sourceSystem: 'pancake',
  connectionId: CONN_B,
  pageId: 'page-1',
  nativeConversationId: 'conv-n7',
};

const scopeL1 = buildLeadScope({ effectiveLeadId: LEAD_1, originLeadId: LEAD_1 });
const scopeL2 = buildLeadScope({ effectiveLeadId: LEAD_2, originLeadId: LEAD_2 });

function makeEvidence(overrides: Partial<VerifiedReceiptEvidence> = {}): VerifiedReceiptEvidence {
  return {
    conversationRef: refA,
    leadScope: scopeL1,
    receiptId: 'rcpt-1',
    envelopeId: 'env-1',
    speaker: 'customer',
    lifecycle: 'upsert-observed',
    occurredAt: '2026-11-27T10:00:00.000Z',
    sourceSequence: '100',
    isSynthetic: true,
    ...overrides,
  };
}

describe('domain/attention/attention-obligation (T4164-01)', () => {
  describe('Canonical identity & scope separation (I-01, I-07, C-01, C-02)', () => {
    it('C-01: same nativeConversationId across two connections yields distinct ConversationRef keys', () => {
      const k1 = serializeConversationRef(refA);
      const k2 = serializeConversationRef(refB);
      expect(k1).not.toBe(k2);
      expect(k1).toBe(JSON.stringify([WS, CONN_A, 'pancake', 'page-1', 'conv-n7']));
    });

    it('same nativeConversationId across two pageIds yields distinct ConversationRef keys', () => {
      const k1 = serializeConversationRef(refA);
      const k2 = serializeConversationRef({ ...refA, pageId: 'page-2' });
      expect(k1).not.toBe(k2);
    });

    it('buildLeadScope separates typed lead:<uuid> from unlinked:conversation and validates UUIDs', () => {
      expect(scopeL1.kind).toBe('lead');
      expect(scopeL1.key).toBe(`lead:${LEAD_1}`);
      const unlinked = buildLeadScope({ effectiveLeadId: null, originLeadId: LEAD_1 });
      expect(unlinked.kind).toBe('unlinked_conversation');
      expect(unlinked.key).toBe('unlinked:conversation');
      expect(() => buildLeadScope({ effectiveLeadId: 'conv-n7', originLeadId: null })).toThrow(
        AttentionDomainError,
      );
    });

    it('C-02: closing Lead L1 does not affect or accept evidence scoped to Lead L2', () => {
      const ob1 = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ leadScope: scopeL1 }),
      }).obligation;
      const ob2 = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-2',
        cycleId: 'cyc-2',
        evidence: makeEvidence({ leadScope: scopeL2, receiptId: 'rcpt-2' }),
      }).obligation;

      const closedL1 = observeHumanResponse({
        obligation: ob1,
        evidence: makeEvidence({
          leadScope: scopeL1,
          speaker: 'staff',
          receiptId: 'rcpt-staff-1',
          occurredAt: '2026-11-27T10:05:00.000Z',
          sourceSequence: '101',
        }),
        actorId: 'user-sales-1',
      }).obligation;

      expect(closedL1.lifecycleState).toBe('CLOSED_HUMAN');
      expect(ob2.lifecycleState).toBe('OPEN_UNSCHEDULED');
      expect(ob2.lastHumanCloseAt).toBeNull();

      // Staff receipt scoped to L1 cannot close L2.
      expect(() =>
        observeHumanResponse({
          obligation: ob2,
          evidence: makeEvidence({
            leadScope: scopeL1,
            speaker: 'staff',
            receiptId: 'rcpt-staff-1',
            occurredAt: '2026-11-27T10:05:00.000Z',
          }),
          actorId: 'user-sales-1',
        }),
      ).toThrowError(/does not match obligation/);
    });
  });

  describe('OPEN CE-1 fail-closed seam (ADR-001)', () => {
    it('forbids any attempt to bridge Attention transitions into Lead commercial status mutations', () => {
      expect(() => assertNoCe1CommercialStateMutation(undefined)).not.toThrow();
      expect(() => assertNoCe1CommercialStateMutation(null)).not.toThrow();
      expect(() => assertNoCe1CommercialStateMutation('Contacting')).toThrow(AttentionDomainError);
      try {
        assertNoCe1CommercialStateMutation('Won');
      } catch (err) {
        expect((err as AttentionDomainError).code).toBe('CE1_TRANSITION_FORBIDDEN');
      }
    });
  });

  describe('Monotonic watermarks & out-of-order chronology (ATT-02, ATT-PG-02)', () => {
    it('Rule 1: delayed inbound older than lastHumanCloseAt is audited as stale without reopening', () => {
      const opened = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: '2026-11-27T10:00:00.000Z' }),
      }).obligation;

      const closed = observeHumanResponse({
        obligation: opened,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-staff',
          occurredAt: '2026-11-27T10:10:00.000Z',
          sourceSequence: '102',
        }),
        actorId: 'sales-1',
      }).obligation;

      const stale = observeCustomerInbound({
        existing: closed,
        obligationId: 'ob-1',
        cycleId: 'cyc-ignored',
        evidence: makeEvidence({
          receiptId: 'rcpt-late',
          occurredAt: '2026-11-27T09:00:00.000Z',
          sourceSequence: '90',
        }),
      });

      expect(stale.obligation.lifecycleState).toBe('CLOSED_HUMAN');
      expect(stale.obligation.lastHumanCloseAt).toBe('2026-11-27T10:10:00.000Z');
      expect(stale.obligation.revision).toBe(closed.revision + 1);
      expect(stale.events[0].staleRelativeToWatermark).toBe(true);
      expect(stale.requiresDeadlineRecompute).toBe(false);
    });

    it('Rule 2: delayed earlier inbound within open cycle pulls earliestUnansweredAt earlier and flags recompute', () => {
      const first = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: '2026-11-27T11:00:00.000Z', sourceSequence: '200' }),
      }).obligation;

      const earlier = observeCustomerInbound({
        existing: first,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence({
          receiptId: 'rcpt-earlier',
          occurredAt: '2026-11-27T10:15:00.000Z',
          sourceSequence: '150',
        }),
      });

      expect(earlier.obligation.earliestUnansweredAt).toBe('2026-11-27T10:15:00.000Z');
      expect(earlier.obligation.latestTrustedInboundAt).toBe('2026-11-27T11:00:00.000Z');
      expect(earlier.requiresDeadlineRecompute).toBe(true);
    });

    it('Rule 3: delayed human reply (10:30) advances watermark monotonically but cannot close newer inbound (11:00)', () => {
      const opened = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: '2026-11-27T11:00:00.000Z', sourceSequence: '200' }),
      }).obligation;

      // Passive observation mode: advances watermark to 10:30, keeps obligation OPEN.
      const delayed = observeHumanResponse({
        obligation: opened,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-staff-1030',
          occurredAt: '2026-11-27T10:30:00.000Z',
          sourceSequence: '180',
        }),
        actorId: 'sales-1',
      });

      expect(delayed.obligation.lifecycleState).toBe('OPEN_UNSCHEDULED');
      expect(delayed.obligation.lastHumanCloseAt).toBe('2026-11-27T10:30:00.000Z');
      expect(delayed.obligation.earliestUnansweredAt).toBe('2026-11-27T11:00:00.000Z');
      expect(delayed.requiresDeadlineRecompute).toBe(true);

      // Even older reply (10:15) never regresses lastHumanCloseAt below 10:30.
      const olderReply = observeHumanResponse({
        obligation: delayed.obligation,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-staff-1015',
          occurredAt: '2026-11-27T10:15:00.000Z',
          sourceSequence: '160',
        }),
        actorId: 'sales-1',
      });
      expect(olderReply.obligation.lastHumanCloseAt).toBe('2026-11-27T10:30:00.000Z');
      expect(olderReply.events[0].staleRelativeToWatermark).toBe(true);

      // Explicit close command rejects stale reply with STALE_EVENT.
      expect(() =>
        observeHumanResponse({
          obligation: opened,
          evidence: makeEvidence({
            speaker: 'staff',
            receiptId: 'rcpt-staff-1030',
            occurredAt: '2026-11-27T10:30:00.000Z',
          }),
          actorId: 'sales-1',
          requireClosure: true,
        }),
      ).toThrowError(AttentionDomainError);
    });

    it('Rule 4: equal timestamp without deterministic sequence transitions to UNKNOWN; with higher sequence closes cleanly', () => {
      const opened = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: '2026-11-27T10:00:00.000Z', sourceSequence: null }),
      }).obligation;

      const tieUnknown = observeHumanResponse({
        obligation: opened,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-tie',
          occurredAt: '2026-11-27T10:00:00.000Z',
          sourceSequence: null,
        }),
        actorId: 'sales-1',
      });
      expect(tieUnknown.obligation.lifecycleState).toBe('UNKNOWN');
      expect(tieUnknown.obligation.chronologyStatus).toBe('UNKNOWN');
      expect(tieUnknown.obligation.deadlineUnknownReason).toBe('CHRONOLOGY_UNKNOWN');

      // With deterministic numeric sequence 101 > 100, equal timestamp closes cleanly.
      const openedWithSeq = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-2',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: '2026-11-27T10:00:00.000Z', sourceSequence: '100' }),
      }).obligation;

      const tieOrdered = observeHumanResponse({
        obligation: openedWithSeq,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-tie-seq',
          occurredAt: '2026-11-27T10:00:00.000Z',
          sourceSequence: '101',
        }),
        actorId: 'sales-1',
      });
      expect(tieOrdered.obligation.lifecycleState).toBe('CLOSED_HUMAN');
      expect(tieOrdered.obligation.chronologyStatus).toBe('ORDERED');
    });

    it('I-08 / I-12: null occurredAt inbound opens obligation with OCCURRED_AT_UNKNOWN (never fabricates time)', () => {
      const opened = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-null-ts',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: null }),
      });

      expect(opened.obligation.lifecycleState).toBe('OPEN_UNSCHEDULED');
      expect(opened.obligation.chronologyStatus).toBe('UNKNOWN');
      expect(opened.obligation.earliestUnansweredAt).toBeNull();
      expect(opened.obligation.deadlineStatus).toBe('UNKNOWN');
      expect(opened.obligation.deadlineUnknownReason).toBe('OCCURRED_AT_UNKNOWN');
      expect(opened.requiresDeadlineRecompute).toBe(false);

      // Explicit human closure with null occurredAt cannot prove ordering.
      expect(() =>
        observeHumanResponse({
          obligation: opened.obligation,
          evidence: makeEvidence({ speaker: 'staff', occurredAt: null }),
          actorId: 'sales-1',
          requireClosure: true,
        }),
      ).toThrowError(/occurredAt is null/);

      // Passive staff receipt with null occurredAt does not throw/rollback:
      // records HumanResponseObserved, never closes or fabricates watermark, and surfaces UNKNOWN (I-08/I-12).
      const passiveNullStaff = observeHumanResponse({
        obligation: opened.obligation,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-staff-null-ts',
          occurredAt: null,
        }),
        actorId: null,
        requireClosure: false,
      });
      expect(passiveNullStaff.obligation.lifecycleState).toBe('UNKNOWN');
      expect(passiveNullStaff.obligation.chronologyStatus).toBe('UNKNOWN');
      expect(passiveNullStaff.obligation.deadlineStatus).toBe('UNKNOWN');
      expect(passiveNullStaff.obligation.deadlineUnknownReason).toBe('OCCURRED_AT_UNKNOWN');
      expect(passiveNullStaff.obligation.lastHumanCloseAt).toBeNull();
      expect(passiveNullStaff.obligation.revision).toBe(opened.obligation.revision + 1);
      expect(passiveNullStaff.events[0]).toMatchObject({
        eventKind: 'HumanResponseObserved',
        occurredAt: null,
        actorAuthority: 'verified_staff_receipt',
        actorId: null,
        reasonCode: 'OCCURRED_AT_UNKNOWN_NON_CLOSING',
        staleRelativeToWatermark: false,
      });
      expect(passiveNullStaff.requiresDeadlineRecompute).toBe(false);
    });
  });
});
