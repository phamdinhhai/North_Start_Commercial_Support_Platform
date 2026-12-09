import { describe, it, expect } from 'vitest';
import {
  AttentionDomainError,
  buildLeadScope,
  observeCustomerInbound,
  type ConversationRef,
} from './attention-obligation';
import {
  applyPolicyRevisionToOpenObligation,
  validateIanaTimezone,
  validatePolicySnapshot,
  type AttentionSlaPolicySnapshot,
} from './timezone-policy';
import {
  applyComputedDeadline,
  computeAttentionDeadline,
  resolveLocalWallClock,
} from './working-time';

const WS = 'ws-1';
const CONN = '11111111-1111-4111-8111-111111111111';
const LEAD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const sampleRef: ConversationRef = {
  workspaceId: WS,
  sourceSystem: 'pancake',
  connectionId: CONN,
  pageId: 'page-1',
  nativeConversationId: 'conv-1',
};

function makePolicy(overrides: Partial<AttentionSlaPolicySnapshot> = {}): AttentionSlaPolicySnapshot {
  return {
    snapshotId: 'snap-r1',
    policyId: 'pol-1',
    workspaceId: WS,
    policyRevision: 1,
    enabled: true,
    clockMode: 'workspace_working_time',
    revisionStrategy: 'freeze_snapshot',
    dstAmbiguityPolicy: 'reject_unknown',
    archivePolicy: 'lifecycle_only',
    nextResponseMode: 'none',
    firstResponseTargetSeconds: 1800,
    nextResponseTargetSeconds: null,
    breachWarningRatioPercent: 80,
    ianaTimezone: 'Asia/Ho_Chi_Minh',
    weeklySchedule: {
      1: [{ startMinute: 9 * 60, endMinute: 17 * 60 }],
      2: [{ startMinute: 9 * 60, endMinute: 17 * 60 }],
      3: [{ startMinute: 9 * 60, endMinute: 17 * 60 }],
      4: [{ startMinute: 9 * 60, endMinute: 17 * 60 }],
      5: [{ startMinute: 9 * 60, endMinute: 17 * 60 }],
    },
    holidayOverrides: [],
    ...overrides,
  };
}

