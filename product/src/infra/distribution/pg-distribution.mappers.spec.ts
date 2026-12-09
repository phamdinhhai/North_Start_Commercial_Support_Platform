import { describe, expect, it } from 'vitest';
import type { PolicyRevisionRow } from './pg-distribution.mappers';
import { mapPolicyRow } from './pg-distribution.mappers';

function makeRow(overrides: Partial<PolicyRevisionRow> = {}): PolicyRevisionRow {
  return {
    workspace_id: 'ws-pg-mapper',
    policy_id: 'pol-mapper-1',
    revision: 1,
    active: true,
    priority: 10,
    overlap_resolution: 'fail_closed_conflict',
    capacity_scope: 'per_policy',
    fairness_strategy: 'round_robin',
    daily_capacity_limit: 5,
    eligible_roles: ['sales'],
    criteria: { productIds: ['prod-A'], branchIds: ['HCM-Q1'] },
    candidates: [{ userId: 'sales-1' }],
    ...overrides,
  };
}

describe('pg-distribution.mappers — mapPolicyRow malformed JSONB fail-closed', () => {
  it('fails closed without TypeError on malformed legacy criteria/candidates inner shapes', () => {
    const cases: Array<Partial<PolicyRevisionRow>> = [
      { criteria: null as unknown as PolicyRevisionRow['criteria'] },
      { criteria: [] as unknown as PolicyRevisionRow['criteria'] },
      { criteria: { productIds: null as unknown as string[] } },
      { criteria: { productIds: 'not-array' as unknown as string[] } },
      { criteria: { branchIds: 123 as unknown as string[] } },
      { criteria: { allowedDaysOfWeek: 'mon' as unknown as number[] } },
      { criteria: { timeWindowUtc: [] as unknown as PolicyRevisionRow['criteria']['timeWindowUtc'] } },
      { candidates: null as unknown as PolicyRevisionRow['candidates'] },
      { candidates: {} as unknown as PolicyRevisionRow['candidates'] },
      { candidates: [null as unknown as PolicyRevisionRow['candidates'][number]] },
      { candidates: [[] as unknown as PolicyRevisionRow['candidates'][number]] },
      { candidates: [{ userId: 'sales-1', productIds: null as unknown as string[] }] },
      { candidates: [{ userId: 'sales-1', branchIds: 'HCM-Q1' as unknown as string[] }] },
      { candidates: [{ userId: 'sales-1', weight: '2' as unknown as number }] },
      { candidates: [{ userId: 'sales-1', managerOrder: 1.5 }] },
      { candidates: [{ userId: 'sales-1', dailyLimitOverride: 0 }] },
    ];

    for (const override of cases) {
      const mapped = mapPolicyRow(makeRow(override));
      expect(mapped.active).toBe(false);
      expect(mapped.criteria).toEqual({});
      expect(mapped.candidates).toEqual([]);
    }
  });

  it('normalizes valid legacy unnormalized UUID and synthetic routing identifiers while preserving synthetic case', () => {
    const prodUuid = 'AAAAAAAA-1111-4111-8111-AAAAAAAAAAAA';
    const userUuid = 'BBBBBBBB-2222-4222-8222-BBBBBBBBBBBB';
    const mapped = mapPolicyRow(
      makeRow({
        criteria: {
          productIds: [`  ${prodUuid}  `],
          branchIds: ['  HCM-Q1  '],
        },
        candidates: [
          {
            userId: ` ${userUuid} `,
            productIds: [` ${prodUuid} `],
            branchIds: [' HCM-Q1 '],
          },
          {
            userId: '  Sales-Synthetic-01  ',
            branchIds: ['  hcm-q1  '],
          },
        ],
      }),
    );

    expect(mapped.active).toBe(true);
    expect(mapped.criteria).toEqual({
      productIds: [prodUuid.toLowerCase()],
      branchIds: ['HCM-Q1'],
    });
    expect(mapped.candidates).toEqual([
      {
        userId: userUuid.toLowerCase(),
        productIds: [prodUuid.toLowerCase()],
        branchIds: ['HCM-Q1'],
      },
      {
        userId: 'Sales-Synthetic-01',
        branchIds: ['hcm-q1'],
      },
    ]);
  });
});
