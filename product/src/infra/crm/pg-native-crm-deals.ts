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
import { appendCrmAudit, SALES_LEAD_ACCESS_EXISTS } from './pg-native-crm-customers';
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
  const filters = ['d.workspace_id = $1'];
  if (query.pipelineId) {
    values.push(query.pipelineId);
    filters.push(`d.pipeline_id = $${values.length}`);
  }
  if (query.stageKey) {
    values.push(query.stageKey);
    filters.push(`d.stage_key = $${values.length}`);
  }
  if (query.leadId) {
    values.push(query.leadId);
    filters.push(`d.lead_id = $${values.length}::uuid`);
  }
  if (query.branchId) {
    values.push(query.branchId);
    filters.push(`d.branch_id = $${values.length}::uuid`);
  }
  if (query.subStatusCategory) {
    values.push(query.subStatusCategory);
    filters.push(`d.sub_status_category = $${values.length}`);
  }
  const salesUser = query.authorizedSalesUserId?.trim() || null;
  let leadJoin = 'LEFT JOIN lead ld ON ld.workspace_id = d.workspace_id AND ld.id = d.lead_id';
  if (salesUser) {
    values.push(salesUser);
    leadJoin = 'JOIN lead ld ON ld.workspace_id = d.workspace_id AND ld.id = d.lead_id';
    filters.push(SALES_LEAD_ACCESS_EXISTS('ld', 'd.workspace_id', `$${values.length}`));
  }
  const res = await db.query<CrmDealRow>(
    `SELECT d.*, COALESCE(cc.display_name, ld.display_name) AS lead_display_name
       FROM crm_deal d
       ${leadJoin}
       LEFT JOIN crm_customer cc ON cc.workspace_id = d.workspace_id AND cc.id = d.customer_id
      WHERE ${filters.join(' AND ')}
      ORDER BY d.updated_at DESC, d.id ASC`,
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
    const subStatusCategory = input.subStatusCategory ?? 'active';
    const subStatusReason =
      input.subStatusReason && input.subStatusReason.trim() ? input.subStatusReason.trim() : null;
    const episodeKind = input.episodeKind ?? 'initial';
    const configVersion = input.configVersion ?? 1;

    const dealRes = await tx.query<CrmDealRow>(
      `INSERT INTO crm_deal (
         id, workspace_id, lead_id, customer_id, product_id, pipeline_id, stage_key,
         title, expected_value_minor, currency, custom_field_values, created_by,
         sub_status_category, sub_status_reason, branch_id, episode_kind, parent_deal_id,
         owner_user_id, expected_close_date, forecast_category, alternative_group_id
       ) VALUES (
         $1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6, $7,
         $8, $9, $10, $11::jsonb, $12,
         $13, $14, $15::uuid, $16, $17::uuid,
         $18, $19::date, $20, $21
       )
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
        subStatusCategory,
        subStatusReason,
        input.branchId ?? null,
        episodeKind,
        input.parentDealId ?? null,
        input.ownerUserId ?? null,
        input.expectedCloseDate ?? null,
        input.forecastCategory ?? 'pipeline',
        input.alternativeGroupId ?? null,
      ],
    );
    const deal = mapDeal(dealRes.rows[0]);

    await tx.query(
      `INSERT INTO crm_deal_stage_history (
         id, workspace_id, deal_id, pipeline_id, from_stage_key, to_stage_key, reason, actor_id,
         from_sub_status_category, to_sub_status_category, to_sub_status_reason, config_version, unknown_exceptions
       ) VALUES ($1::uuid, $2, $3::uuid, $4, NULL, $5, $6, $7, NULL, $8, $9, $10, '{}'::jsonb)`,
      [
        randomUUID(),
        input.workspaceId,
        deal.id,
        deal.pipelineId,
        deal.stageKey,
        input.reason ?? 'deal created',
        input.actorId,
        subStatusCategory,
        subStatusReason,
        configVersion,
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
        subStatusCategory,
        branchId: deal.branchId ?? null,
        episodeKind,
        parentDealId: deal.parentDealId ?? null,
        expectedValueMinor: deal.expectedValueMinor,
        currency: deal.currency,
      },
      reason: input.reason ?? 'deal created',
    });
    return deal;
  });
}

// ADR-011 (CE-1) — Updates crm_deal + crm_deal_stage_history ONLY; never mutates canonical lead.status.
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

    const prevSubStatus = existing.sub_status_category ?? 'active';
    const nextSubStatus = input.subStatusCategory ?? prevSubStatus;
    const nextSubReason =
      input.subStatusReason !== undefined
        ? (input.subStatusReason && input.subStatusReason.trim() ? input.subStatusReason.trim() : null)
        : (input.subStatusCategory === 'active' ? null : (existing.sub_status_reason ?? null));
    const fieldPatch = input.customFieldUpdates ?? {};
    const configVersion = input.configVersion ?? 1;
    const unknownExceptions = input.unknownExceptions ?? {};

    const updatedRes = await tx.query<CrmDealRow>(
      `UPDATE crm_deal
          SET stage_key = $3,
              sub_status_category = $4,
              sub_status_reason = $5,
              custom_field_values = crm_deal.custom_field_values || $6::jsonb,
              stage_entered_at = CASE WHEN crm_deal.stage_key <> $3 THEN transaction_timestamp() ELSE crm_deal.stage_entered_at END,
              updated_at = transaction_timestamp()
        WHERE workspace_id = $1 AND id = $2::uuid
        RETURNING *`,
      [input.workspaceId, input.dealId, input.stageKey, nextSubStatus, nextSubReason, JSON.stringify(fieldPatch)],
    );
    const deal = mapDeal(updatedRes.rows[0]);

    const historyRes = await tx.query<CrmDealStageHistoryRow>(
      `INSERT INTO crm_deal_stage_history (
         id, workspace_id, deal_id, pipeline_id, from_stage_key, to_stage_key, reason, actor_id,
         from_sub_status_category, to_sub_status_category, to_sub_status_reason, config_version, unknown_exceptions
       ) VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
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
        prevSubStatus,
        nextSubStatus,
        nextSubReason,
        configVersion,
        JSON.stringify(unknownExceptions),
      ],
    );
    const historyEntry = mapDealStageHistory(historyRes.rows[0]);

    await appendCrmAudit(tx, {
      entityType: 'crm-deal',
      entityId: deal.id,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      eventType: 'crm.deal.stage_moved',
      previousValue: {
        pipelineId: existing.pipeline_id,
        stageKey: existing.stage_key,
        subStatusCategory: prevSubStatus,
      },
      newValue: {
        pipelineId: deal.pipelineId,
        stageKey: deal.stageKey,
        subStatusCategory: nextSubStatus,
        configVersion,
        unknownExceptionKeys: Object.keys(unknownExceptions),
        historyId: historyEntry.id,
      },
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

export async function listPipelineDealStageHistoryQuery(
  db: SqlExecutor,
  workspaceId: string,
  pipelineId: string,
): Promise<readonly CrmDealStageHistoryEntry[]> {
  const res = await db.query<CrmDealStageHistoryRow>(
    `SELECT * FROM crm_deal_stage_history
      WHERE workspace_id = $1 AND pipeline_id = $2
      ORDER BY recorded_at ASC, id ASC`,
    [workspaceId, pipelineId],
  );
  return res.rows.map(mapDealStageHistory);
}
