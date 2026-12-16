#!/usr/bin/env node
/**
 * CONTROLLED-PILOT-03 §5 / INT-02 — Governed Historical Duplicate WorkItem Reconciliation Apply.
 *
 * FAIL-CLOSED SAFETY GUARDRAILS:
 * - Requires ALL THREE flags: --confirm-owner-od03, --expected-fingerprint <sha256>, --workspace <id>.
 *   Missing/invalid guards abort with exit code 2 and ZERO DB connections/writes.
 * - Executes inside ONE PostgreSQL transaction with advisory locks (`pg_advisory_xact_lock`),
 *   row-level `FOR UPDATE`, and live SHA-256 fingerprint verification (ROLLBACK + exit 2 on drift).
 * - Non-destructive (I-05): transitions duplicates to `'cancelled'` + appends `audit_record` entries.
 *   NEVER executes `DELETE` and NEVER marks `'completed'`.
 * - Backfills `automation_occurrence_key` on retained canonical rows and verifies
 *   `idx_pilot_work_item_active_occurrence` holds before COMMIT.
 * - NEVER prints database credentials, passwords, or raw connection strings.
 */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import {
  buildOccurrenceKey,
  loadReconciliationInventory,
  resolveConnectionConfig,
} from './reconcile-duplicate-workitems-dry-run.mjs';

const ALLOWED_RULES = new Set(['UNASSIGNED_LEAD_ALERT', 'OVERDUE_WORKITEM_ESCALATION']);
const SHA256_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_ACTOR = 'owner:od-03-governed-repair';
const DEFAULT_REASON =
  'OD-03 governed historical duplicate WorkItem reconciliation (append-audited cancellation; canonical retained)';

class GuardFailureError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.code = code;
    this.details = details;
    this.exitCode = 2;
  }
}

export function parseApplyArgs(argv) {
  let confirmOwnerOd03 = false;
  let expectedFingerprint = '';
  let workspaceId = '';
  let ruleKey = 'UNASSIGNED_LEAD_ALERT';
  let actor = DEFAULT_ACTOR;
  let reason = DEFAULT_REASON;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--confirm-owner-od03') confirmOwnerOd03 = true;
    else if (arg === '--expected-fingerprint' && argv[i + 1]) expectedFingerprint = argv[++i].trim().toLowerCase();
    else if (arg === '--workspace' && argv[i + 1]) workspaceId = argv[++i].trim();
    else if (arg === '--rule' && argv[i + 1]) ruleKey = argv[++i].trim();
    else if (arg === '--actor' && argv[i + 1]) actor = argv[++i].trim();
    else if (arg === '--reason' && argv[i + 1]) reason = argv[++i].trim();
    else if (arg === '--json') json = true;
  }
  return { confirmOwnerOd03, expectedFingerprint, workspaceId, ruleKey, actor, reason, json };
}

function assertFailClosedGuards(args) {
  const missing = [];
  if (!args.confirmOwnerOd03) missing.push('--confirm-owner-od03');
  if (!args.workspaceId) missing.push('--workspace <id>');
  if (!args.expectedFingerprint) missing.push('--expected-fingerprint <sha256>');
  if (missing.length > 0) {
    throw new GuardFailureError(
      'MISSING_REQUIRED_GUARD',
      `Fail-closed abort (0 DB writes): missing required argument(s): ${missing.join(', ')}`,
      { missing },
    );
  }
  if (!SHA256_RE.test(args.expectedFingerprint)) {
    throw new GuardFailureError('INVALID_FINGERPRINT_FORMAT', 'Fail-closed abort (0 DB writes): --expected-fingerprint must be 64-char hex SHA-256');
  }
  if (!ALLOWED_RULES.has(args.ruleKey)) {
    throw new GuardFailureError('UNSUPPORTED_RULE_KEY', `Fail-closed abort (0 DB writes): unsupported --rule "${args.ruleKey}"`);
  }
  if (!args.actor || args.actor.length > 256 || /[\u0000-\u001f\u007f]/.test(args.actor)) {
    throw new GuardFailureError('INVALID_ACTOR', 'Fail-closed abort (0 DB writes): invalid --actor');
  }
  if (!args.reason || args.reason.length > 500 || /[\u0000-\u001f\u007f]/.test(args.reason)) {
    throw new GuardFailureError('INVALID_REASON', 'Fail-closed abort (0 DB writes): invalid --reason');
  }
}

