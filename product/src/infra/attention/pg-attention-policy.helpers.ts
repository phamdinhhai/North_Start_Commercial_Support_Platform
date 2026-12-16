/**
 * R4.16.4 Native Conversation Attention — PostgreSQL SLA Policy Persistence Helpers.
 */

import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ContentDigester } from '../../ports/content-digester';
import {
  ConversationAttentionError,
  type ConfigureAttentionSlaPolicyInput,
} from '../../ports/conversation-attention';
import type { AttentionDomainEvent } from '../../domain/attention/attention-obligation';
import {
  applyPolicyRevisionToOpenObligation,
  type AttentionSlaPolicySnapshot,
} from '../../domain/attention/timezone-policy';
import { applyComputedDeadline } from '../../domain/attention/working-time';
import type { SqlExecutor } from '../postgres/postgres.service';
import { rowToObligation, type ObligationRow } from './pg-attention.mappers';
import {
  insertAttentionEvents,
  loadActivePolicyTx,
  lookupIdempotentCommand,
  persistObligation,
  recordAttentionCommand,
  writeAttentionAudit,
} from './pg-attention.helpers';

export async function configurePolicyInTx(
  tx: SqlExecutor,
  ctx: AuthContext,
  input: ConfigureAttentionSlaPolicyInput,
  commandPayload: string,
  digester: ContentDigester,
): Promise<AttentionSlaPolicySnapshot> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    JSON.stringify(['attention-policy', ctx.workspaceId]),
  ]);

  const replay = await lookupIdempotentCommand<AttentionSlaPolicySnapshot>(
    tx,
    ctx,
    input.idempotencyKey,
    'configure_policy',
    commandPayload,
    digester,
  );
  if (replay) return replay;

  const current = await loadActivePolicyTx(tx, ctx.workspaceId);
  const currentRevision = current?.policyRevision ?? 0;
  if (currentRevision !== input.expectedRevision) {
    throw new ConversationAttentionError(
      'POLICY_REVISION_CONFLICT',
      409,
      `Expected policy revision ${input.expectedRevision}, actual ${currentRevision}`,
    );
  }

  const policyId = current?.policyId ?? randomUUID();
  const snapshotId = randomUUID();
  const nextRevision = currentRevision + 1;

  const breachWarningElapsedSeconds = input.breachWarningElapsedSeconds ?? null;

  await tx.query(
    `INSERT INTO attention_sla_policy_revision(
       id, workspace_id, policy_id, policy_revision, enabled, clock_mode, revision_strategy,
       dst_ambiguity_policy, archive_policy, next_response_mode, first_response_target_seconds,
       next_response_target_seconds, breach_warning_ratio_percent, breach_warning_elapsed_seconds,
       iana_timezone, weekly_schedule, holiday_overrides, created_by
     ) VALUES ($1::uuid,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18)`,
    [
      snapshotId,
      ctx.workspaceId,
      policyId,
      nextRevision,
      input.enabled,
      input.clockMode,
      input.revisionStrategy,
      input.dstAmbiguityPolicy,
      input.archivePolicy,
      input.nextResponseMode,
      input.firstResponseTargetSeconds,
      input.nextResponseTargetSeconds,
      input.breachWarningRatioPercent,
      breachWarningElapsedSeconds,
      input.ianaTimezone,
      JSON.stringify(input.weeklySchedule),
      JSON.stringify(input.holidayOverrides),
      ctx.userId,
    ],
  );

  if (current === null) {
    await tx.query(
      `INSERT INTO attention_sla_policy(workspace_id, policy_id, active_revision_id, active_policy_revision, updated_by)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5)`,
      [ctx.workspaceId, policyId, snapshotId, nextRevision, ctx.userId],
    );
  } else {
    await tx.query(
      `UPDATE attention_sla_policy SET active_revision_id=$2::uuid, active_policy_revision=$3, updated_by=$4
        WHERE workspace_id = $1`,
      [ctx.workspaceId, snapshotId, nextRevision, ctx.userId],
    );
  }

  const snapshot: AttentionSlaPolicySnapshot = {
    snapshotId,
    policyId,
    workspaceId: ctx.workspaceId,
    policyRevision: nextRevision,
    enabled: input.enabled,
    clockMode: input.clockMode,
    revisionStrategy: input.revisionStrategy,
    dstAmbiguityPolicy: input.dstAmbiguityPolicy,
    archivePolicy: input.archivePolicy,
    nextResponseMode: input.nextResponseMode,
    firstResponseTargetSeconds: input.firstResponseTargetSeconds,
    nextResponseTargetSeconds: input.nextResponseTargetSeconds,
    breachWarningRatioPercent: input.breachWarningRatioPercent,
    breachWarningElapsedSeconds,
    ianaTimezone: input.ianaTimezone,
    weeklySchedule: input.weeklySchedule,
    holidayOverrides: input.holidayOverrides,
  };

  // Reconcile open obligations in deterministic order without duplicating active rows (ATT-05, C-08).
  const openRows = await tx.query<ObligationRow>(
    `SELECT * FROM attention_obligation
      WHERE workspace_id = $1
        AND lifecycle_state IN ('OPEN_UNSCHEDULED','OPEN_SCHEDULED','BREACHING','UNKNOWN')
      ORDER BY id ASC FOR UPDATE`,
    [ctx.workspaceId],
  );
  const nowIso = new Date().toISOString();
  for (const row of openRows.rows) {
    const openObl = rowToObligation(row);
    const applied = applyPolicyRevisionToOpenObligation({
      obligation: openObl,
      nextPolicy: snapshot,
      actorId: ctx.userId,
    });
    if (applied.events.length === 0) continue;
    let updated = applied.obligation;
    const events: AttentionDomainEvent[] = [...applied.events];
    if (applied.recomputeRequired) {
      const d = applyComputedDeadline({ obligation: updated, policy: snapshot, asOfIso: nowIso });
      updated = { ...d.obligation, revision: applied.obligation.revision };
      events.push(...d.events);
    }
    await persistObligation(tx, openObl, updated);
    await insertAttentionEvents(tx, events, null);
  }

  const digest = await recordAttentionCommand(
    tx,
    ctx,
    {
      commandId: input.idempotencyKey,
      obligationId: null,
      operation: 'configure_policy',
      commandPayload,
      resultSnapshot: snapshot,
    },
    digester,
  );
  await writeAttentionAudit(
    tx,
    ctx,
    'attention-sla-policy',
    snapshotId,
    'attention.policy.configured',
    {
      policyId,
      snapshotId,
      policyRevision: nextRevision,
      enabled: input.enabled,
      clockMode: input.clockMode,
      revisionStrategy: input.revisionStrategy,
      dstAmbiguityPolicy: input.dstAmbiguityPolicy,
      breachWarningRatioPercent: input.breachWarningRatioPercent,
      breachWarningElapsedSeconds,
      ianaTimezone: input.ianaTimezone,
      digestKid: digest.kid,
    },
    current ? { snapshotId: current.snapshotId, policyRevision: current.policyRevision } : null,
  );
  return snapshot;
}
