import { describe, expect, it } from 'vitest';
import type { LeadId } from '../lead/lead';
import type { DistributionPolicy } from './distribution.types';
import { policyMatchesLead, resolveDistributionPolicy } from './distribution.evaluator';
import {
  hasValidPolicyCandidateIds,
  hasValidPolicyCriteriaRoutingIds,
  hasValidPolicyRoutingAndCandidateIds,
  normalizePersistedPolicyJsonb,
  normalizePolicyCandidateEntry,
  normalizePolicyCandidateIds,
  normalizePolicyCriteriaRoutingIds,
} from './distribution-identifiers';

const WS = 'ws-dist-domain-hardening';
const LEAD_ID = '11111111-1111-4111-8111-111111111111' as LeadId;
const EVAL_AT = new Date('2026-11-30T10:00:00.000Z'); // Monday (1), minute 600

function makeBasePolicy(overrides: Partial<DistributionPolicy> = {}): DistributionPolicy {
  return {
    policyId: 'pol-domain-1',
    workspaceId: WS,
    revision: 1,
    active: true,
    priority: 10,
    overlapResolution: 'fail_closed_conflict',
    capacityScope: 'per_policy',
    fairnessStrategy: 'round_robin',
    dailyCapacityLimit: 3,
    eligibleRoles: ['sales'],
    criteria: { productIds: ['prod-A'], branchIds: ['HCM-Q1'] },
    candidates: [{ userId: 'sales-1' }],
    ...overrides,
  };
}

