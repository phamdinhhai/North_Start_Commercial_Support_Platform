import { randomUUID } from 'node:crypto';
import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';
import { ATTRIBUTION_MODEL_VERSION, VERIFIED_REVENUE_RULE } from '../../domain/revenue/revenue.types';
import { loadMigrations, type TransactionRunner } from '../postgres/migrator';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { InMemoryRevenueContinuityStore } from './in-memory-revenue-continuity.store';
import {
  PgRevenueContinuityStore,
  createRevenueContinuityStore,
} from './pg-revenue-continuity.store';

function okResult<T extends QueryResultRow>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
}

describe('PgRevenueContinuityStore & Migration 049 unit verification', () => {
  it('loads Migration 049 up & down SQL cleanly via loadMigrations()', () => {
    const migrations = loadMigrations();
    const m049 = migrations.find((m) => m.version === '049_revenue_orders_payments_attribution');
    expect(m049).toBeDefined();
    expect(m049!.up).toContain('CREATE TABLE crm_order');
    expect(m049!.up).toContain('CREATE TABLE crm_payment_evidence');
    expect(m049!.up).toContain('CREATE TABLE attribution_record');
    expect(m049!.up).toContain('FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id)');
    expect(m049!.up).toContain('protect_payment_evidence_history');
    expect(m049!.up).toContain('immutable_attribution_record');
    expect(m049!.down).toContain('DROP TABLE IF EXISTS attribution_record');
    expect(m049!.down).toContain('DROP TABLE IF EXISTS crm_payment_evidence');
    expect(m049!.down).toContain('DROP TABLE IF EXISTS crm_order');
  });

  it('createRevenueContinuityStore is fail-closed in durable deployment modes', () => {
    const fakeDb = {} as PostgresService;

    expect(
      createRevenueContinuityStore(fakeDb, {
        PILOT_STORE_MODE: 'postgres',
        DATABASE_URL: 'postgres://localhost:5432/test',
        NODE_ENV: 'production',
      }),
    ).toBeInstanceOf(PgRevenueContinuityStore);

    expect(
      createRevenueContinuityStore(fakeDb, { PILOT_STORE_MODE: 'memory', NODE_ENV: 'test' }),
    ).toBeInstanceOf(InMemoryRevenueContinuityStore);

    expect(() =>
      createRevenueContinuityStore(fakeDb, { PILOT_STORE_MODE: 'memory', DEPLOYMENT_MODE: 'pilot' }),
    ).toThrowError(/not allowed|required/i);

    expect(() =>
      createRevenueContinuityStore(fakeDb, { PILOT_STORE_MODE: 'memory', NODE_ENV: 'production' }),
    ).toThrowError(/not allowed|required/i);
  });

  it('executes parameterized SQL for corroboration, channel resolution, attribution append, and intelligence', async () => {
    const now = new Date('2026-12-08T00:00:00.000Z');
    const wsId = 'ws-sql-test';
    const leadId = randomUUID();
    const orderId = randomUUID();
    const paymentId = randomUUID();
    const executedSql: string[] = [];

    const mockOrderRow = {
      id: orderId,
      workspace_id: wsId,
      lead_id: leadId,
      deal_id: null,
      customer_id: null,
      external_order_ref: 'EXT-1',
      source_system: 'native_crm',
      order_status: 'confirmed',
      gross_amount_minor: '5800000',
      currency: 'VND',
      notes: null,
      created_by: 'u-sales',
      created_at: now,
      updated_at: now,
    };

    const mockPaymentClaimed = {
      id: paymentId,
      workspace_id: wsId,
      order_id: orderId,
      entry_kind: 'payment',
      amount_minor: '5800000',
      currency: 'VND',
      payment_method: 'bank_transfer',
      verification_status: 'claimed',
      evidence_ref: 'slip-1',
      recorded_by: 'u-sales',
      verified_by: null,
      verified_at: null,
      occurred_at: null,
      version: 1,
      created_at: now,
    };

    const mockPaymentCorroborated = {
      ...mockPaymentClaimed,
      verification_status: 'corroborated',
      evidence_ref: 'stmt-1',
      verified_by: 'u-mgr',
      verified_at: now,
      version: 2,
    };

    const mockAttrRow = {
      id: randomUUID(),
      workspace_id: wsId,
      order_id: orderId,
      lead_id: leadId,
      model_version: ATTRIBUTION_MODEL_VERSION,
      last_qualifying_channel: 'pancake',
      first_touch_channel: 'pancake',
      campaign_ref: null,
      window_days: 30,
      corroborated_revenue_minor: '5800000',
      currency: 'VND',
      status: 'attributed',
      unknown_reason: null,
      computed_at: now,
    };

    const executor: SqlExecutor & TransactionRunner = {
      async query<T extends QueryResultRow = QueryResultRow>(text: string): Promise<QueryResult<T>> {
        executedSql.push(text);
        if (text.includes('FROM crm_payment_evidence WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE')) {
          return okResult([mockPaymentClaimed as unknown as T]);
        }
        if (text.includes('FROM crm_order WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE')) {
          return okResult([mockOrderRow as unknown as T]);
        }
        if (text.includes('UPDATE crm_payment_evidence')) {
          return okResult([mockPaymentCorroborated as unknown as T]);
        }
        if (text.includes('FROM crm_payment_evidence') && text.includes('order_id = $2::uuid')) {
          return okResult([mockPaymentCorroborated as unknown as T]);
        }
        if (text.includes('UPDATE crm_order')) {
          return okResult([{ ...mockOrderRow, order_status: 'paid' } as unknown as T]);
        }
        if (text.includes('SELECT source_channel FROM crm_lead_extension')) {
          return okResult([{ source_channel: 'pancake' } as unknown as T]);
        }
        if (text.includes('INSERT INTO attribution_record')) {
          return okResult([mockAttrRow as unknown as T]);
        }
        if (text.includes('INSERT INTO audit_record')) {
          return okResult([]);
        }
        // Intelligence queries
        if (text.includes('FROM crm_order')) {
          return okResult([{ ...mockOrderRow, order_status: 'paid' } as unknown as T]);
        }
        if (text.includes('FROM crm_payment_evidence')) {
          return okResult([mockPaymentCorroborated as unknown as T]);
        }
        if (text.includes('FROM attribution_record')) {
          return okResult([mockAttrRow as unknown as T]);
        }
        if (text.includes('WITH stage_hist AS')) {
          return okResult([
            { stage_key: 'enrolled_won', distinct_leads: 1, total_transitions: 1, currently_in_stage: 1 } as unknown as T,
          ]);
        }
        if (text.includes('FROM lead l')) {
          return okResult([{ channel: 'pancake', leads: 2, unassigned: 1 } as unknown as T]);
        }
        if (text.includes('FROM crm_deal d')) {
          return okResult([
            { channel: 'pancake', deals: 1, won_deals: 1, leads_with_deal: 1 } as unknown as T,
          ]);
        }
        if (text.includes('FROM ads_reporting_observation')) {
          return okResult([]);
        }
        return okResult([]);
      },
      async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
        return fn(executor);
      },
    };

    const store = new PgRevenueContinuityStore(executor);

    const corr = await store.corroboratePaymentEvidence({
      workspaceId: wsId,
      paymentId,
      evidenceRef: 'stmt-1',
      note: 'Checked',
      windowDays: 30,
      actorId: 'u-mgr',
    });

    expect(corr.order.orderStatus).toBe('paid');
    expect(corr.order.verifiedRevenueMinor).toBe(5_800_000);
    expect(corr.attribution.lastQualifyingChannel).toBe('pancake');
    expect(executedSql.some((s) => s.includes('INSERT INTO attribution_record'))).toBe(true);
    expect(executedSql.some((s) => s.includes('INSERT INTO audit_record'))).toBe(true);

    const intel = await store.getRevenueIntelligence({ workspaceId: wsId, window: '30d', now });
    expect(intel.disclosures).toEqual({
      completeness: 'UNKNOWN',
      revenueRule: VERIFIED_REVENUE_RULE,
      mixedCurrencySummed: false,
    });
    expect(intel.currencyTotals[0]).toMatchObject({
      currency: 'VND',
      verifiedRevenueMinor: 5_800_000,
      corroboratedOrdersCount: 1,
    });
    expect(intel.acquisitionToRevenue[0]).toMatchObject({
      channel: 'pancake',
      leads: 2,
      deals: 1,
      wonDeals: 1,
      corroboratedOrders: 1,
      lastTouchVerifiedByCurrency: { VND: 5_800_000 },
      roasStatus: 'UNKNOWN',
    });
    expect(intel.statusOccurrence).toEqual([
      { stageKey: 'enrolled_won', distinctLeads: 1, totalTransitions: 1, currentlyInStage: 1 },
    ]);
  });
});
