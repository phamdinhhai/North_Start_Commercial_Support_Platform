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
    expect(dealCall!.params?.[2]).toEqual(['custom_victory']);
    expect(dealCall!.params?.[3]).toBe(false);
    expect(report.funnelLeakage.dealsWon).toBe(1);
    expect(report.currencyTotals).toEqual([]);
    expect(report.disclosures).toEqual({
      completeness: 'UNKNOWN',
      revenueRule: VERIFIED_REVENUE_RULE,
      mixedCurrencySummed: false,
    });
  });
});