describe('Distribution domain identifier & JSONB policy hardening', () => {
  it('rejects array-as-object criteria, malformed allowedDaysOfWeek/timeWindowUtc, and non-object candidates', () => {
    expect(hasValidPolicyCriteriaRoutingIds(null)).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds(undefined)).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds([])).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds(['prod-A'])).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds('criteria')).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ productIds: null })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ branchIds: 'HCM-Q1' })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ allowedDaysOfWeek: 'mon' })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ allowedDaysOfWeek: [7] })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ allowedDaysOfWeek: [-1] })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ allowedDaysOfWeek: [1.5] })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ timeWindowUtc: null })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ timeWindowUtc: [] })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ timeWindowUtc: { startMinuteOfDay: 600, endMinuteOfDay: 600 } })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ timeWindowUtc: { startMinuteOfDay: -1, endMinuteOfDay: 100 } })).toBe(false);
    expect(hasValidPolicyCriteriaRoutingIds({ timeWindowUtc: { startMinuteOfDay: 0, endMinuteOfDay: 1441 } })).toBe(false);

    expect(
      hasValidPolicyCriteriaRoutingIds({
        productIds: ['  prod-A  '],
        branchIds: ['  HCM-Q1  '],
        allowedDaysOfWeek: [1, 3, 5],
        timeWindowUtc: { startMinuteOfDay: 480, endMinuteOfDay: 1080 },
      }),
    ).toBe(true);

    expect(hasValidPolicyCandidateIds(null)).toBe(false);
    expect(hasValidPolicyCandidateIds({})).toBe(false);
    expect(hasValidPolicyCandidateIds([null])).toBe(false);
    expect(hasValidPolicyCandidateIds([[]])).toBe(false);
    expect(hasValidPolicyCandidateIds(['sales-1'])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', productIds: null }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', branchIds: 'HCM-Q1' }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', weight: 0 }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', weight: 1.5 }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', weight: '2' }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', weight: null }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', managerOrder: 1.5 }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', managerOrder: Number.NaN }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', managerOrder: '1' }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', dailyLimitOverride: 0 }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', dailyLimitOverride: -1 }])).toBe(false);
    expect(hasValidPolicyCandidateIds([{ userId: 'sales-1', dailyLimitOverride: '5' }])).toBe(false);
    expect(
      hasValidPolicyCandidateIds([
        { userId: 'sales-1', weight: 2, managerOrder: 0, dailyLimitOverride: 5 },
        { userId: 'sales-2', managerOrder: -1 },
      ]),
    ).toBe(true);

    expect(hasValidPolicyRoutingAndCandidateIds(null)).toBe(false);
    expect(hasValidPolicyRoutingAndCandidateIds([])).toBe(false);
    expect(hasValidPolicyRoutingAndCandidateIds({ criteria: [], candidates: [] })).toBe(false);
  });

  it('normalizes malformed legacy JSONB inner shapes fail-closed without throwing TypeError', () => {
    const malformedPayloads: Array<{ criteria: unknown; candidates: unknown }> = [
      { criteria: null, candidates: [{ userId: 'sales-1' }] },
      { criteria: [], candidates: [{ userId: 'sales-1' }] },
      { criteria: { productIds: null }, candidates: [{ userId: 'sales-1' }] },
      { criteria: { productIds: 'prod-1' }, candidates: [{ userId: 'sales-1' }] },
      { criteria: { branchIds: 42 }, candidates: [{ userId: 'sales-1' }] },
      { criteria: { allowedDaysOfWeek: 'monday' }, candidates: [{ userId: 'sales-1' }] },
      { criteria: { timeWindowUtc: [] }, candidates: [{ userId: 'sales-1' }] },
      { criteria: {}, candidates: null },
      { criteria: {}, candidates: { userId: 'sales-1' } },
      { criteria: {}, candidates: [null] },
      { criteria: {}, candidates: [[]] },
      { criteria: {}, candidates: [{ userId: 'sales-1', productIds: null }] },
      { criteria: {}, candidates: [{ userId: 'sales-1', branchIds: 'HCM-Q1' }] },
      { criteria: {}, candidates: [{ userId: 'sales-1', weight: '2' }] },
      { criteria: {}, candidates: [{ userId: 'sales-1', managerOrder: 1.5 }] },
      { criteria: {}, candidates: [{ userId: 'sales-1', dailyLimitOverride: 0 }] },
      { criteria: {}, candidates: [{ userId: '   ' }] },
    ];

    for (const payload of malformedPayloads) {
      expect(() => normalizePolicyCriteriaRoutingIds(payload.criteria)).not.toThrow();
      if (Array.isArray(payload.candidates)) {
        for (const c of payload.candidates) {
          expect(() => normalizePolicyCandidateEntry(c as never)).not.toThrow();
        }
      }
      const res = normalizePersistedPolicyJsonb(payload.criteria, payload.candidates);
      expect(res.valid).toBe(false);
      expect(res.criteria).toEqual({});
      expect(res.candidates).toEqual([]);
    }
  });

  it('marks malformed policies inactive on normalizePolicyCandidateIds and fails closed in evaluator without TypeError', () => {
    const malformedPolicy = makeBasePolicy({
      criteria: { productIds: 'not-an-array' as unknown as readonly string[] },
    });
    const normalized = normalizePolicyCandidateIds(malformedPolicy);
    expect(normalized.active).toBe(false);
    expect(normalized.candidates).toEqual([]);

    const lead = {
      leadId: LEAD_ID,
      workspaceId: WS,
      status: 'New' as const,
      productId: 'prod-A',
      branchId: 'HCM-Q1',
    };
    expect(policyMatchesLead(normalized, lead, EVAL_AT)).toBe(false);
    expect(policyMatchesLead(malformedPolicy, lead, EVAL_AT)).toBe(false);
    expect(
      policyMatchesLead(
        makeBasePolicy({ criteria: [] as unknown as DistributionPolicy['criteria'] }),
        lead,
        EVAL_AT,
      ),
    ).toBe(false);
    expect(
      policyMatchesLead(
        makeBasePolicy({ criteria: { allowedDaysOfWeek: 'mon' as unknown as readonly number[] } }),
        lead,
        EVAL_AT,
      ),
    ).toBe(false);
    expect(resolveDistributionPolicy([malformedPolicy], lead, EVAL_AT)).toEqual({ kind: 'none' });
  });

  it('preserves synthetic case sensitivity while trimming synthetic IDs and lowercasing UUIDs on valid JSONB readback', () => {
    const prodUuid = 'AAAAAAAA-1111-4111-8111-AAAAAAAAAAAA';
    const userUuid = 'BBBBBBBB-2222-4222-8222-BBBBBBBBBBBB';
    const res = normalizePersistedPolicyJsonb(
      {
        productIds: [`  ${prodUuid}  `, '  Course-Pro  '],
        branchIds: ['  HCM-Q1  '],
        allowedDaysOfWeek: [1, 2],
        timeWindowUtc: { startMinuteOfDay: 480, endMinuteOfDay: 1080 },
      },
      [
        {
          userId: `  ${userUuid}  `,
          productIds: [` ${prodUuid} `],
          branchIds: [' HCM-Q1 '],
        },
        {
          userId: '  Sales-Agent-01  ',
          branchIds: ['  hcm-q1  '],
        },
      ],
    );

    expect(res.valid).toBe(true);
    expect(res.criteria).toEqual({
      productIds: [prodUuid.toLowerCase(), 'Course-Pro'],
      branchIds: ['HCM-Q1'],
      allowedDaysOfWeek: [1, 2],
      timeWindowUtc: { startMinuteOfDay: 480, endMinuteOfDay: 1080 },
    });
    expect(res.candidates).toEqual([
      {
        userId: userUuid.toLowerCase(),
        productIds: [prodUuid.toLowerCase()],
        branchIds: ['HCM-Q1'],
      },
      {
        userId: 'Sales-Agent-01',
        branchIds: ['hcm-q1'],
      },
    ]);
  });
});
