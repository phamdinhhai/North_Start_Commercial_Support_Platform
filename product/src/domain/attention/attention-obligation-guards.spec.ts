import { describe, it, expect } from 'vitest';
import {
  AttentionDomainError,
  archiveAttentionObligation,
  buildLeadScope,
  evaluateEffectiveLifecycleState,
  isActiveAttentionState,
  isCalendarValidIsoInstant,
  observeBotResponse,
  observeCustomerInbound,
  observeHumanResponse,
  parseStrictIsoInstantMs,
  reopenAttentionObligation,
  type AttentionObligation,
  type ConversationRef,
  type VerifiedReceiptEvidence,
} from './attention-obligation';

const WS = 'ws-1';
const CONN_A = '11111111-1111-4111-8111-111111111111';
const LEAD_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const refA: ConversationRef = {
  workspaceId: WS,
  sourceSystem: 'pancake',
  connectionId: CONN_A,
  pageId: 'page-1',
  nativeConversationId: 'conv-n7',
};

const scopeL1 = buildLeadScope({ effectiveLeadId: LEAD_1, originLeadId: LEAD_1 });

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

describe('domain/attention/attention-obligation — non-closure & chronology guards', () => {
  describe('Non-closure guardrails & evidence trust (I-03, ATT-01, C-03, C-10)', () => {
    it('C-03: customer receipt or deletion-labelled receipt cannot close an obligation', () => {
      const opened = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence(),
      }).obligation;

      expect(() =>
        observeHumanResponse({
          obligation: opened,
          evidence: makeEvidence({ speaker: 'customer' }),
          actorId: 'sales-1',
        }),
      ).toThrow(AttentionDomainError);

      expect(() =>
        observeHumanResponse({
          obligation: opened,
          evidence: makeEvidence({ speaker: 'staff', lifecycle: 'deletion-labelled' }),
          actorId: 'sales-1',
        }),
      ).toThrow(AttentionDomainError);
    });

    it('C-10: bot reply never closes obligation or advances lastHumanCloseAt', () => {
      const opened = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence(),
      }).obligation;

      const afterBot = observeBotResponse({
        obligation: opened,
        evidence: makeEvidence({
          speaker: 'bot',
          receiptId: 'rcpt-bot',
          occurredAt: '2026-11-27T10:02:00.000Z',
        }),
      });

      expect(afterBot.obligation.lifecycleState).toBe('OPEN_UNSCHEDULED');
      expect(afterBot.obligation.lastHumanCloseAt).toBeNull();
      expect(afterBot.events[0].eventKind).toBe('BotResponseObserved');
      expect(afterBot.events[0].actorAuthority).toBe('verified_bot_receipt');
    });

    it('C-10: archive sets CLOSED_ARCHIVED without advancing lastHumanCloseAt, and reopen restores visibility', () => {
      const opened = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence(),
      }).obligation;

      const archived = archiveAttentionObligation({
        obligation: opened,
        actorId: 'sales-1',
        reason: 'spam_thread',
      });

      expect(archived.obligation.lifecycleState).toBe('CLOSED_ARCHIVED');
      expect(archived.obligation.lastHumanCloseAt).toBeNull();
      expect(isActiveAttentionState(archived.obligation.lifecycleState)).toBe(false);
      expect(archived.events[0].eventKind).toBe('ArchiveRequested');

      const reopened = reopenAttentionObligation({
        obligation: archived.obligation,
        actorId: 'sales-1',
        reason: 'customer_reengaged',
      });
      expect(reopened.obligation.lifecycleState).toBe('OPEN_UNSCHEDULED');
      expect(reopened.obligation.lastHumanCloseAt).toBeNull();
      expect(reopened.events[0].eventKind).toBe('CycleReopened');
    });

    it('new customer inbound after CLOSED_HUMAN increments cycleNo while preserving monotonic lastHumanCloseAt', () => {
      const ob1 = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-1',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: '2026-11-27T10:00:00.000Z' }),
      }).obligation;
      const closed = observeHumanResponse({
        obligation: ob1,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-staff',
          occurredAt: '2026-11-27T10:05:00.000Z',
        }),
        actorId: 'sales-1',
      }).obligation;
      const reopened = observeCustomerInbound({
        existing: closed,
        obligationId: 'ob-1',
        cycleId: 'cyc-2',
        evidence: makeEvidence({
          receiptId: 'rcpt-3',
          occurredAt: '2026-11-27T10:30:00.000Z',
        }),
      });

      expect(reopened.obligation.cycleNo).toBe(2);
      expect(reopened.obligation.cycleId).toBe('cyc-2');
      expect(reopened.obligation.lifecycleState).toBe('OPEN_UNSCHEDULED');
      expect(reopened.obligation.lastHumanCloseAt).toBe('2026-11-27T10:05:00.000Z');
      expect(reopened.obligation.earliestUnansweredAt).toBe('2026-11-27T10:30:00.000Z');
      expect(reopened.requiresDeadlineRecompute).toBe(true);
    });

    it('evaluateEffectiveLifecycleState derives BREACHING deterministically when asOf >= dueAt', () => {
      const scheduled: AttentionObligation = {
        ...observeCustomerInbound({
          existing: null,
          obligationId: 'ob-1',
          cycleId: 'cyc-1',
          evidence: makeEvidence(),
        }).obligation,
        lifecycleState: 'OPEN_SCHEDULED',
        deadlineStatus: 'COMPUTED',
        dueAt: '2026-11-27T10:30:00.000Z',
        breachWarningAt: '2026-11-27T10:24:00.000Z',
        deadlineUnknownReason: null,
      };

      expect(evaluateEffectiveLifecycleState(scheduled, '2026-11-27T10:29:59.000Z')).toBe(
        'OPEN_SCHEDULED',
      );
      expect(evaluateEffectiveLifecycleState(scheduled, '2026-11-27T10:30:00.000Z')).toBe(
        'BREACHING',
      );
    });

    it('fails closed on explicit AND passive observeHumanResponse when chronologyStatus is UNKNOWN or latestTrustedInboundAt is unknown', () => {
      const unknownInbound = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-unknown-inbound',
        cycleId: 'cyc-1',
        evidence: makeEvidence({ occurredAt: null }),
      }).obligation;
      expect(unknownInbound.latestTrustedInboundAt).toBeNull();
      expect(unknownInbound.chronologyStatus).toBe('UNKNOWN');
      expect(unknownInbound.deadlineUnknownReason).toBe('OCCURRED_AT_UNKNOWN');

      // Explicit closure throws CHRONOLOGY_UNKNOWN.
      expect(() =>
        observeHumanResponse({
          obligation: unknownInbound,
          evidence: makeEvidence({
            speaker: 'staff',
            receiptId: 'rcpt-staff-1',
            occurredAt: '2026-11-27T10:05:00.000Z',
          }),
          actorId: 'sales-1',
          requireClosure: true,
        }),
      ).toThrowError(/CHRONOLOGY_UNKNOWN|inbound chronology is UNKNOWN/i);

      // Passive observation does NOT close: keeps UNKNOWN chronology/lifecycle, records event, advances watermark.
      const passiveNullInbound = observeHumanResponse({
        obligation: unknownInbound,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-staff-passive-1',
          occurredAt: '2026-11-27T10:05:00.000Z',
        }),
        actorId: 'admin-1',
        requireClosure: false,
      });
      expect(passiveNullInbound.obligation.lifecycleState).toBe('UNKNOWN');
      expect(passiveNullInbound.obligation.chronologyStatus).toBe('UNKNOWN');
      expect(passiveNullInbound.obligation.deadlineStatus).toBe('UNKNOWN');
      expect(passiveNullInbound.obligation.deadlineUnknownReason).toBe('OCCURRED_AT_UNKNOWN');
      expect(passiveNullInbound.obligation.lastHumanCloseAt).toBe('2026-11-27T10:05:00.000Z');
      expect(passiveNullInbound.events[0].reasonCode).toBe('CHRONOLOGY_UNKNOWN_NON_CLOSING');
      expect(passiveNullInbound.requiresDeadlineRecompute).toBe(false);

      // Even when latestTrustedInboundAt is non-null, chronologyStatus === 'UNKNOWN' must fail closed passively too.
      const chronologyUnknownWithTs: AttentionObligation = {
        ...unknownInbound,
        latestTrustedInboundAt: '2026-11-27T10:00:00.000Z',
        chronologyStatus: 'UNKNOWN',
        deadlineUnknownReason: 'CHRONOLOGY_UNKNOWN',
      };
      const passiveChronologyUnknown = observeHumanResponse({
        obligation: chronologyUnknownWithTs,
        evidence: makeEvidence({
          speaker: 'staff',
          receiptId: 'rcpt-staff-passive-2',
          occurredAt: '2026-11-27T10:05:00.000Z',
        }),
        actorId: 'admin-1',
        requireClosure: false,
      });
      expect(passiveChronologyUnknown.obligation.lifecycleState).toBe('UNKNOWN');
      expect(passiveChronologyUnknown.obligation.chronologyStatus).toBe('UNKNOWN');
      expect(passiveChronologyUnknown.obligation.deadlineUnknownReason).toBe('CHRONOLOGY_UNKNOWN');

      // Explicit closure on chronologyStatus === 'UNKNOWN' also throws CHRONOLOGY_UNKNOWN.
      expect(() =>
        observeHumanResponse({
          obligation: chronologyUnknownWithTs,
          evidence: makeEvidence({
            speaker: 'staff',
            receiptId: 'rcpt-staff-explicit-2',
            occurredAt: '2026-11-27T10:05:00.000Z',
          }),
          actorId: 'sales-1',
          requireClosure: true,
        }),
      ).toThrowError(/inbound chronology is UNKNOWN/i);
    });

    it('rejects calendar-invalid ISO dates such as 2026-02-30 and 2026-04-31', () => {
      expect(isCalendarValidIsoInstant('2026-02-28T10:00:00Z')).toBe(true);
      expect(isCalendarValidIsoInstant('2024-02-29T10:00:00Z')).toBe(true);
      expect(isCalendarValidIsoInstant('2026-02-29T10:00:00Z')).toBe(false);
      expect(isCalendarValidIsoInstant('2026-02-30T10:00:00Z')).toBe(false);
      expect(isCalendarValidIsoInstant('2026-04-31T10:00:00Z')).toBe(false);
      expect(isCalendarValidIsoInstant('2026-11-27T25:00:00Z')).toBe(false);
      expect(() => parseStrictIsoInstantMs('2026-02-30T10:00:00Z')).toThrow(AttentionDomainError);
    });
  });
});
