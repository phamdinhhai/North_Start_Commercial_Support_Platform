import { randomUUID } from 'node:crypto';
import {
  buildBusinessOccurrenceKey,
  type WorkflowGovernedActionRecord,
} from '../../domain/automation/workflow-governed-action';
import {
  WorkflowAutomationError,
  type CancelGovernedActionInput,
  type CreateGovernedActionInput,
  type CreateGovernedActionResult,
  type ListGovernedActionsOptions,
  type ResolveGovernedActionInput,
} from '../../ports/workflow-automation';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';

const ACTION_ENTITY_TYPE = 'workflow-automation-action';
const EVENT_CREATED = 'workflow_automation_action_created';
const EVENT_RESOLVED = 'workflow_automation_action_resolved';
const EVENT_CANCELLED = 'workflow_automation_action_cancelled';

interface ActionAuditRow {
  readonly id: string;
  readonly entity_id: string;
  readonly event_type: string;
  readonly actor: string;
  readonly new_value: Record<string, unknown>;
  readonly timestamp: string | Date;
}

function formatIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function projectActionFromEvents(rows: readonly ActionAuditRow[]): {
  readonly action: WorkflowGovernedActionRecord;
  readonly createdAuditId: string;
} | null {
  const createdRow = rows.find((row) => row.event_type === EVENT_CREATED);
  if (!createdRow) return null;

  const base = createdRow.new_value as unknown as WorkflowGovernedActionRecord;
  const occurrenceKey =
    typeof base.occurrenceKey === 'string' && base.occurrenceKey.trim()
      ? base.occurrenceKey
      : buildBusinessOccurrenceKey(
          base.workspaceId,
          base.ruleKey,
          base.targetEntityType,
          base.targetEntityId,
        );
  let current: WorkflowGovernedActionRecord = Object.freeze({
    ...base,
    occurrenceKey,
    status: 'open',
    workItemId: typeof base.workItemId === 'string' && base.workItemId.trim() ? base.workItemId : null,
    workItemCreationMode:
      base.workItemCreationMode === 'authoritative_pilot_work_item'
        ? 'authoritative_pilot_work_item'
        : 'audit_proposal_only',
    workItemAssignedActor:
      typeof base.workItemAssignedActor === 'string' ? base.workItemAssignedActor : null,
    workItemStatus: typeof base.workItemStatus === 'string' ? base.workItemStatus : null,
    createdAt: base.createdAt ?? formatIso(createdRow.timestamp),
    resolvedAt: null,
    resolvedBy: null,
    resolutionEvidence: null,
    cancelledAt: null,
    cancelledBy: null,
    cancellationReason: null,
  });

  for (const row of rows) {
    if (row.event_type === EVENT_RESOLVED && current.status === 'open') {
      const payload = row.new_value;
      current = Object.freeze({
        ...current,
        status: 'resolved',
        workItemStatus:
          typeof payload.workItemStatus === 'string' ? payload.workItemStatus : current.workItemStatus,
        resolvedAt: typeof payload.resolvedAt === 'string' ? payload.resolvedAt : formatIso(row.timestamp),
        resolvedBy: typeof payload.resolvedBy === 'string' ? payload.resolvedBy : row.actor,
        resolutionEvidence:
          typeof payload.resolutionEvidence === 'string' ? payload.resolutionEvidence : null,
      });
    } else if (row.event_type === EVENT_CANCELLED && current.status === 'open') {
      const payload = row.new_value;
      current = Object.freeze({
        ...current,
        status: 'cancelled',
        cancelledAt: typeof payload.cancelledAt === 'string' ? payload.cancelledAt : formatIso(row.timestamp),
        cancelledBy: typeof payload.cancelledBy === 'string' ? payload.cancelledBy : row.actor,
        cancellationReason:
          typeof payload.cancellationReason === 'string' ? payload.cancellationReason : null,
      });
    }
  }

  return { action: current, createdAuditId: createdRow.id };
}

async function loadFindingAction(
  executor: SqlExecutor,
  workspaceId: string,
  findingId: string,
) {
  const res = await executor.query<ActionAuditRow>(
    `SELECT id, entity_id, event_type, actor, new_value, timestamp
       FROM audit_record
      WHERE workspace_id = $1
        AND entity_type = $2
        AND entity_id = $3
      ORDER BY timestamp ASC, id ASC`,
    [workspaceId, ACTION_ENTITY_TYPE, findingId],
  );
  return projectActionFromEvents(res.rows);
}

