import { describe, expect, it } from 'vitest';
import type { LeadId } from '../lead/lead';
import {
  buildCapacityBucketKey,
  evaluateCandidate,
  isLeadStatusEligibleForProposal,
  resolveDistributionPolicy,
  selectDistributionCandidate,
  utcDayKey,
} from './distribution.evaluator';
import {
  DEFAULT_DISTRIBUTION_FEATURE_CONFIG,
  type CandidateRuntimeState,
  type DistributionLeadSnapshot,
  type DistributionPolicy,
} from './distribution.types';

const WS_ID = 'ws-northstar-1';
const LEAD_ID = '11111111-1111-4111-8111-111111111111' as LeadId;
// Wednesday, 2026-11-25 09:30:00Z (dayOfWeek = 3, minuteOfDay = 570)
const EVAL_TIME = new Date('2026-11-25T09:30:00.000Z');
const DAY_KEY = utcDayKey(EVAL_TIME);

function makeLead(overrides: Partial<DistributionLeadSnapshot> = {}): DistributionLeadSnapshot {
  return {
    leadId: LEAD_ID,
    workspaceId: WS_ID,
    status: 'New',
    productId: 'edu-ielts',
    branchId: 'hcm-q1',
    ...overrides,
  };
}

function makePolicy(overrides: Partial<DistributionPolicy> = {}): DistributionPolicy {
  return {
    policyId: 'pol-default',
    workspaceId: WS_ID,
    revision: 1,
    active: true,
    priority: 10,
    overlapResolution: 'fail_closed_conflict',
    capacityScope: 'per_policy',
    fairnessStrategy: 'round_robin',
    dailyCapacityLimit: 5,
    eligibleRoles: ['sales'],
    criteria: {
      productIds: ['edu-ielts'],
      branchIds: ['hcm-q1'],
      allowedDaysOfWeek: [1, 2, 3, 4, 5],
      timeWindowUtc: { startMinuteOfDay: 480, endMinuteOfDay: 1080 },
    },
    candidates: [{ userId: 'user-a' }, { userId: 'user-b' }],
    ...overrides,
  };
}

function makeRuntime(
  userId: string,
  policy: DistributionPolicy,
  overrides: Partial<CandidateRuntimeState> = {},
): CandidateRuntimeState {
  return {
    userId,
    membershipActive: true,
    membershipWorkspaceId: WS_ID,
    baseRole: 'sales',
    bucketKey: buildCapacityBucketKey({
      workspaceId: WS_ID,
      policyId: policy.policyId,
      scope: policy.capacityScope,
      userId,
      dayKey: DAY_KEY,
    }),
    reservedCount: 0,
    lastAssignedAt: null,
    ...overrides,
  };
}

