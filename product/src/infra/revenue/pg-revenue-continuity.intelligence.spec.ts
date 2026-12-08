import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  B2B_CONSULTATIVE_STARTER_KIT,
  EDUCATION_SASHI_STARTER_KIT,
  GENERAL_SALES_STARTER_KIT,
} from '../../domain/crm/starter-kits';
import { VERIFIED_REVENUE_RULE } from '../../domain/revenue/revenue.types';
import type { SqlExecutor } from '../postgres/postgres.service';
import {
  FALLBACK_WON_STAGE_KEYS,
  queryRevenueIntelligence,
  resolveEffectiveWonStageKeys,
  resolveWorkspaceWonStageKeys,
} from './pg-revenue-continuity.intelligence';

function okResult<T extends QueryResultRow>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
}

describe('resolveWorkspaceWonStageKeys (W8-G-01 / GR03-F02)', () => {
  it('resolves won_claimed for general_sales_default starter kit', () => {
    const res = resolveWorkspaceWonStageKeys(GENERAL_SALES_STARTER_KIT.pipelines);
    expect(res.usedFallback).toBe(false);
    expect(res.stageKeys).toEqual(['won_claimed']);
  });

  it('resolves l8_completed_won for education_telesales_sashi starter kit', () => {
    const res = resolveWorkspaceWonStageKeys(EDUCATION_SASHI_STARTER_KIT.pipelines);
    expect(res.usedFallback).toBe(false);
    expect(res.stageKeys).toEqual(['l8_completed_won']);
  });

  it('resolves closed_won_claimed for b2b_consultative_sales starter kit', () => {
    const res = resolveWorkspaceWonStageKeys(B2B_CONSULTATIVE_STARTER_KIT.pipelines);
    expect(res.usedFallback).toBe(false);
    expect(res.stageKeys).toEqual(['closed_won_claimed']);
  });

  it('resolves custom workspace won stage keys via canonicalStateHint or stageKind without counting lost/open/deferred', () => {
    const customPipelines = [
      {
        id: 'custom-pipe',
        name: 'Custom Pipeline',
        stages: [
          { key: 'intake_open', canonicalStateHint: 'New', stageKind: 'open' },
          { key: 'follow_up_deferred', canonicalStateHint: 'Follow-up', stageKind: 'deferred' },
          { key: 'deal_lost', canonicalStateHint: 'Lost', stageKind: 'lost' },
          { key: 'signed_contract', canonicalStateHint: 'Won' },
          { key: 'tuition_settled', canonicalStateHint: 'FollowUp', stageKind: 'won' },
        ],
      },
    ];

    const res = resolveWorkspaceWonStageKeys(customPipelines);
    expect(res.usedFallback).toBe(false);
    expect(res.stageKeys).toEqual(['signed_contract', 'tuition_settled']);
    expect(res.stageKeys).not.toContain('deal_lost');
    expect(res.stageKeys).not.toContain('intake_open');
    expect(res.stageKeys).not.toContain('follow_up_deferred');
  });

  it('falls back safely to starter-kit won stage keys when profile is absent or has no won stage', () => {
    expect(resolveWorkspaceWonStageKeys(undefined)).toEqual({
      stageKeys: FALLBACK_WON_STAGE_KEYS,
      usedFallback: true,
    });
    expect(resolveWorkspaceWonStageKeys(null)).toEqual({
      stageKeys: FALLBACK_WON_STAGE_KEYS,
      usedFallback: true,
    });
    expect(
      resolveWorkspaceWonStageKeys([
        {
          id: 'open-only',
          stages: [
            { key: 'new_inquiry', canonicalStateHint: 'New', stageKind: 'open' },
            { key: 'lost_closed', canonicalStateHint: 'Lost', stageKind: 'lost' },
            { key: 'deferred_wait', canonicalStateHint: 'Follow-up', stageKind: 'deferred' },
          ],
        },
      ]),
    ).toEqual({
      stageKeys: FALLBACK_WON_STAGE_KEYS,
      usedFallback: true,
    });
    expect(FALLBACK_WON_STAGE_KEYS).toEqual(
      expect.arrayContaining(['enrolled_won', 'won', 'won_claimed', 'closed_won']),
    );
  });

  it('passes workspace-resolved won stage keys to crm_deal query and preserves ADR-008 disclosures (Won != Verified Revenue)', async () => {
    const calls: Array<{ text: string; params: readonly unknown[] | undefined }> = [];
    const mockDb: SqlExecutor = {
      async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        params?: readonly unknown[],
      ): Promise<QueryResult<T>> {
        calls.push({ text, params });
        if (text.includes('FROM crm_workspace_profile')) {
          return okResult([
            {
              pipelines: [
                {
                  id: 'custom',
                  stages: [
                    { key: 'open_stage', canonicalStateHint: 'New', stageKind: 'open' },
                    { key: 'deferred_stage', canonicalStateHint: 'Follow-up', stageKind: 'deferred' },
                    { key: 'lost_stage', canonicalStateHint: 'Lost', stageKind: 'lost' },
                    { key: 'custom_victory', canonicalStateHint: 'Won', stageKind: 'won' },
                  ],
                },
              ],
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_deal d')) {
          return okResult([
            { channel: 'pancake', deals: 4, won_deals: 1, leads_with_deal: 4 } as unknown as T,
          ]);
        }
        return okResult([]);
      },
    };

    const report = await queryRevenueIntelligence(mockDb, {
      workspaceId: 'ws-custom',
      window: '30d',
      now: new Date('2026-12-08T00:00:00.000Z'),
    });

    const dealCall = calls.find((c) => c.text.includes('FROM crm_deal d'));
    expect(dealCall).toBeDefined();
    expect(dealCall!.text).not.toMatch(/LIKE/i);
    expect(dealCall!.params).toHaveLength(3);
    expect(dealCall!.params?.[2]).toEqual(['custom_victory']);
    expect(report.funnelLeakage.dealsWon).toBe(1);
    expect(report.currencyTotals).toEqual([]);
    expect(report.disclosures).toEqual({
      completeness: 'UNKNOWN',
      revenueRule: VERIFIED_REVENUE_RULE,
      mixedCurrencySummed: false,
    });
  });

  it('retains renamed and archived historical Won stage keys across crm_workspace_config_version snapshots without LIKE wildcards (W8-G2)', async () => {
    const calls: Array<{ text: string; params: readonly unknown[] | undefined }> = [];
    const mockDb: SqlExecutor = {
      async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        params?: readonly unknown[],
      ): Promise<QueryResult<T>> {
        calls.push({ text, params });
        if (text.includes('FROM crm_workspace_profile')) {
          return okResult([
            {
              pipelines: [
                {
                  id: 'sales-v3',
                  stages: [
                    { key: 'not_won', canonicalStateHint: 'Lost', stageKind: 'lost' },
                    { key: 'contract_signed_v3', canonicalStateHint: 'Won', stageKind: 'won' },
                    { key: 'legacy_archived_win', canonicalStateHint: 'Won', stageKind: 'won', archived: true },
                  ],
                },
              ],
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_workspace_config_version')) {
          return okResult([
            {
              pipelines: [
                {
                  id: 'sales-v1',
                  stages: [
                    { key: 'open_v1', canonicalStateHint: 'New', stageKind: 'open' },
                    { key: 'enrolled_v1', canonicalStateHint: 'Won', stageKind: 'won' },
                  ],
                },
              ],
            } as unknown as T,
            {
              pipelines: [
                {
                  id: 'sales-v2',
                  stages: [
                    { key: 'tuition_paid_renamed_v2', canonicalStateHint: 'Won', stageKind: 'won' },
                    { key: 'dropped_v2', canonicalStateHint: 'Lost', stageKind: 'lost' },
                  ],
                },
              ],
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_deal d')) {
          return okResult([
            { channel: 'meta', deals: 6, won_deals: 4, leads_with_deal: 6 } as unknown as T,
          ]);
        }
        return okResult([]);
      },
    };

    const report = await queryRevenueIntelligence(mockDb, {
      workspaceId: 'ws-versioned',
      window: 'all',
      now: new Date('2026-12-08T00:00:00.000Z'),
    });

    const dealCall = calls.find((c) => c.text.includes('FROM crm_deal d'));
    expect(dealCall).toBeDefined();
    expect(dealCall!.text).toContain('d.stage_key = ANY($3::text[])');
    expect(dealCall!.text).not.toMatch(/LIKE/i);
    expect(dealCall!.params?.[2]).toEqual([
      'contract_signed_v3',
      'legacy_archived_win',
      'enrolled_v1',
      'tuition_paid_renamed_v2',
    ]);
    expect(dealCall!.params?.[2]).not.toContain('not_won');
    expect(dealCall!.params?.[2]).not.toContain('dropped_v2');
    expect(report.funnelLeakage.dealsWon).toBe(4);
  });

  it('uses exact fallback stage keys with zero LIKE wildcard when both current and historical won stages are absent (W8-G2)', async () => {
    const calls: Array<{ text: string; params: readonly unknown[] | undefined }> = [];
    const mockDb: SqlExecutor = {
      async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        params?: readonly unknown[],
      ): Promise<QueryResult<T>> {
        calls.push({ text, params });
        return okResult([]);
      },
    };

    await queryRevenueIntelligence(mockDb, {
      workspaceId: 'ws-no-profile',
      window: '7d',
      now: new Date('2026-12-08T00:00:00.000Z'),
    });

    const dealCall = calls.find((c) => c.text.includes('FROM crm_deal d'));
    expect(dealCall).toBeDefined();
    expect(dealCall!.text).not.toMatch(/LIKE/i);
    expect(dealCall!.params).toHaveLength(3);
    expect(dealCall!.params?.[2]).toEqual([...FALLBACK_WON_STAGE_KEYS]);
  });

  it('keeps won_deals and claimed payments strictly separated from Verified Revenue (ADR-008)', async () => {
    const now = new Date('2026-12-08T00:00:00.000Z');
    const mockDb: SqlExecutor = {
      async query<T extends QueryResultRow = QueryResultRow>(text: string): Promise<QueryResult<T>> {
        if (text.includes('FROM crm_order')) {
          return okResult([
            {
              id: '11111111-1111-4111-8111-111111111111',
              workspace_id: 'ws-adr008',
              lead_id: '22222222-2222-4222-8222-222222222222',
              deal_id: '33333333-3333-4333-8333-333333333333',
              customer_id: null,
              external_order_ref: 'ORD-CLAIMED-1',
              source_system: 'native_crm',
              order_status: 'confirmed',
              gross_amount_minor: '10000000',
              currency: 'VND',
              notes: null,
              created_by: 'sales-1',
              created_at: now,
              updated_at: now,
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_payment_evidence')) {
          return okResult([
            {
              id: '44444444-4444-4444-8444-444444444444',
              workspace_id: 'ws-adr008',
              order_id: '11111111-1111-4111-8111-111111111111',
              entry_kind: 'payment',
              amount_minor: '10000000',
              currency: 'VND',
              payment_method: 'bank_transfer',
              verification_status: 'claimed',
              evidence_ref: 'slip-unverified-1',
              recorded_by: 'sales-1',
              verified_by: null,
              verified_at: null,
              occurred_at: null,
              version: 1,
              created_at: now,
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_deal d')) {
          return okResult([
            { channel: 'pancake', deals: 5, won_deals: 5, leads_with_deal: 5 } as unknown as T,
          ]);
        }
        return okResult([]);
      },
    };

    const report = await queryRevenueIntelligence(mockDb, {
      workspaceId: 'ws-adr008',
      window: '30d',
      now,
    });

    // 5 Won deals + 10M claimed payment MUST still produce 0 Verified Revenue (ADR-008)!
    expect(report.funnelLeakage.dealsWon).toBe(5);
    expect(report.funnelLeakage.ordersCreated).toBe(1);
    expect(report.funnelLeakage.ordersCorroborated).toBe(0);
    expect(report.currencyTotals).toEqual([
      {
        currency: 'VND',
        grossOrdersMinor: 10_000_000,
        claimedPaymentsMinor: 10_000_000,
        verifiedRevenueMinor: 0,
        refundedMinor: 0,
        corroboratedOrdersCount: 0,
        uncorroboratedOrdersCount: 1,
      },
    ]);
    expect(report.acquisitionToRevenue[0]).toMatchObject({
      channel: 'pancake',
      wonDeals: 5,
      corroboratedOrders: 0,
      lastTouchVerifiedByCurrency: {},
      firstTouchVerifiedByCurrency: {},
      roasStatus: 'UNKNOWN',
    });
    expect(report.disclosures.revenueRule).toBe(VERIFIED_REVENUE_RULE);
  });

  it('§16 resolveEffectiveWonStageKeys excludes repurposed non-Won stages while keeping retired historical Won stages', () => {
    // v1 had stage_x (Won), retired_win_v1 (Won), and stage_y (Won)
    const v1 = [
      {
        id: 'pipe',
        stages: [
          { key: 'stage_x', canonicalStateHint: 'Won', stageKind: 'won' },
          { key: 'retired_win_v1', canonicalStateHint: 'Won', stageKind: 'won' },
          { key: 'stage_y', canonicalStateHint: 'Won', stageKind: 'won' },
        ],
      },
    ];
    // v2 repurposed stage_y to Lost before retiring it in v3
    const v2 = [
      {
        id: 'pipe',
        stages: [
          { key: 'stage_x', canonicalStateHint: 'Won', stageKind: 'won' },
          { key: 'stage_y', canonicalStateHint: 'Lost', stageKind: 'lost' },
        ],
      },
    ];
    // v3 (current) repurposed stage_x to Qualified (non-Won) and defines current_won_v3 (Won)
    const currentV3 = [
      {
        id: 'pipe',
        stages: [
          { key: 'stage_x', canonicalStateHint: 'Contacting', stageKind: 'open' },
          { key: 'current_won_v3', canonicalStateHint: 'Won', stageKind: 'won' },
        ],
      },
    ];

    // Snapshots passed newest-to-oldest: [v2, v1]
    const resolved = resolveEffectiveWonStageKeys(currentV3, [v2, v1]);
    expect(resolved.usedFallback).toBe(false);
    expect(resolved.stageKeys).toEqual(['current_won_v3', 'retired_win_v1']);
    expect(resolved.stageKeys).not.toContain('stage_x'); // repurposed to non-Won in current
    expect(resolved.stageKeys).not.toContain('stage_y'); // latest historical definition in v2 was Lost
  });

  it('§16 numerical verification: current Won + retired historical Won counted, repurposed non-Won & corrected outcome excluded, claimed != verified revenue', async () => {
    const now = new Date('2026-12-08T00:00:00.000Z');
    // Simulated deals table in workspace:
    // - d1: stage='current_won_v2' (current Won -> COUNTED)
    // - d2: stage='retired_won_v1' (retired historical Won -> COUNTED)
    // - d3: stage='repurposed_stage' (was Won in v1, repurposed to Qualified in v2 -> NOT counted)
    // - d4: stage='lost_closed' (outcome corrected from Won to Lost -> NOT counted)
    const deals = [
      { id: 'd1', channel: 'meta', stage_key: 'current_won_v2' },
      { id: 'd2', channel: 'meta', stage_key: 'retired_won_v1' },
      { id: 'd3', channel: 'meta', stage_key: 'repurposed_stage' },
      { id: 'd4', channel: 'meta', stage_key: 'lost_closed' },
    ];
    let queriedVersionOrderDesc = false;
    let passedWonKeys: readonly string[] = [];

    const mockDb: SqlExecutor = {
      async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        params?: readonly unknown[],
      ): Promise<QueryResult<T>> {
        if (text.includes('FROM crm_workspace_profile')) {
          return okResult([
            {
              pipelines: [
                {
                  id: 'p1',
                  stages: [
                    { key: 'repurposed_stage', canonicalStateHint: 'Contacting', stageKind: 'open' },
                    { key: 'current_won_v2', canonicalStateHint: 'Won', stageKind: 'won' },
                    { key: 'lost_closed', canonicalStateHint: 'Lost', stageKind: 'lost' },
                  ],
                },
              ],
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_workspace_config_version')) {
          queriedVersionOrderDesc = /ORDER BY version DESC/i.test(text);
          return okResult([
            {
              pipelines: [
                {
                  id: 'p1',
                  stages: [
                    { key: 'repurposed_stage', canonicalStateHint: 'Won', stageKind: 'won' },
                    { key: 'retired_won_v1', canonicalStateHint: 'Won', stageKind: 'won' },
                  ],
                },
              ],
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_deal d') && text.includes('AS won_deals')) {
          passedWonKeys = (params?.[2] as readonly string[]) ?? [];
          const wonSet = new Set(passedWonKeys);
          const wonDeals = deals.filter((d) => wonSet.has(d.stage_key)).length;
          return okResult([{ channel: 'meta', deals: deals.length, won_deals: wonDeals, leads_with_deal: 4 } as unknown as T]);
        }
        if (text.includes('FROM crm_order')) {
          return okResult([
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              workspace_id: 'ws-eff-won',
              lead_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              deal_id: 'd1',
              customer_id: null,
              external_order_ref: 'ORD-EFF-1',
              source_system: 'native_crm',
              order_status: 'confirmed',
              gross_amount_minor: '5000000',
              currency: 'VND',
              notes: null,
              created_by: 'sales-1',
              created_at: now,
              updated_at: now,
            } as unknown as T,
          ]);
        }
        if (text.includes('FROM crm_payment_evidence')) {
          return okResult([
            {
              id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
              workspace_id: 'ws-eff-won',
              order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              entry_kind: 'payment',
              amount_minor: '5000000',
              currency: 'VND',
              payment_method: 'bank_transfer',
              verification_status: 'claimed',
              evidence_ref: 'slip-uncorroborated',
              recorded_by: 'sales-1',
              verified_by: null,
              verified_at: null,
              occurred_at: null,
              version: 1,
              created_at: now,
            } as unknown as T,
          ]);
        }
        return okResult([]);
      },
    };

    const report = await queryRevenueIntelligence(mockDb, { workspaceId: 'ws-eff-won', window: 'all', now });
    expect(queriedVersionOrderDesc).toBe(true);
    expect(passedWonKeys).toEqual(['current_won_v2', 'retired_won_v1']);
    expect(report.funnelLeakage.dealsWon).toBe(2); // ONLY d1 + d2; d3 (repurposed) & d4 (outcome corrected) excluded
    expect(report.currencyTotals[0]).toMatchObject({
      currency: 'VND',
      claimedPaymentsMinor: 5_000_000,
      verifiedRevenueMinor: 0, // claimed != verified revenue (ADR-008)
    });
  });
});