async function findOpenActionByOccurrenceInExecutor(
  executor: SqlExecutor,
  workspaceId: string,
  occurrenceKey: string,
): Promise<WorkflowGovernedActionRecord | null> {
  const candidates = await executor.query<{ readonly entity_id: string }>(
    `SELECT DISTINCT entity_id
       FROM audit_record
      WHERE workspace_id = $1
        AND entity_type = $2
        AND event_type = $3
        AND COALESCE(
              new_value->>'occurrenceKey',
              'occ:' || workspace_id || ':' || COALESCE(new_value->>'ruleKey', '') || ':'
                || COALESCE(new_value->>'targetEntityType', '') || ':'
                || COALESCE(new_value->>'targetEntityId', '')
            ) = $4`,
    [workspaceId, ACTION_ENTITY_TYPE, EVENT_CREATED, occurrenceKey],
  );
  if (candidates.rows.length === 0) return null;

  const entityIds = candidates.rows.map((r) => r.entity_id);
  const res = await executor.query<ActionAuditRow>(
    `SELECT id, entity_id, event_type, actor, new_value, timestamp
       FROM audit_record
      WHERE workspace_id = $1
        AND entity_type = $2
        AND entity_id = ANY($3::text[])
      ORDER BY timestamp ASC, id ASC`,
    [workspaceId, ACTION_ENTITY_TYPE, entityIds],
  );

  const grouped = new Map<string, ActionAuditRow[]>();
  for (const row of res.rows) {
    const list = grouped.get(row.entity_id) ?? [];
    list.push(row);
    grouped.set(row.entity_id, list);
  }

  let openMatch: WorkflowGovernedActionRecord | null = null;
  for (const rows of grouped.values()) {
    const projected = projectActionFromEvents(rows);
    if (!projected || projected.action.status !== 'open') continue;
    if (
      !openMatch
      || projected.action.createdAt.localeCompare(openMatch.createdAt) < 0
      || (projected.action.createdAt === openMatch.createdAt
        && projected.action.actionId.localeCompare(openMatch.actionId) < 0)
    ) {
      openMatch = projected.action;
    }
  }
  return openMatch;
}

export async function pgFindOpenGovernedActionByOccurrenceKey(
  db: PostgresService,
  workspaceId: string,
  occurrenceKey: string,
): Promise<WorkflowGovernedActionRecord | null> {
  return findOpenActionByOccurrenceInExecutor(db, workspaceId, occurrenceKey);
}

/**
 * Append-only PostgreSQL persistence for governed internal automation actions (`audit_record`).
 * Zero UPDATE/DELETE (I-05); advisory-locked idempotency per `(workspaceId, occurrenceKey)`.
 */
export async function pgCreateInternalWorkItemAction(
  db: PostgresService,
  input: CreateGovernedActionInput,
): Promise<CreateGovernedActionResult> {
  return db.withTransaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      input.workspaceId,
      input.occurrenceKey,
    ]);

    const existingRes = await tx.query<{ readonly entity_id: string }>(
      `SELECT entity_id
         FROM audit_record
        WHERE workspace_id = $1
          AND entity_type = $2
          AND event_type = $3
          AND new_value->>'idempotencyKey' = $4
        ORDER BY timestamp ASC, id ASC
        LIMIT 1`,
      [input.workspaceId, ACTION_ENTITY_TYPE, EVENT_CREATED, input.idempotencyKey],
    );

    if (existingRes.rows.length > 0) {
      const existing = await loadFindingAction(tx, input.workspaceId, existingRes.rows[0].entity_id);
      if (existing) {
        return Object.freeze({ created: false, action: existing.action });
      }
    }

    const existingOpen = await findOpenActionByOccurrenceInExecutor(
      tx,
      input.workspaceId,
      input.occurrenceKey,
    );
    if (existingOpen) {
      return Object.freeze({ created: false, action: existingOpen });
    }

    const action: WorkflowGovernedActionRecord = Object.freeze({
      actionId: randomUUID(),
      findingId: input.findingId,
      runId: input.runId,
      workspaceId: input.workspaceId,
      actionType: input.actionType,
      status: 'open',
      ruleId: input.ruleId,
      ruleKey: input.ruleKey,
      ruleVersion: input.ruleVersion,
      leadId: input.leadId,
      targetEntityType: input.targetEntityType,
      targetEntityId: input.targetEntityId,
      windowBucket: input.windowBucket,
      occurrenceKey: input.occurrenceKey,
      idempotencyKey: input.idempotencyKey,
      serviceIdentity: input.serviceIdentity,
      capabilities: Object.freeze([...input.capabilities]),
      workerTopology: input.workerTopology,
      workItemId: input.workItemId,
      workItemCreationMode: input.workItemCreationMode,
      workItemAssignedActor: input.workItemAssignedActor ?? null,
      workItemStatus: input.workItemStatus ?? null,
      title: input.title,
      summary: input.summary,
      recommendedAction: input.recommendedAction,
      createdAt: input.createdAtIso,
      resolvedAt: null,
      resolvedBy: null,
      resolutionEvidence: null,
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
    });

    await tx.query(
      `INSERT INTO audit_record (
         id, entity_type, entity_id, workspace_id, actor, new_value, timestamp, reason, event_type
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz, $8, $9)`,
      [
        randomUUID(),
        ACTION_ENTITY_TYPE,
        action.findingId,
        input.workspaceId,
        input.serviceIdentity,
        JSON.stringify(action),
        input.createdAtIso,
        'Created governed internal follow-up WorkItem from overdue finding',
        EVENT_CREATED,
      ],
    );

    return Object.freeze({ created: true, action });
  });
}