async function captureWorkspaceSnapshot(client, workspaceId, ruleKey) {
  const rulePrefix = `[${ruleKey}]%`;
  const countsRes = await client.query(
    `SELECT
       count(*)::int AS workspace_total_work_items,
       count(*) FILTER (WHERE status IN ('open', 'proposed', 'accepted', 'awaiting-external'))::int AS workspace_active_open_work_items,
       count(*) FILTER (WHERE status = 'completed')::int AS workspace_completed_work_items,
       count(*) FILTER (WHERE status = 'cancelled')::int AS workspace_cancelled_work_items,
       count(*) FILTER (
         WHERE origin = 'policy-sla' AND status IN ('open', 'proposed', 'accepted') AND COALESCE(reason, '') LIKE $2
       )::int AS matching_active_rule_work_items
     FROM pilot_work_item WHERE workspace_id = $1`,
    [workspaceId, rulePrefix],
  );
  const exclRes = await client.query(
    `SELECT count(*)::int AS excluded_legitimate_work_items
       FROM pilot_work_item w
      WHERE NOT (w.workspace_id = $1 AND w.origin = 'policy-sla' AND COALESCE(w.reason, '') LIKE $2)`,
    [workspaceId, rulePrefix],
  );
  const openActionsRes = await client.query(
    `SELECT count(DISTINCT a.entity_id)::int AS open_governed_actions
       FROM audit_record a
      WHERE a.workspace_id = $1
        AND a.entity_type = 'workflow-automation-action'
        AND a.event_type = 'workflow_automation_action_created'
        AND a.new_value->>'ruleKey' = $2
        AND NOT EXISTS (
          SELECT 1 FROM audit_record t
           WHERE t.workspace_id = $1 AND t.entity_type = 'workflow-automation-action' AND t.entity_id = a.entity_id
             AND t.event_type IN ('workflow_automation_action_resolved', 'workflow_automation_action_cancelled')
        )`,
    [workspaceId, ruleKey],
  );
  const c = countsRes.rows[0];
  return {
    workspaceTotalWorkItems: c.workspace_total_work_items,
    workspaceActiveOpenWorkItems: c.workspace_active_open_work_items,
    workspaceCompletedWorkItems: c.workspace_completed_work_items,
    workspaceCancelledWorkItems: c.workspace_cancelled_work_items,
    matchingActiveRuleWorkItems: c.matching_active_rule_work_items,
    excludedLegitimateWorkItems: exclRes.rows[0].excluded_legitimate_work_items,
    openGovernedActionsForRule: openActionsRes.rows[0].open_governed_actions,
  };
}

async function verifyMigration056(client) {
  const res = await client.query(
    `SELECT i.indisvalid, i.indisready, c.relname AS index_name
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'idx_pilot_work_item_active_occurrence'`,
  );
  const row = res.rows[0];
  if (!row || !row.indisvalid || !row.indisready) {
    throw new GuardFailureError(
      'MIGRATION_056_REQUIRED',
      'Fail-closed abort (0 DB writes): active partial unique index idx_pilot_work_item_active_occurrence is missing or invalid',
    );
  }
  return { indexName: row.index_name, valid: Boolean(row.indisvalid), ready: Boolean(row.indisready) };
}

