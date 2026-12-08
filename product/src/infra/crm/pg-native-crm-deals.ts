import { randomUUID } from 'node:crypto';
import type { CrmDeal, CrmDealStageHistoryEntry } from '../../domain/crm/crm.types';
import {
  NativeCrmError,
  type CreateDealStoreInput,
  type ListDealsStoreQuery,
  type MoveDealStageStoreInput,
} from '../../ports/native-crm';
import type { TransactionRunner } from '../postgres/migrator';
import type { SqlExecutor } from '../postgres/postgres.service';
import { appendCrmAudit } from './pg-native-crm-customers';
import {
  mapDeal,
  mapDealStageHistory,
  type CrmDealRow,
  type CrmDealStageHistoryRow,
} from './pg-native-crm.mappers';

export async function listDealsQuery(
  db: SqlExecutor,
  workspaceId: string,
  query: ListDealsStoreQuery = {},
): Promise<readonly CrmDeal[]> {
  const values: unknown[] = [workspaceId];
  const filters = ['workspace_id = $1'];
  if (query.pipelineId) {
    values.push(query.pipelineId);
    filters.push(`pipeline_id = $${values.length}`);
  }
  if (query.stageKey) {
    values.push(query.stageKey);
    filters.push(`stage_key = $${values.length}`);
  }
  if (query.leadId) {
    values.push(query.leadId);
    filters.push(`lead_id = $${values.length}::uuid`);
  }
  const res = await db.query<CrmDealRow>(
    `SELECT * FROM crm_deal
      WHERE ${filters.join(' AND ')}
      ORDER BY updated_at DESC, id ASC`,
    values,
  );
  return res.rows.map(mapDeal);
}

export async function getDealQuery(
  db: SqlExecutor,
  workspaceId: string,
  dealId: string,
): Promise<CrmDeal | null> {
  const res = await db.query<CrmDealRow>(
    'SELECT * FROM crm_deal WHERE workspace_id = $1 AND id = $2::uuid',
    [workspaceId, dealId],
  );
  return res.rows[0] ? mapDeal(res.rows[0]) : null;
}

export async function createDealTx(
  db: TransactionRunner & SqlExecutor,
  input: CreateDealStoreInput,
): Promise<CrmDeal> {
  return db.withTransaction(async (tx) => {
    const dealRes = await tx.query<CrmDealRow>(
      `INSERT INTO crm_deal (
         id, workspace_id, lead_id, customer_id, product_id, pipeline_id, stage_key,
         title, expected_value_minor, currency, custom_field_values, created_by
       ) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8, $9, $10, $11::jsonb, $12)
       RETURNING *`,
      [
        randomUUID(),
        input.workspaceId,
        input.leadId,
        input.customerId,
        input.productId,
        input.pipelineId,
        input.stageKey,
        input.title,
        input.expectedValueMinor,
        input.currency,
        JSON.stringify(input.customFieldValues),
        input.actorId,
      ],
    );
    const deal = mapDeal(dealRes.rows[0]);

    await tx.query(
      `INSERT INTO crm_deal_stage_history (
         id, workspace_id, deal_id, pipeline_id, from_stage_key, to_stage_key, reason, actor_id
       ) VALUES ($1::uuid, $2, $3::uuid, $4, NULL, $5, $6, $7)`,
      [
        randomUUID(),
        input.workspaceId,
        deal.id,
        deal.pipelineId,
        deal.stageKey,
        input.reason ?? 'deal created',
        input.actorId,
      ],
    );

    await appendCrmAudit(tx, {
      entityType: 'crm-deal',
      entityId: deal.id,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      eventType: 'crm.deal.created',
      newValue: {
        dealId: deal.id,
        leadId: deal.leadId,
        pipelineId: deal.pipelineId,
        stageKey: deal.stageKey,
        expectedValueMinor: deal.expectedValueMinor,
        currency: deal.currency,
      },
      reason: input.reason ?? 'deal created',
    });
    return deal;
  });
}

// OPEN: CE-1 — see ADR-011 — Updates crm_deal + crm_deal_stage_history ONLY; never mutates canonical lead.status.
export async function moveDealStageTx(
  db: TransactionRunner & SqlExecutor,
  input: MoveDealStageStoreInput,
): Promise<{ readonly deal: CrmDeal; readonly historyEntry: CrmDealStageHistoryEntry }> {
  return db.withTransaction(async (tx) => {
    const existingRes = await tx.query<CrmDealRow>(
      'SELECT * FROM crm_deal WHERE workspace_id = $1 AND id = $2::uuid FOR UPDATE',
      [input.workspaceId, input.dealId],
    );
    const existing = existingRes.rows[0];
    if (!existing) throw new NativeCrmError('DEAL_NOT_FOUND', 404, 'Deal not found');

    const updatedRes = await tx.query<CrmDealRow>(
      `UPDATE crm_deal
          SET stage_key = $3, updated_at = transaction_timestamp()
        WHERE workspace_id = $1 AND id = $2::uuid
        RETURNING *`,
      [input.workspaceId, input.dealId, input.stageKey],
    );
    const deal = mapDeal(updatedRes.rows[0]);

    const historyRes = await tx.query<CrmDealStageHistoryRow>(
      `INSERT INTO crm_deal_stage_history (
         id, workspace_id, deal_id, pipeline_id, from_stage_key, to_stage_key, reason, actor_id
       ) VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        randomUUID(),
        input.workspaceId,
        deal.id,
        deal.pipelineId,
        existing.stage_key,
        input.stageKey,
        input.reason,
        input.actorId,
      ],
    );
    const historyEntry = mapDealStageHistory(historyRes.rows[0]);

    await appendCrmAudit(tx, {
      entityType: 'crm-deal',
      entityId: deal.id,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      eventType: 'crm.deal.stage_moved',
      previousValue: { pipelineId: existing.pipeline_id, stageKey: existing.stage_key },
      newValue: { pipelineId: deal.pipelineId, stageKey: deal.stageKey, historyId: historyEntry.id },
      reason: input.reason,
    });
    return Object.freeze({ deal, historyEntry });
  });
}

export async function listDealStageHistoryQuery(
  db: SqlExecutor,
  workspaceId: string,
  dealId: string,
): Promise<readonly CrmDealStageHistoryEntry[]> {
  const res = await db.query<CrmDealStageHistoryRow>(
    `SELECT * FROM crm_deal_stage_history
      WHERE workspace_id = $1 AND deal_id = $2::uuid
      ORDER BY recorded_at ASC, id ASC`,
    [workspaceId, dealId],
  );
  return res.rows.map(mapDealStageHistory);
}
