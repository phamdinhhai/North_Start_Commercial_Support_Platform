import { randomUUID } from 'node:crypto';
import type {
  WorkflowRuleKey,
  WorkflowTargetEntityType,
} from '../../domain/automation/workflow-automation';
import type {
  WORKFLOW_AUTOMATION_SERVICE_IDENTITY,
  WORKFLOW_WORKER_TOPOLOGY,
  WorkflowAutomationCapability,
  WorkflowGovernedActionRecord,
  WorkflowGovernedActionStatus,
  WorkflowGovernedActionType,
  WorkflowWorkItemCreationMode,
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

interface GovernedActionStateRow {
  readonly workspace_id: string;
  readonly finding_id: string;
  readonly action_id: string;
  readonly run_id: string;
  readonly action_type: WorkflowGovernedActionType;
  readonly status: WorkflowGovernedActionStatus;
  readonly rule_id: string;
  readonly rule_key: WorkflowRuleKey;
  readonly rule_version: string;
  readonly lead_id: string;
  readonly target_entity_type: WorkflowTargetEntityType;
  readonly target_entity_id: string;
  readonly window_bucket: string;
  readonly occurrence_key: string;
  readonly idempotency_key: string;
  readonly service_identity: typeof WORKFLOW_AUTOMATION_SERVICE_IDENTITY;
  readonly capabilities: readonly WorkflowAutomationCapability[] | string;
  readonly worker_topology: typeof WORKFLOW_WORKER_TOPOLOGY;
  readonly work_item_id: string | null;
  readonly work_item_creation_mode: WorkflowWorkItemCreationMode;
  readonly work_item_assigned_actor: string | null;
  readonly work_item_status: string | null;
  readonly title: string;
  readonly summary: string;
  readonly recommended_action: string;
  readonly created_at: string | Date;
  readonly resolved_at: string | Date | null;
  readonly resolved_by: string | null;
  readonly resolution_evidence: string | null;
  readonly cancelled_at: string | Date | null;
  readonly cancelled_by: string | null;
  readonly cancellation_reason: string | null;
  readonly created_audit_id: string;
}

const SELECT_STATE_COLUMNS = `
  workspace_id, finding_id, action_id, run_id, action_type, status,
  rule_id, rule_key, rule_version, lead_id, target_entity_type, target_entity_id,
  window_bucket, occurrence_key, idempotency_key, service_identity, capabilities,
  worker_topology, work_item_id, work_item_creation_mode, work_item_assigned_actor,
  work_item_status, title, summary, recommended_action, created_at,
  resolved_at, resolved_by, resolution_evidence,
  cancelled_at, cancelled_by, cancellation_reason, created_audit_id`;

function formatIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapStateRow(row: GovernedActionStateRow): WorkflowGovernedActionRecord {
  const caps = Array.isArray(row.capabilities) ? row.capabilities : [];
  return Object.freeze({
    actionId: String(row.action_id),
    findingId: String(row.finding_id),
    runId: String(row.run_id),
    workspaceId: String(row.workspace_id),
    actionType: row.action_type,
    status: row.status,
    ruleId: String(row.rule_id),
    ruleKey: row.rule_key,
    ruleVersion: String(row.rule_version),
    leadId: String(row.lead_id),
    targetEntityType: row.target_entity_type,
    targetEntityId: String(row.target_entity_id),
    windowBucket: String(row.window_bucket),
    occurrenceKey: String(row.occurrence_key),
    idempotencyKey: String(row.idempotency_key),
    serviceIdentity: row.service_identity,
    capabilities: Object.freeze([...caps]),
    workerTopology: row.worker_topology,
    workItemId: row.work_item_id ? String(row.work_item_id) : null,
    workItemCreationMode: row.work_item_creation_mode,
    workItemAssignedActor: row.work_item_assigned_actor ?? null,
    workItemStatus: row.work_item_status ?? null,
    title: String(row.title),
    summary: String(row.summary),
    recommendedAction: String(row.recommended_action),
    createdAt: formatIso(row.created_at),
    resolvedAt: row.resolved_at ? formatIso(row.resolved_at) : null,
    resolvedBy: row.resolved_by ?? null,
    resolutionEvidence: row.resolution_evidence ?? null,
    cancelledAt: row.cancelled_at ? formatIso(row.cancelled_at) : null,
    cancelledBy: row.cancelled_by ?? null,
    cancellationReason: row.cancellation_reason ?? null,
  });
}

async function selectByFindingId(
  executor: SqlExecutor,
  workspaceId: string,
  findingId: string,
  forUpdate = false,
): Promise<GovernedActionStateRow | null> {
  const res = await executor.query<GovernedActionStateRow>(
    `SELECT ${SELECT_STATE_COLUMNS}
       FROM workflow_governed_action_state
      WHERE workspace_id = $1 AND finding_id = $2
      ${forUpdate ? 'FOR UPDATE' : ''}`,
    [workspaceId, findingId],
  );
  return res.rows[0] ?? null;
}

export async function pgFindGovernedActionByFindingId(
  db: PostgresService,
  workspaceId: string,
  findingId: string,
): Promise<WorkflowGovernedActionRecord | null> {
  const row = await selectByFindingId(db, workspaceId, findingId, false);
  return row ? mapStateRow(row) : null;
}

export async function pgFindOpenGovernedActionByOccurrenceKey(
  db: PostgresService,
  workspaceId: string,
  occurrenceKey: string,
): Promise<WorkflowGovernedActionRecord | null> {
  const res = await db.query<GovernedActionStateRow>(
    `SELECT ${SELECT_STATE_COLUMNS}
       FROM workflow_governed_action_state
      WHERE workspace_id = $1
        AND occurrence_key = $2
        AND status = 'open'
      LIMIT 1`,
    [workspaceId, occurrenceKey],
  );
  return res.rows[0] ? mapStateRow(res.rows[0]) : null;
}

/**
 * Indexed PostgreSQL persistence for governed internal automation actions (AUT-01 / GR02-G-03).
 * Writes atomically to `workflow_governed_action_state` AND append-only `audit_record` (I-05)
 * inside a single transaction; zero unbounded `audit_record` scans.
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

    const byIdempotency = await tx.query<GovernedActionStateRow>(
      `SELECT ${SELECT_STATE_COLUMNS}
         FROM workflow_governed_action_state
        WHERE workspace_id = $1 AND idempotency_key = $2
        LIMIT 1`,
      [input.workspaceId, input.idempotencyKey],
    );
    if (byIdempotency.rows[0]) {
      return Object.freeze({ created: false, action: mapStateRow(byIdempotency.rows[0]) });
    }

    const byOpenOccurrence = await tx.query<GovernedActionStateRow>(
      `SELECT ${SELECT_STATE_COLUMNS}
         FROM workflow_governed_action_state
        WHERE workspace_id = $1 AND occurrence_key = $2 AND status = 'open'
        LIMIT 1`,
      [input.workspaceId, input.occurrenceKey],
    );
    if (byOpenOccurrence.rows[0]) {
      return Object.freeze({ created: false, action: mapStateRow(byOpenOccurrence.rows[0]) });
    }

    const actionId = randomUUID();
    const createdAuditId = randomUUID();
    const action: WorkflowGovernedActionRecord = Object.freeze({
      actionId,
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
        createdAuditId,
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

    await tx.query(
      `INSERT INTO workflow_governed_action_state (
         workspace_id, finding_id, action_id, run_id, action_type, status,
         rule_id, rule_key, rule_version, lead_id, target_entity_type, target_entity_id,
         window_bucket, occurrence_key, idempotency_key, service_identity, capabilities,
         worker_topology, work_item_id, work_item_creation_mode, work_item_assigned_actor,
         work_item_status, title, summary, recommended_action, created_at, created_audit_id
       )
       VALUES (
         $1, $2, $3, $4, $5, 'open',
         $6, $7, $8, $9, $10, $11,
         $12, $13, $14, $15, $16::jsonb,
         $17, $18, $19, $20,
         $21, $22, $23, $24, $25::timestamptz, $26
       )`,
      [
        input.workspaceId,
        action.findingId,
        action.actionId,
        action.runId,
        action.actionType,
        action.ruleId,
        action.ruleKey,
        action.ruleVersion,
        action.leadId,
        action.targetEntityType,
        action.targetEntityId,
        action.windowBucket,
        action.occurrenceKey,
        action.idempotencyKey,
        action.serviceIdentity,
        JSON.stringify(action.capabilities),
        action.workerTopology,
        action.workItemId,
        action.workItemCreationMode,
        action.workItemAssignedActor,
        action.workItemStatus,
        action.title,
        action.summary,
        action.recommendedAction,
        action.createdAt,
        createdAuditId,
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
  const limit = Math.max(1, Math.min(10_000, Math.floor(options.limit ?? 50)));
  if (options.status !== undefined) {
    const res = await db.query<GovernedActionStateRow>(
      `SELECT ${SELECT_STATE_COLUMNS}
         FROM workflow_governed_action_state
        WHERE workspace_id = $1 AND status = $2
        ORDER BY created_at DESC, action_id DESC
        LIMIT $3`,
      [workspaceId, options.status, limit],
    );
    return Object.freeze(res.rows.map(mapStateRow));
  }

  const res = await db.query<GovernedActionStateRow>(
    `SELECT ${SELECT_STATE_COLUMNS}
       FROM workflow_governed_action_state
      WHERE workspace_id = $1
      ORDER BY created_at DESC, action_id DESC
      LIMIT $2`,
    [workspaceId, limit],
  );
  return Object.freeze(res.rows.map(mapStateRow));
}

export async function pgResolveGovernedAction(
  db: PostgresService,
  input: ResolveGovernedActionInput,
): Promise<WorkflowGovernedActionRecord> {
  return db.withTransaction(async (tx) => {
    const row = await selectByFindingId(tx, input.workspaceId, input.findingId, true);
    if (!row) {
      throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Governed automation action not found');
    }
    if (row.status !== 'open') {
      throw new WorkflowAutomationError(
        'ACTION_ALREADY_TERMINAL',
        409,
        `Governed action is already ${row.status}`,
      );
    }

    const current = mapStateRow(row);
    const nextWorkItemStatus = input.workItemStatus ?? current.workItemStatus;
    const resolved: WorkflowGovernedActionRecord = Object.freeze({
      ...current,
      status: 'resolved',
      workItemStatus: nextWorkItemStatus,
      resolvedAt: input.resolvedAtIso,
      resolvedBy: input.actorId,
      resolutionEvidence: input.resolutionEvidence,
    });

    await tx.query(
      `UPDATE workflow_governed_action_state
          SET status = 'resolved',
              work_item_status = $3,
              resolved_at = $4::timestamptz,
              resolved_by = $5,
              resolution_evidence = $6
        WHERE workspace_id = $1 AND finding_id = $2`,
      [
        input.workspaceId,
        input.findingId,
        nextWorkItemStatus,
        input.resolvedAtIso,
        input.actorId,
        input.resolutionEvidence,
      ],
    );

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
          status: current.status,
          actionId: current.actionId,
          workItemId: current.workItemId,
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
        row.created_audit_id,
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
    const row = await selectByFindingId(tx, input.workspaceId, input.findingId, true);
    if (!row) {
      throw new WorkflowAutomationError('ACTION_NOT_FOUND', 404, 'Governed automation action not found');
    }
    if (row.status !== 'open') {
      throw new WorkflowAutomationError(
        'ACTION_ALREADY_TERMINAL',
        409,
        `Governed action is already ${row.status}`,
      );
    }

    const current = mapStateRow(row);
    const cancelled: WorkflowGovernedActionRecord = Object.freeze({
      ...current,
      status: 'cancelled',
      cancelledAt: input.cancelledAtIso,
      cancelledBy: input.actorId,
      cancellationReason: input.reason,
    });

    await tx.query(
      `UPDATE workflow_governed_action_state
          SET status = 'cancelled',
              cancelled_at = $3::timestamptz,
              cancelled_by = $4,
              cancellation_reason = $5
        WHERE workspace_id = $1 AND finding_id = $2`,
      [
        input.workspaceId,
        input.findingId,
        input.cancelledAtIso,
        input.actorId,
        input.reason,
      ],
    );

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
        JSON.stringify({ status: current.status, actionId: current.actionId }),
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
        row.created_audit_id,
      ],
    );

    return cancelled;
  });
}