describe('domain/attention/timezone-policy & working-time (T4164-02)', () => {
  describe('IANA Timezone Validation & POSIX Sign-Inversion Defense (C-07, ATT-PG-03)', () => {
    it('accepts canonical IANA zones and vetted cross-runtime aliases (Asia/Ho_Chi_Minh, Asia/Saigon, UTC)', () => {
      const vn = validateIanaTimezone('Asia/Ho_Chi_Minh');
      expect(vn.valid).toBe(true);
      if (vn.valid) expect(vn.canonicalTimezone).toBe('Asia/Ho_Chi_Minh');

      const saigon = validateIanaTimezone('Asia/Saigon');
      expect(saigon.valid).toBe(true);
      if (saigon.valid) expect(saigon.canonicalTimezone).toBe('Asia/Ho_Chi_Minh');

      const utc = validateIanaTimezone('UTC');
      expect(utc.valid).toBe(true);
      if (utc.valid) expect(utc.canonicalTimezone).toBe('UTC');

      expect(validateIanaTimezone('America/New_York').valid).toBe(true);
    });

    it('rejects POSIX offset literals, Etc/GMT*, Mars/Olympus, empty/control strings', () => {
      for (const bad of [
        '',
        '   ',
        'Asia/Ho_Chi_Minh\n',
        '+07:00',
        '-05:00',
        'UTC+7',
        'GMT-7',
        'Etc/GMT-7',
        'Etc/GMT+7',
        'Mars/Olympus',
        'Invalid/Zone',
      ]) {
        expect(validateIanaTimezone(bad).valid, `expected ${JSON.stringify(bad)} to be rejected`).toBe(
          false,
        );
      }
    });

    it('validatePolicySnapshot rejects invalid timezone, invalid bounds, and non-lifecycle_only archivePolicy', () => {
      expect(() => validatePolicySnapshot(makePolicy())).not.toThrow();
      expect(() => validatePolicySnapshot(makePolicy({ ianaTimezone: '+07:00' }))).toThrow(
        AttentionDomainError,
      );
      expect(() => validatePolicySnapshot(makePolicy({ firstResponseTargetSeconds: 30 }))).toThrow(
        AttentionDomainError,
      );
      expect(() =>
        validatePolicySnapshot(
          makePolicy({ archivePolicy: 'human_equivalent' as unknown as 'lifecycle_only' }),
        ),
      ).toThrow(AttentionDomainError);
    });

    it('C-07: invalid timezone at runtime evaluation returns UNKNOWN(INVALID_TIMEZONE) without throwing', () => {
      const corruptedPolicy = makePolicy({ ianaTimezone: 'Mars/Olympus' });
      const res = computeAttentionDeadline({
        startInstantIso: '2026-11-27T03:00:00.000Z',
        policy: corruptedPolicy,
      });
      expect(res.deadlineStatus).toBe('UNKNOWN');
      expect(res.unknownReason).toBe('INVALID_TIMEZONE');
      expect(res.dueAt).toBeNull();
    });
  });

  describe('Working-time calendar, outside-hours retention, holidays, overnight shifts (C-05, C-06)', () => {
    it('C-05: outside-hours inbound retains obligation and starts SLA clock at next working instant', () => {
      const ob = observeCustomerInbound({
        existing: null,
        obligationId: 'ob-c05',
        cycleId: 'cyc-1',
        evidence: {
          conversationRef: sampleRef,
          leadScope: buildLeadScope({ effectiveLeadId: LEAD, originLeadId: LEAD }),
          receiptId: 'rcpt-c05',
          envelopeId: 'env-c05',
          speaker: 'customer',
          lifecycle: 'upsert-observed',
          occurredAt: '2026-11-27T11:30:00.000Z',
          sourceSequence: '1',
          isSynthetic: true,
        },
      }).obligation;

      const scheduled = applyComputedDeadline({
        obligation: ob,
        policy: makePolicy(),
        asOfIso: '2026-11-27T11:31:00.000Z',
      });

      expect(scheduled.obligation.lifecycleState).toBe('OPEN_SCHEDULED');
      expect(scheduled.obligation.deadlineStatus).toBe('COMPUTED');
      expect(scheduled.obligation.dueAt).toBe('2026-11-30T02:30:00.000Z');
      expect(scheduled.obligation.breachWarningAt).toBe('2026-11-30T02:24:00.000Z');
    });

    it('respects holiday overrides (full-day closure skips to next open day)', () => {
      const policy = makePolicy({
        holidayOverrides: [{ date: '2026-11-30', intervals: [] }],
      });
      const res = computeAttentionDeadline({
        startInstantIso: '2026-11-27T11:30:00.000Z',
        policy,
      });
      expect(res.deadlineStatus).toBe('COMPUTED');
      expect(res.dueAt).toBe('2026-12-01T02:30:00.000Z');
    });

    it('C-06: overnight interval 22:00-06:00 splits across midnight deterministically', () => {
      const policy = makePolicy({
        ianaTimezone: 'UTC',
        firstResponseTargetSeconds: 3600 * 3,
        weeklySchedule: {
          1: [{ startMinute: 22 * 60, endMinute: 6 * 60 }],
        },
      });
      const res = computeAttentionDeadline({
        startInstantIso: '2026-11-30T23:00:00.000Z',
        policy,
      });
      expect(res.deadlineStatus).toBe('COMPUTED');
      expect(res.dueAt).toBe('2026-12-01T02:00:00.000Z');
    });

    it('caps walk at 366 days and surfaces UNKNOWN(EMPTY_WORKING_SCHEDULE) for empty schedule', () => {
      const emptyPolicy = makePolicy({ weeklySchedule: {} });
      const res = computeAttentionDeadline({
        startInstantIso: '2026-11-27T03:00:00.000Z',
        policy: emptyPolicy,
      });
      expect(res.deadlineStatus).toBe('UNKNOWN');
      expect(res.unknownReason).toBe('EMPTY_WORKING_SCHEDULE');
    });

    it('fails closed to UNKNOWN when policy is null, disabled, or assignee_working_time', () => {
      expect(
        computeAttentionDeadline({ startInstantIso: '2026-11-27T03:00:00.000Z', policy: null })
          .unknownReason,
      ).toBe('POLICY_UNCONFIGURED');

      expect(
        computeAttentionDeadline({
          startInstantIso: '2026-11-27T03:00:00.000Z',
          policy: makePolicy({ enabled: false }),
        }).unknownReason,
      ).toBe('POLICY_DISABLED');

      expect(
        computeAttentionDeadline({
          startInstantIso: '2026-11-27T03:00:00.000Z',
          policy: makePolicy({ clockMode: 'assignee_working_time' }),
        }).unknownReason,
      ).toBe('ASSIGNEE_CLOCK_UNAVAILABLE');
    });

    it('computes elapsed clock mode directly in UTC', () => {
      const res = computeAttentionDeadline({
        startInstantIso: '2026-11-27T10:00:00.000Z',
        policy: makePolicy({ clockMode: 'elapsed', firstResponseTargetSeconds: 600 }),
      });
      expect(res.deadlineStatus).toBe('COMPUTED');
      expect(res.dueAt).toBe('2026-11-27T10:10:00.000Z');
      expect(res.breachWarningAt).toBe('2026-11-27T10:08:00.000Z');
    });
  });

  describe('DST Spring-Forward Gaps & Fall-Back Folds under all ATT-POL-03 modes (C-06)', () => {
    it('detects America/New_York spring-forward gap (2026-03-08 02:30) and honors all 3 ATT-POL-03 policies', () => {
      const gap = resolveLocalWallClock({ year: 2026, month: 3, day: 8 }, 150, 'America/New_York');
      expect(gap.kind).toBe('gap');

      const base = makePolicy({
        ianaTimezone: 'America/New_York',
        firstResponseTargetSeconds: 1800,
        weeklySchedule: {
          7: [{ startMinute: 2 * 60 + 30, endMinute: 5 * 60 }],
        },
      });

      const rejectRes = computeAttentionDeadline({
        startInstantIso: '2026-03-08T06:00:00.000Z',
        policy: { ...base, dstAmbiguityPolicy: 'reject_unknown' },
      });
      expect(rejectRes.deadlineStatus).toBe('UNKNOWN');
      expect(rejectRes.unknownReason).toBe('DST_GAP_AMBIGUOUS');

      const laterRes = computeAttentionDeadline({
        startInstantIso: '2026-03-08T06:00:00.000Z',
        policy: { ...base, dstAmbiguityPolicy: 'later_instant' },
      });
      expect(laterRes.deadlineStatus).toBe('COMPUTED');
      expect(laterRes.dueAt).not.toBeNull();

      const earlierRes = computeAttentionDeadline({
        startInstantIso: '2026-03-08T06:00:00.000Z',
        policy: { ...base, dstAmbiguityPolicy: 'earlier_instant' },
      });
      expect(earlierRes.deadlineStatus).toBe('COMPUTED');
      expect(Date.parse(earlierRes.dueAt!)).toBeLessThanOrEqual(Date.parse(laterRes.dueAt!));
    });

    it('detects America/New_York fall-back fold (2026-11-01 01:30) and honors all 3 ATT-POL-03 policies', () => {
      const fold = resolveLocalWallClock({ year: 2026, month: 11, day: 1 }, 90, 'America/New_York');
      expect(fold.kind).toBe('fold');
      if (fold.kind === 'fold') {
        expect(fold.laterMs - fold.earlierMs).toBe(3600_000);
      }

      const base = makePolicy({
        ianaTimezone: 'America/New_York',
        firstResponseTargetSeconds: 1800,
        weeklySchedule: {
          7: [{ startMinute: 1 * 60 + 30, endMinute: 4 * 60 }],
        },
      });

      const rejectRes = computeAttentionDeadline({
        startInstantIso: '2026-11-01T04:00:00.000Z',
        policy: { ...base, dstAmbiguityPolicy: 'reject_unknown' },
      });
      expect(rejectRes.deadlineStatus).toBe('UNKNOWN');
      expect(rejectRes.unknownReason).toBe('DST_FOLD_AMBIGUOUS');

      const earlierRes = computeAttentionDeadline({
        startInstantIso: '2026-11-01T04:00:00.000Z',
        policy: { ...base, dstAmbiguityPolicy: 'earlier_instant' },
      });
      const laterRes = computeAttentionDeadline({
        startInstantIso: '2026-11-01T04:00:00.000Z',
        policy: { ...base, dstAmbiguityPolicy: 'later_instant' },
      });
      expect(earlierRes.deadlineStatus).toBe('COMPUTED');
      expect(laterRes.deadlineStatus).toBe('COMPUTED');
      expect(Date.parse(laterRes.dueAt!) - Date.parse(earlierRes.dueAt!)).toBe(3600_000);
    });

    it('does not leak DST ambiguity from the prior calendar day into an unrelated start date', () => {
      const policy = makePolicy({
        ianaTimezone: 'America/New_York',
        dstAmbiguityPolicy: 'reject_unknown',
        firstResponseTargetSeconds: 1800,
        weeklySchedule: {
          7: [{ startMinute: 2 * 60 + 30, endMinute: 5 * 60 }], // Sun 02:30 hits spring-forward gap on 2026-03-08
          1: [{ startMinute: 9 * 60, endMinute: 17 * 60 }], // Mon 09:00..17:00 EDT
        },
      });
      // Monday 2026-03-09 10:00 EDT (14:00Z): Sunday 2026-03-08 gap must NOT poison Monday deadline.
      const res = computeAttentionDeadline({
        startInstantIso: '2026-03-09T14:00:00.000Z',
        policy,
      });
      expect(res.deadlineStatus).toBe('COMPUTED');
      expect(res.dueAt).toBe('2026-03-09T14:30:00.000Z');
    });

    it('resolves spring-forward gap earlierMs to targetWallMs - postOffset and handles 01:30-02:30 and 02:30-05:00 explicitly', () => {
      // 2026-03-08 America/New_York: 02:00 EST -> 03:00 EDT at 07:00:00Z (postOffset = -240m).
      const gap = resolveLocalWallClock({ year: 2026, month: 3, day: 8 }, 2 * 60 + 30, 'America/New_York');
      expect(gap.kind).toBe('gap');
      if (gap.kind === 'gap') {
        expect(new Date(gap.laterMs).toISOString()).toBe('2026-03-08T07:00:00.000Z');
        // 02:30 wall clock shifted by postOffset (-4h) => 06:30:00Z (01:30 EST).
        expect(new Date(gap.earlierMs).toISOString()).toBe('2026-03-08T06:30:00.000Z');
      }

      // Case A: 01:30..02:30 on spring-forward day with earlier_instant:
      // 01:30 EST = 06:30Z, 02:30 earlierMs = 06:30Z => interval is empty on Sunday;
      // clock must NOT invent work before 01:30 and must roll forward to Monday 09:00 EDT (13:00Z).
      const policy0130To0230 = makePolicy({
        ianaTimezone: 'America/New_York',
        dstAmbiguityPolicy: 'earlier_instant',
        firstResponseTargetSeconds: 1800,
        weeklySchedule: {
          7: [{ startMinute: 1 * 60 + 30, endMinute: 2 * 60 + 30 }],
          1: [{ startMinute: 9 * 60, endMinute: 17 * 60 }],
        },
      });
      const resA = computeAttentionDeadline({
        startInstantIso: '2026-03-08T06:00:00.000Z', // 01:00 EST
        policy: policy0130To0230,
      });
      expect(resA.deadlineStatus).toBe('COMPUTED');
      expect(resA.effectiveStartAt).toBe('2026-03-09T13:00:00.000Z');
      expect(resA.dueAt).toBe('2026-03-09T13:30:00.000Z');

      // Case B: 02:30..05:00 on spring-forward day:
      // earlier_instant => [06:30Z, 09:00Z) -> 30m SLA starts at 06:30Z, due at 07:00Z.
      // later_instant   => [07:00Z, 09:00Z) -> 30m SLA starts at 07:00Z, due at 07:30Z.
      const policy0230To0500 = makePolicy({
        ianaTimezone: 'America/New_York',
        firstResponseTargetSeconds: 1800,
        weeklySchedule: {
          7: [{ startMinute: 2 * 60 + 30, endMinute: 5 * 60 }],
        },
      });
      const resBEarlier = computeAttentionDeadline({
        startInstantIso: '2026-03-08T06:00:00.000Z',
        policy: { ...policy0230To0500, dstAmbiguityPolicy: 'earlier_instant' },
      });
      expect(resBEarlier.deadlineStatus).toBe('COMPUTED');
      expect(resBEarlier.effectiveStartAt).toBe('2026-03-08T06:30:00.000Z');
      expect(resBEarlier.dueAt).toBe('2026-03-08T07:00:00.000Z');

      const resBLater = computeAttentionDeadline({
        startInstantIso: '2026-03-08T06:00:00.000Z',
        policy: { ...policy0230To0500, dstAmbiguityPolicy: 'later_instant' },
      });
      expect(resBLater.deadlineStatus).toBe('COMPUTED');
      expect(resBLater.effectiveStartAt).toBe('2026-03-08T07:00:00.000Z');
      expect(resBLater.dueAt).toBe('2026-03-08T07:30:00.000Z');
    });
  });

  describe('Policy Revision Handling on Open Cycles (C-08, ATT-05, ATT-POL-02)', () => {
    it('handles freeze_snapshot, recompute_in_place, and conflict_manual_review on the same obligation row', () => {
      const ob = applyComputedDeadline({
        obligation: observeCustomerInbound({
          existing: null,
          obligationId: 'ob-c08',
          cycleId: 'cyc-1',
          evidence: {
            conversationRef: sampleRef,
            leadScope: buildLeadScope({ effectiveLeadId: LEAD, originLeadId: LEAD }),
            receiptId: 'rcpt-1',
            envelopeId: 'env-1',
            speaker: 'customer',
            lifecycle: 'upsert-observed',
            occurredAt: '2026-11-27T03:00:00.000Z',
            sourceSequence: '1',
            isSynthetic: true,
          },
        }).obligation,
        policy: makePolicy({ snapshotId: 'snap-r1', policyRevision: 1 }),
        asOfIso: '2026-11-27T03:01:00.000Z',
      }).obligation;

      const frozen = applyPolicyRevisionToOpenObligation({
        obligation: ob,
        nextPolicy: makePolicy({
          snapshotId: 'snap-r2',
          policyRevision: 2,
          revisionStrategy: 'freeze_snapshot',
        }),
        actorId: 'admin-1',
      });
      expect(frozen.obligation.obligationId).toBe(ob.obligationId);
      expect(frozen.obligation.policyRevision).toBe(1);
      expect(frozen.obligation.dueAt).toBe(ob.dueAt);
      expect(frozen.recomputeRequired).toBe(false);

      const recompute = applyPolicyRevisionToOpenObligation({
        obligation: ob,
        nextPolicy: makePolicy({
          snapshotId: 'snap-r2',
          policyRevision: 2,
          revisionStrategy: 'recompute_in_place',
        }),
        actorId: 'admin-1',
      });
      expect(recompute.obligation.obligationId).toBe(ob.obligationId);
      expect(recompute.obligation.policyRevision).toBe(2);
      expect(recompute.obligation.policySnapshotId).toBe('snap-r2');
      expect(recompute.obligation.revision).toBe(ob.revision + 1);
      expect(recompute.recomputeRequired).toBe(true);

      const conflict = applyPolicyRevisionToOpenObligation({
        obligation: ob,
        nextPolicy: makePolicy({
          snapshotId: 'snap-r2',
          policyRevision: 2,
          revisionStrategy: 'conflict_manual_review',
        }),
        actorId: 'admin-1',
      });
      expect(conflict.obligation.obligationId).toBe(ob.obligationId);
      expect(conflict.obligation.lifecycleState).toBe('UNKNOWN');
      expect(conflict.obligation.deadlineStatus).toBe('UNKNOWN');
      expect(conflict.obligation.deadlineUnknownReason).toBe('POLICY_REVISION_CONFLICT');
    });
  });

  describe('Exact breachWarningElapsedSeconds threshold (§13)', () => {
    it('takes authoritative precedence over integer breachWarningRatioPercent with zero drift (600s on 900s SLA) and validates bounds', () => {
      const exactPolicy = makePolicy({
        firstResponseTargetSeconds: 900,
        breachWarningRatioPercent: 66,
        breachWarningElapsedSeconds: 600,
        clockMode: 'elapsed',
      });
      expect(() => validatePolicySnapshot(exactPolicy)).not.toThrow();
      const computed = computeAttentionDeadline({
        startInstantIso: '2026-12-08T02:00:00.000Z',
        policy: exactPolicy,
      });
      expect(computed.dueAt).toBe('2026-12-08T02:15:00.000Z');
      expect(computed.breachWarningAt).toBe('2026-12-08T02:10:00.000Z');

      for (const bad of [0, -1, 900, 901, 599.5]) {
        expect(() => validatePolicySnapshot(makePolicy({ firstResponseTargetSeconds: 900, breachWarningElapsedSeconds: bad }))).toThrow();
      }
    });
  });
});