async function cancelDuplicatesInTx(client, { workspaceId, actor, reason, executedAtIso, expectedFingerprint, duplicateItems, retainedByLead }) {
  const duplicateIds = duplicateItems.map((i) => i.workItemId);
  if (duplicateIds.length === 0) return { cancelledWorkItemCount: 0, cancelledGovernedActionCount: 0 };

  const updRes = await client.query(
    `UPDATE pilot_work_item
        SET status = 'cancelled'
      WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND origin = 'policy-sla'
        AND status IN ('open', 'proposed', 'accepted')`,
    [workspaceId, duplicateIds],
  );
  if (updRes.rowCount !== duplicateIds.length) {
    throw new Error(`Expected to cancel ${duplicateIds.length} duplicate WorkItems, updated ${updRes.rowCount}`);
  }

  const auditIds = [];
  const entityIds = [];
  const prevValues = [];
  const newValues = [];
  for (const dup of duplicateItems) {
    const retained = retainedByLead.get(dup.leadId);
    auditIds.push(randomUUID());
    entityIds.push(dup.workItemId);
    prevValues.push(JSON.stringify({
      workItemId: dup.workItemId, leadId: dup.leadId, status: dup.status,
      origin: 'policy-sla', actor: dup.actor, automationOccurrenceKey: dup.automationOccurrenceKey,
    }));
    newValues.push(JSON.stringify({
      workItemId: dup.workItemId, leadId: dup.leadId, status: 'cancelled',
      retainedCanonicalWorkItemId: retained.workItemId, occurrenceKey: retained.occurrenceKey,
      reconciliationGate: 'OD-03', inventoryFingerprint: expectedFingerprint,
      cancelledBy: actor, cancelledAt: executedAtIso, reason,
    }));
  }

  await client.query(
    `INSERT INTO audit_record (
       id, entity_type, entity_id, workspace_id, actor, previous_value, new_value, timestamp, reason, event_type
     )
     SELECT t.audit_id::uuid, 'commercial-event', t.entity_id, $1, $2, t.prev_val::jsonb, t.new_val::jsonb,
            $3::timestamptz, $4, 'work_cancelled_governed_reconciliation'
       FROM unnest($5::text[], $6::text[], $7::text[], $8::text[]) AS t(audit_id, entity_id, prev_val, new_val)`,
    [workspaceId, actor, executedAtIso, reason, auditIds, entityIds, prevValues, newValues],
  );

  const openActionsRes = await client.query(
    `SELECT a.id::text AS created_audit_id, a.entity_id AS finding_id,
            a.new_value->>'actionId' AS action_id, a.new_value->>'workItemId' AS work_item_id, a.new_value->>'leadId' AS lead_id
       FROM audit_record a
      WHERE a.workspace_id = $1 AND a.entity_type = 'workflow-automation-action'
        AND a.event_type = 'workflow_automation_action_created' AND (a.new_value->>'workItemId') = ANY($2::text[])
        AND NOT EXISTS (
          SELECT 1 FROM audit_record t
           WHERE t.workspace_id = $1 AND t.entity_type = 'workflow-automation-action' AND t.entity_id = a.entity_id
             AND t.event_type IN ('workflow_automation_action_resolved', 'workflow_automation_action_cancelled')
        )
      ORDER BY a.timestamp ASC, a.id ASC`,
    [workspaceId, duplicateIds],
  );

  if (openActionsRes.rows.length > 0) {
    const actAuditIds = [];
    const actFindingIds = [];
    const actPrevValues = [];
    const actNewValues = [];
    const actSupersedesIds = [];
    for (const row of openActionsRes.rows) {
      const retained = retainedByLead.get(row.lead_id);
      actAuditIds.push(randomUUID());
      actFindingIds.push(row.finding_id);
      actSupersedesIds.push(row.created_audit_id);
      actPrevValues.push(JSON.stringify({ status: 'open', actionId: row.action_id, workItemId: row.work_item_id }));
      actNewValues.push(JSON.stringify({
        actionId: row.action_id, findingId: row.finding_id, workItemId: row.work_item_id, status: 'cancelled',
        retainedCanonicalWorkItemId: retained?.workItemId ?? null, reconciliationGate: 'OD-03',
        inventoryFingerprint: expectedFingerprint, cancellationReason: reason, cancelledBy: actor, cancelledAt: executedAtIso,
      }));
    }
    await client.query(
      `INSERT INTO audit_record (
         id, entity_type, entity_id, workspace_id, actor, previous_value, new_value,
         timestamp, reason, event_type, supersedes_record_id
       )
       SELECT t.audit_id::uuid, 'workflow-automation-action', t.finding_id, $1, $2, t.prev_val::jsonb, t.new_val::jsonb,
              $3::timestamptz, $4, 'workflow_automation_action_cancelled', t.supersedes_id
         FROM unnest($5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
           AS t(audit_id, finding_id, prev_val, new_val, supersedes_id)`,
      [workspaceId, actor, executedAtIso, reason, actAuditIds, actFindingIds, actPrevValues, actNewValues, actSupersedesIds],
    );
    const hasStateTable = (await client.query(`SELECT to_regclass('public.workflow_governed_action_state') AS rel`)).rows[0]?.rel;
    if (hasStateTable) {
      await client.query(
        `UPDATE workflow_governed_action_state
            SET status = 'cancelled',
                cancelled_at = $3::timestamptz,
                cancelled_by = $4,
                cancellation_reason = $5
          WHERE workspace_id = $1
            AND finding_id = ANY($2::text[])
            AND status = 'open'`,
        [workspaceId, actFindingIds, executedAtIso, actor, reason],
      );
    }
  }
  return { cancelledWorkItemCount: updRes.rowCount, cancelledGovernedActionCount: openActionsRes.rows.length };
}