export async function pgListGovernedActions(
  db: PostgresService,
  workspaceId: string,
  options: ListGovernedActionsOptions = {},
): Promise<readonly WorkflowGovernedActionRecord[]> {
  const limit = options.limit ?? 50;
  const res = await db.query<ActionAuditRow>(
    `SELECT id, entity_id, event_type, actor, new_value, timestamp
       FROM audit_record
      WHERE workspace_id = $1
        AND entity_type = $2
      ORDER BY timestamp ASC, id ASC`,
    [workspaceId, ACTION_ENTITY_TYPE],
  );

  const grouped = new Map<string, ActionAuditRow[]>();
  for (const row of res.rows) {
    const list = grouped.get(row.entity_id) ?? [];
    list.push(row);
    grouped.set(row.entity_id, list);
  }

  const actions: WorkflowGovernedActionRecord[] = [];
  for (const rows of grouped.values()) {
    const projected = projectActionFromEvents(rows);
    if (!projected) continue;
    if (options.status !== undefined && projected.action.status !== options.status) continue;
    actions.push(projected.action);
  }

  return Object.freeze(
    actions
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.actionId.localeCompare(a.actionId))
      .slice(0, limit),
  );
}

export async function pgResolveGovernedAction(
  db: PostgresService,
  input: ResolveGovernedActionInput,
): Promise<WorkflowGovernedActionRecord> {
  return db.withTransaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      input.workspaceId,
      `action:${input.findingId}`,
    ]);
    const loaded = await loadFindingAction(tx, input.workspaceId, input.findingId);
    if (!loaded) {
      throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Governed automation action not found');
    }
    if (loaded.action.status !== 'open') {
      throw new WorkflowAutomationError(
        'ACTION_ALREADY_TERMINAL',
        409,
        `Governed action is already ${loaded.action.status}`,
      );
    }

    const resolved: WorkflowGovernedActionRecord = Object.freeze({
      ...loaded.action,
      status: 'resolved',
      workItemStatus: input.workItemStatus ?? loaded.action.workItemStatus,
      resolvedAt: input.resolvedAtIso,
      resolvedBy: input.actorId,
      resolutionEvidence: input.resolutionEvidence,
    });

    await tx.query(
      `INSERT INTO audit_record (
         id, entity_type, entity_id, workspace_id, actor, previous_value, new_value,
         timestamp, reason, event_type, supersedes_record_id
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::timestamptz, $9, $10, $11)`,
      [
        randomUUID(),
        ACTION_ENTITY_TYPE,
        input.findingId,
        input.workspaceId,
        input.actorId,
        JSON.stringify({
          status: loaded.action.status,
          actionId: loaded.action.actionId,
          workItemId: loaded.action.workItemId,
        }),
        JSON.stringify({
          actionId: resolved.actionId,
          findingId: resolved.findingId,
          workItemId: resolved.workItemId,
          workItemCreationMode: resolved.workItemCreationMode,
          workItemStatus: resolved.workItemStatus,
          status: resolved.status,
          resolutionEvidence: resolved.resolutionEvidence,
          resolvedBy: resolved.resolvedBy,
          resolvedAt: resolved.resolvedAt,
        }),
        input.resolvedAtIso,
        input.resolutionEvidence,
        EVENT_RESOLVED,
        loaded.createdAuditId,
      ],
    );

    return resolved;
  });
}

export async function pgCancelGovernedAction(
  db: PostgresService,
  input: CancelGovernedActionInput,
): Promise<WorkflowGovernedActionRecord> {
  return db.withTransaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      input.workspaceId,
      `action:${input.findingId}`,
    ]);
    const loaded = await loadFindingAction(tx, input.workspaceId, input.findingId);
    if (!loaded) {
      throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Governed automation action not found');
    }
    if (loaded.action.status !== 'open') {
      throw new WorkflowAutomationError(
        'ACTION_ALREADY_TERMINAL',
        409,
        `Governed action is already ${loaded.action.status}`,
      );
    }

    const cancelled: WorkflowGovernedActionRecord = Object.freeze({
      ...loaded.action,
      status: 'cancelled',
      cancelledAt: input.cancelledAtIso,
      cancelledBy: input.actorId,
      cancellationReason: input.reason,
    });

    await tx.query(
      `INSERT INTO audit_record (
         id, entity_type, entity_id, workspace_id, actor, previous_value, new_value,
         timestamp, reason, event_type, supersedes_record_id
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::timestamptz, $9, $10, $11)`,
      [
        randomUUID(),
        ACTION_ENTITY_TYPE,
        input.findingId,
        input.workspaceId,
        input.actorId,
        JSON.stringify({ status: loaded.action.status, actionId: loaded.action.actionId }),
        JSON.stringify({
          actionId: cancelled.actionId,
          findingId: cancelled.findingId,
          status: cancelled.status,
          cancellationReason: cancelled.cancellationReason,
          cancelledBy: cancelled.cancelledBy,
          cancelledAt: cancelled.cancelledAt,
        }),
        input.cancelledAtIso,
        input.reason,
        EVENT_CANCELLED,
        loaded.createdAuditId,
      ],
    );

    return cancelled;
  });
}