describe('R4.16.4 Distribution domain evaluator (pure)', () => {
  it('defaults feature config to disabled (ADR-007)', () => {
    expect(DEFAULT_DISTRIBUTION_FEATURE_CONFIG.enabled).toBe(false);
    expect(Object.isFrozen(DEFAULT_DISTRIBUTION_FEATURE_CONFIG)).toBe(true);
  });

  it('respects CE-1 read-only status eligibility without mutating Lead state', () => {
    expect(isLeadStatusEligibleForProposal('New')).toBe(true);
    expect(isLeadStatusEligibleForProposal('Unknown')).toBe(true);
    expect(isLeadStatusEligibleForProposal('Accepted')).toBe(false);
    expect(isLeadStatusEligibleForProposal('Contacting')).toBe(false);
    expect(isLeadStatusEligibleForProposal('Won')).toBe(false);
    expect(isLeadStatusEligibleForProposal('Lost')).toBe(false);
  });

  it('filters policy eligibility by product, branch, day-of-week, UTC time window, and workspace', () => {
    const policy = makePolicy();
    expect(resolveDistributionPolicy([policy], makeLead(), EVAL_TIME)).toEqual({
      kind: 'selected',
      policy,
    });
    expect(resolveDistributionPolicy([policy], makeLead({ productId: 'edu-sat' }), EVAL_TIME)).toEqual({
      kind: 'none',
    });
    expect(resolveDistributionPolicy([policy], makeLead({ branchId: 'hn-cg' }), EVAL_TIME)).toEqual({
      kind: 'none',
    });
    // Sunday 2026-11-29 (day 0) excluded
    expect(resolveDistributionPolicy([policy], makeLead(), new Date('2026-11-29T09:30:00.000Z'))).toEqual({
      kind: 'none',
    });
    // 07:59Z (minute 479) outside [480, 1080)
    expect(resolveDistributionPolicy([policy], makeLead(), new Date('2026-11-25T07:59:00.000Z'))).toEqual({
      kind: 'none',
    });
    // Foreign workspace policy never matches
    expect(
      resolveDistributionPolicy([makePolicy({ workspaceId: 'ws-other' })], makeLead(), EVAL_TIME),
    ).toEqual({ kind: 'none' });
  });

  it('fails closed on overlapping policies unless explicit_priority yields a strict winner', () => {
    const p1 = makePolicy({ policyId: 'pol-1', priority: 10, overlapResolution: 'fail_closed_conflict' });
    const p2 = makePolicy({ policyId: 'pol-2', priority: 20, overlapResolution: 'explicit_priority' });
    expect(resolveDistributionPolicy([p1, p2], makeLead(), EVAL_TIME)).toEqual({
      kind: 'conflict',
      policyIds: ['pol-1', 'pol-2'],
    });

    const p3 = makePolicy({ policyId: 'pol-3', priority: 10, overlapResolution: 'explicit_priority' });
    const p4 = makePolicy({ policyId: 'pol-4', priority: 20, overlapResolution: 'explicit_priority' });
    expect(resolveDistributionPolicy([p3, p4], makeLead(), EVAL_TIME)).toEqual({
      kind: 'selected',
      policy: p4,
    });

    const p5 = makePolicy({ policyId: 'pol-5', priority: 20, overlapResolution: 'explicit_priority' });
    expect(resolveDistributionPolicy([p4, p5], makeLead(), EVAL_TIME)).toEqual({
      kind: 'conflict',
      policyIds: ['pol-4', 'pol-5'],
    });
  });

  it('excludes candidates with revoked, missing, foreign-workspace membership, or viewer role (ADR-006)', () => {
    const policy = makePolicy({
      eligibleRoles: ['sales', 'viewer'], // misconfigured viewer must still fail closed
      candidates: [
        { userId: 'revoked-user' },
        { userId: 'missing-user' },
        { userId: 'foreign-user' },
        { userId: 'viewer-user' },
      ],
    });
    const runtime = new Map<string, CandidateRuntimeState>([
      ['revoked-user', makeRuntime('revoked-user', policy, { membershipActive: false })],
      ['foreign-user', makeRuntime('foreign-user', policy, { membershipWorkspaceId: 'ws-other' })],
      ['viewer-user', makeRuntime('viewer-user', policy, { baseRole: 'viewer' })],
    ]);

    const result = selectDistributionCandidate({
      policy,
      lead: makeLead(),
      runtimeByUserId: runtime,
      dayKey: DAY_KEY,
    });
    expect(result.kind).toBe('none_eligible');
    if (result.kind === 'none_eligible') {
      expect(result.evaluations.find((e) => e.userId === 'revoked-user')?.exclusionReasons).toContain('MEMBERSHIP_REVOKED');
      expect(result.evaluations.find((e) => e.userId === 'missing-user')?.exclusionReasons).toContain('MEMBERSHIP_MISSING');
      expect(result.evaluations.find((e) => e.userId === 'foreign-user')?.exclusionReasons).toContain('MEMBERSHIP_WORKSPACE_MISMATCH');
      expect(result.evaluations.find((e) => e.userId === 'viewer-user')?.exclusionReasons).toContain('ROLE_INELIGIBLE');
    }
  });

  it('enforces daily capacity limits and excludes exhausted candidates', () => {
    const policy = makePolicy({
      dailyCapacityLimit: 2,
      candidates: [{ userId: 'user-a' }, { userId: 'user-b', dailyLimitOverride: 3 }],
    });
    const evalFull = evaluateCandidate({
      policy,
      candidate: policy.candidates[0],
      lead: makeLead(),
      runtime: makeRuntime('user-a', policy, { reservedCount: 2 }),
      dayKey: DAY_KEY,
    });
    expect(evalFull.eligible).toBe(false);
    expect(evalFull.exclusionReasons).toContain('CAPACITY_EXHAUSTED');
    expect(evalFull.remainingCapacity).toBe(0);

    const evalOpen = evaluateCandidate({
      policy,
      candidate: policy.candidates[1],
      lead: makeLead(),
      runtime: makeRuntime('user-b', policy, { reservedCount: 2 }),
      dayKey: DAY_KEY,
    });
    expect(evalOpen.eligible).toBe(true);
    expect(evalOpen.remainingCapacity).toBe(1);
  });

  it('selects deterministically across round_robin, lowest_load, weighted, and manager_order strategies', () => {
    const lead = makeLead();

    // 1. round_robin: never-assigned beats older-assigned, tie-breaks by userId
    const rrPolicy = makePolicy({
      fairnessStrategy: 'round_robin',
      candidates: [{ userId: 'user-c' }, { userId: 'user-a' }, { userId: 'user-b' }],
    });
    const rrRuntime = new Map<string, CandidateRuntimeState>([
      ['user-c', makeRuntime('user-c', rrPolicy, { lastAssignedAt: '2026-11-25T08:00:00.000Z' })],
      ['user-a', makeRuntime('user-a', rrPolicy, { lastAssignedAt: '2026-11-25T07:00:00.000Z' })],
      ['user-b', makeRuntime('user-b', rrPolicy, { lastAssignedAt: null })],
    ]);
    const rr = selectDistributionCandidate({ policy: rrPolicy, lead, runtimeByUserId: rrRuntime, dayKey: DAY_KEY });
    expect(rr.kind).toBe('selected');
    if (rr.kind === 'selected') {
      expect(rr.selectedUserId).toBe('user-b');
      expect(rr.disclosure.strategy).toBe('round_robin');
      expect(rr.disclosure.tieBreaker).toBe('user_id_lexicographical');
    }

    // 2. lowest_load
    const llPolicy = makePolicy({ fairnessStrategy: 'lowest_load' });
    const llRuntime = new Map<string, CandidateRuntimeState>([
      ['user-a', makeRuntime('user-a', llPolicy, { activeLoad: 4 })],
      ['user-b', makeRuntime('user-b', llPolicy, { activeLoad: 1 })],
    ]);
    const ll = selectDistributionCandidate({ policy: llPolicy, lead, runtimeByUserId: llRuntime, dayKey: DAY_KEY });
    expect(ll.kind).toBe('selected');
    if (ll.kind === 'selected') expect(ll.selectedUserId).toBe('user-b');

    // 3. weighted (exact ratio: user-b has 2/3 < user-a 1/1)
    const wPolicy = makePolicy({
      fairnessStrategy: 'weighted',
      candidates: [
        { userId: 'user-a', weight: 1 },
        { userId: 'user-b', weight: 3 },
      ],
    });
    const wRuntime = new Map<string, CandidateRuntimeState>([
      ['user-a', makeRuntime('user-a', wPolicy, { reservedCount: 1 })],
      ['user-b', makeRuntime('user-b', wPolicy, { reservedCount: 2 })],
    ]);
    const w = selectDistributionCandidate({ policy: wPolicy, lead, runtimeByUserId: wRuntime, dayKey: DAY_KEY });
    expect(w.kind).toBe('selected');
    if (w.kind === 'selected') expect(w.selectedUserId).toBe('user-b');

    // 4. manager_order
    const moPolicy = makePolicy({
      fairnessStrategy: 'manager_order',
      candidates: [
        { userId: 'user-a', managerOrder: 2 },
        { userId: 'user-b', managerOrder: 1 },
      ],
    });
    const moRuntime = new Map<string, CandidateRuntimeState>([
      ['user-a', makeRuntime('user-a', moPolicy)],
      ['user-b', makeRuntime('user-b', moPolicy)],
    ]);
    const mo = selectDistributionCandidate({ policy: moPolicy, lead, runtimeByUserId: moRuntime, dayKey: DAY_KEY });
    expect(mo.kind).toBe('selected');
    if (mo.kind === 'selected') expect(mo.selectedUserId).toBe('user-b');
  });
});