async function syncRetainedActionsToStateInTx(client, { workspaceId, retainedItems }) {
  const hasStateTable = (await client.query(`SELECT to_regclass('public.workflow_governed_action_state') AS rel`)).rows[0]?.rel;
  if (!hasStateTable || retainedItems.length === 0) return;
  const retainedWorkIds = retainedItems.map((i) => i.workItemId);
  await client.query(
    `INSERT INTO workflow_governed_action_state (
       workspace_id, finding_id, action_id, run_id, action_type, status,
       rule_id, rule_key, rule_version, lead_id, target_entity_type, target_entity_id,
       window_bucket, occurrence_key, idempotency_key, service_identity, capabilities,
       worker_topology, work_item_id, work_item_creation_mode, work_item_assigned_actor,
       work_item_status, title, summary, recommended_action, created_at, created_audit_id
     )
     SELECT DISTINCT ON (a.workspace_id, a.entity_id)
       a.workspace_id,
       a.entity_id,
       COALESCE(NULLIF(a.new_value->>'actionId', '')::uuid, a.id),
       COALESCE(NULLIF(a.new_value->>'runId', ''), 'legacy-run'),
       'CREATE_INTERNAL_WORK_ITEM',
       'open',
       COALESCE(NULLIF(a.new_value->>'ruleId', ''), 'legacy-rule'),
       COALESCE(NULLIF(a.new_value->>'ruleKey', ''), 'UNASSIGNED_LEAD_ALERT'),
       COALESCE(NULLIF(a.new_value->>'ruleVersion', ''), 'v1'),
       COALESCE(NULLIF(a.new_value->>'leadId', ''), a.entity_id),
       COALESCE(NULLIF(a.new_value->>'targetEntityType', ''), 'lead'),
       COALESCE(NULLIF(a.new_value->>'targetEntityId', ''), a.entity_id),
       COALESCE(NULLIF(a.new_value->>'windowBucket', ''), '0'),
       COALESCE(
         NULLIF(a.new_value->>'occurrenceKey', ''),
         'occ:' || a.workspace_id || ':' || COALESCE(a.new_value->>'ruleKey', '') || ':'
           || COALESCE(a.new_value->>'targetEntityType', '') || ':'
           || COALESCE(a.new_value->>'targetEntityId', '')
       ),
       COALESCE(NULLIF(a.new_value->>'idempotencyKey', ''), 'legacy:' || a.entity_id),
       COALESCE(NULLIF(a.new_value->>'serviceIdentity', ''), 'system:workflow-automation'),
       COALESCE(a.new_value->'capabilities', '[]'::jsonb),
       COALESCE(NULLIF(a.new_value->>'workerTopology', ''), 'single_worker_verified'),
       NULLIF(a.new_value->>'workItemId', ''),
       CASE WHEN a.new_value->>'workItemCreationMode' = 'authoritative_pilot_work_item'
         THEN 'authoritative_pilot_work_item' ELSE 'audit_proposal_only' END,
       NULLIF(a.new_value->>'workItemAssignedActor', ''),
       NULLIF(a.new_value->>'workItemStatus', ''),
       COALESCE(NULLIF(a.new_value->>'title', ''), 'Governed Follow-Up'),
       COALESCE(NULLIF(a.new_value->>'summary', ''), ''),
       COALESCE(NULLIF(a.new_value->>'recommendedAction', ''), ''),
       COALESCE(NULLIF(a.new_value->>'createdAt', '')::timestamptz, a.timestamp),
       a.id
     FROM audit_record a
     WHERE a.workspace_id = $1
       AND a.entity_type = 'workflow-automation-action'
       AND a.event_type = 'workflow_automation_action_created'
       AND (a.new_value->>'workItemId') = ANY($2::text[])
       AND NOT EXISTS (
         SELECT 1 FROM audit_record t
          WHERE t.workspace_id = $1 AND t.entity_type = 'workflow-automation-action' AND t.entity_id = a.entity_id
            AND t.event_type IN ('workflow_automation_action_resolved', 'workflow_automation_action_cancelled')
       )
     ORDER BY a.workspace_id, a.entity_id, a.timestamp ASC, a.id ASC
     ON CONFLICT DO NOTHING`,
    [workspaceId, retainedWorkIds],
  );
}

async function backfillRetainedKeysInTx(client, { workspaceId, ruleKey, actor, reason, executedAtIso, expectedFingerprint, retainedItems }) {
  const backfilled = [];
  for (const retained of retainedItems) {
    const occKey = buildOccurrenceKey(workspaceId, ruleKey, retained.leadId);
    if (retained.automationOccurrenceKey === occKey) continue;
    const bfRes = await client.query(
      `UPDATE pilot_work_item SET automation_occurrence_key = $3
        WHERE workspace_id = $1 AND id = $2::uuid AND status IN ('open', 'proposed', 'accepted')`,
      [workspaceId, retained.workItemId, occKey],
    );
    if (bfRes.rowCount !== 1) {
      throw new Error(`Failed to backfill automation_occurrence_key on retained WorkItem ${retained.workItemId}`);
    }
    await client.query(
      `INSERT INTO audit_record (
         id, entity_type, entity_id, workspace_id, actor, previous_value, new_value, timestamp, reason, event_type
       )
       VALUES ($1::uuid, 'commercial-event', $2, $3, $4, $5::jsonb, $6::jsonb, $7::timestamptz, $8, 'work_occurrence_key_backfilled')`,
      [
        randomUUID(), retained.workItemId, workspaceId, actor,
        JSON.stringify({ workItemId: retained.workItemId, leadId: retained.leadId, automationOccurrenceKey: retained.automationOccurrenceKey }),
        JSON.stringify({ workItemId: retained.workItemId, leadId: retained.leadId, automationOccurrenceKey: occKey, reconciliationGate: 'OD-03', inventoryFingerprint: expectedFingerprint }),
        executedAtIso, reason,
      ],
    );
    backfilled.push({ leadId: retained.leadId, workItemId: retained.workItemId, automationOccurrenceKey: occKey });
  }
  return backfilled;
}

export async function runGovernedRepairApply(args) {
  assertFailClosedGuards(args);
  const { workspaceId, ruleKey, expectedFingerprint, actor, reason } = args;
  const { clientOptions, target } = resolveConnectionConfig();
  const executedAtIso = new Date().toISOString();
  const rulePrefix = `[${ruleKey}]%`;

  const client = new Client({ ...clientOptions, connectionTimeoutMillis: 5_000, query_timeout: 30_000 });
  await client.connect();
  let inTx = false;
  try {
    await client.query('BEGIN');
    inTx = true;
    await client.query(`SET LOCAL statement_timeout = '30000'`);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [workspaceId, `reconcile-duplicates:${ruleKey}`]);

    const indexCheck = await verifyMigration056(client);
    await client.query(
      `SELECT id FROM pilot_work_item
        WHERE workspace_id = $1 AND origin = 'policy-sla' AND status IN ('open', 'proposed', 'accepted')
          AND COALESCE(reason, '') LIKE $2
        ORDER BY id ASC FOR UPDATE`,
      [workspaceId, rulePrefix],
    );

    const before = await captureWorkspaceSnapshot(client, workspaceId, ruleKey);
    const liveInventory = await loadReconciliationInventory(client, { workspaceId, ruleKey });

    const occurrenceKeys = liveInventory.leads.map((l) => l.retainedOccurrenceKey).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const occKey of occurrenceKeys) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [workspaceId, occKey]);
    }

    if (liveInventory.inventoryFingerprint !== expectedFingerprint) {
      await client.query('ROLLBACK');
      inTx = false;
      throw new GuardFailureError(
        'FINGERPRINT_MISMATCH',
        'Fail-closed abort (0 DB writes): live inventory fingerprint does not match --expected-fingerprint',
        { expectedFingerprint, liveFingerprint: liveInventory.inventoryFingerprint, liveTotals: liveInventory.totals },
      );
    }

    const retainedByLead = new Map(
      liveInventory.leads.map((l) => [l.leadId, { workItemId: l.retainedCanonicalWorkItemId, occurrenceKey: l.retainedOccurrenceKey }]),
    );
    const duplicateItems = liveInventory.items.filter((i) => !i.isRetained);
    const retainedItems = liveInventory.items.filter((i) => i.isRetained);

    const { cancelledWorkItemCount, cancelledGovernedActionCount } = await cancelDuplicatesInTx(client, {
      workspaceId, actor, reason, executedAtIso, expectedFingerprint, duplicateItems, retainedByLead,
    });
    const backfilledOccurrenceKeys = await backfillRetainedKeysInTx(client, {
      workspaceId, ruleKey, actor, reason, executedAtIso, expectedFingerprint, retainedItems,
    });
    await syncRetainedActionsToStateInTx(client, { workspaceId, retainedItems });

    const dupActiveOccRes = await client.query(
      `SELECT automation_occurrence_key, count(*)::int AS cnt FROM pilot_work_item
        WHERE workspace_id = $1 AND status IN ('open', 'proposed', 'accepted') AND automation_occurrence_key IS NOT NULL
        GROUP BY automation_occurrence_key HAVING count(*) > 1`,
      [workspaceId],
    );
    if (dupActiveOccRes.rows.length > 0) {
      throw new Error('Post-repair uniqueness violation detected on active automation_occurrence_key');
    }

    const after = await captureWorkspaceSnapshot(client, workspaceId, ruleKey);
    if (after.workspaceTotalWorkItems !== before.workspaceTotalWorkItems) {
      throw new Error('Invariant violation: total WorkItem row count changed (physical delete forbidden)');
    }
    if (after.workspaceCompletedWorkItems !== before.workspaceCompletedWorkItems) {
      throw new Error('Invariant violation: completed WorkItem count changed (fake completion forbidden)');
    }
    if (after.excludedLegitimateWorkItems !== before.excludedLegitimateWorkItems) {
      throw new Error('Invariant violation: excluded legitimate WorkItem count changed');
    }

    await client.query('COMMIT');
    inTx = false;

    return {
      mode: 'GOVERNED_REPAIR_APPLIED',
      executedAt: executedAtIso,
      mutationPerformed: true,
      target,
      scope: { workspaceId, ruleKey, actor },
      expectedFingerprint,
      liveFingerprint: liveInventory.inventoryFingerprint,
      before,
      after,
      cancelledWorkItemCount,
      cancelledGovernedActionCount,
      retainedCanonicalCount: retainedItems.length,
      backfilledOccurrenceKeys,
      indexVerification: { ...indexCheck, duplicateActiveOccurrenceKeys: 0 },
    };
  } catch (err) {
    if (inTx) await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseApplyArgs(process.argv.slice(2));
  runGovernedRepairApply(args)
    .then((report) => {
      if (args.json) {
        console.log(JSON.stringify(report, null, 2));
        return;
      }
      console.log(
        `[GOVERNED REPAIR APPLIED] target=${report.target.host}:${report.target.port}/${report.target.database} `
        + `workspace=${report.scope.workspaceId} rule=${report.scope.ruleKey} `
        + `activeOpen=${report.before.workspaceActiveOpenWorkItems}->${report.after.workspaceActiveOpenWorkItems} `
        + `cancelled=${report.cancelledWorkItemCount} backfilledKeys=${report.backfilledOccurrenceKeys.length} `
        + `totalRowsPreserved=${report.after.workspaceTotalWorkItems}`,
      );
    })
    .catch((err) => {
      const exitCode = err instanceof GuardFailureError ? err.exitCode : 1;
      if (args.json) {
        console.error(JSON.stringify({
          mode: 'GOVERNED_REPAIR_ABORTED',
          mutationPerformed: false,
          code: err instanceof GuardFailureError ? err.code : 'REPAIR_ERROR',
          message: err instanceof Error ? err.message : String(err),
          details: err instanceof GuardFailureError ? err.details : undefined,
        }, null, 2));
      } else {
        console.error(err instanceof Error ? err.message : String(err));
      }
      process.exitCode = exitCode;
    });
}
