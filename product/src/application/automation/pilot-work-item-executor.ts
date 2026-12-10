import { createHash } from 'node:crypto';
import { UNKNOWN_SENTINEL } from '../../domain/unknown-states/unknown-states';
import type { PilotLoopStore } from '../../ports/pilot-loop.store';
import {
  PilotDomainError,
  PilotStaleVersionError,
  type PilotLoopState,
  type WorkItem,
  type WorkStatus,
} from '../../ports/pilot-loop.types';
import type {
  WorkflowWorkItemExecutionInput,
  WorkflowWorkItemExecutionResult,
  WorkflowWorkItemExecutor,
  WorkflowWorkItemStatusSnapshot,
} from '../../ports/workflow-automation';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_STALE_VERSION_RETRIES = 3;

function isActiveWorkStatus(status: WorkStatus): boolean {
  return status === 'open' || status === 'proposed' || status === 'accepted';
}

function isRetryableOccurrenceConflict(error: unknown): boolean {
  if (error instanceof PilotStaleVersionError) return true;
  if (error instanceof PilotDomainError && error.code === 'IDEMPOTENCY_CONFLICT') return true;
  if (error && typeof error === 'object') {
    const pgErr = error as { readonly code?: unknown; readonly constraint?: unknown };
    if (pgErr.code === '23505' && pgErr.constraint === 'idx_pilot_work_item_active_occurrence') {
      return true;
    }
  }
  return false;
}

/**
 * Derives a deterministic RFC 4122 UUID from a governed action's idempotency key so
 * `pilot_work_item.id` (UUID primary key) is identical across retries and worker restarts.
 */
export function deriveDeterministicWorkItemId(idempotencyKey: string): string {
  const digest = createHash('sha256')
    .update(`workflow_automation:pilot_work_item:${idempotencyKey}`, 'utf8')
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function auditProposalOnlyResult(): WorkflowWorkItemExecutionResult {
  return Object.freeze({
    workItemId: null,
    workItemCreationMode: 'audit_proposal_only' as const,
    created: false,
    assignedActor: null,
    workItemStatus: null,
  });
}

function resolveTargetAssignee(
  state: PilotLoopState,
  serviceIdentity: string,
): { readonly actor: string; readonly status: WorkStatus } {
  const owner = state.ownerUserId?.trim();
  if (owner) {
    return { actor: owner, status: 'open' };
  }
  const recipient = state.handoffRecipient?.trim();
  if (recipient) {
    return { actor: recipient, status: 'proposed' };
  }
  return { actor: serviceIdentity, status: 'open' };
}

/**
 * Authoritative bridge from Workflow Automation to the Pilot WorkItem store (§14).
 *
 * Guardrails:
 * - Creates at most ONE real `PilotWorkItem` per deterministic `idempotencyKey` (zero duplicates
 *   on replay or worker restart; never overwrites a completed WorkItem).
 * - Enforces workspace isolation (I-09) and skips closed Leads (`Won`/`Lost`).
 * - Never mutates `lead.status`, `ownerUserId`, `handoff`, or `outcomes` (I-03).
 * - Honestly degrades to `audit_proposal_only` when the target Lead is not in `PilotLoopStore`.
 */
export class PilotWorkItemExecutor implements WorkflowWorkItemExecutor {
  constructor(private readonly pilotStore: PilotLoopStore) {}

  async createOrGetWorkItem(
    input: WorkflowWorkItemExecutionInput,
  ): Promise<WorkflowWorkItemExecutionResult> {
    if (!UUID_RE.test(input.leadId)) {
      return auditProposalOnlyResult();
    }

    const deterministicWorkItemId = deriveDeterministicWorkItemId(input.idempotencyKey);

    for (let attempt = 0; attempt < MAX_STALE_VERSION_RETRIES; attempt += 1) {
      const state = await this.pilotStore.load(input.leadId);
      if (!state || state.lead.workspaceId !== input.workspaceId) {
        return auditProposalOnlyResult();
      }

      const existing = state.workItems.find((item) => item.id === deterministicWorkItemId);
      if (existing) {
        return Object.freeze({
          workItemId: existing.id,
          workItemCreationMode: 'authoritative_pilot_work_item' as const,
          created: false,
          assignedActor: existing.actor,
          workItemStatus: existing.status,
        });
      }

      // Primary typed occurrence-key deduplication across rolling worker windows (CP-03 §4)
      const activeByOccurrence = state.workItems.find(
        (item) =>
          isActiveWorkStatus(item.status)
          && item.automationOccurrenceKey === input.occurrenceKey,
      );
      if (activeByOccurrence) {
        return Object.freeze({
          workItemId: activeByOccurrence.id,
          workItemCreationMode: 'authoritative_pilot_work_item' as const,
          created: false,
          assignedActor: activeByOccurrence.actor,
          workItemStatus: activeByOccurrence.status,
        });
      }

      // Safe fallback ONLY for legacy pre-056 rows (`automationOccurrenceKey == null`).
      // Never collapses distinct overdue WorkItems on the same Lead by coarse rule prefix.
      const legacyRulePrefix = `[${input.ruleKey}]`;
      const activeLegacy = state.workItems.find(
        (item) =>
          item.automationOccurrenceKey == null
          && item.origin === 'policy-sla'
          && isActiveWorkStatus(item.status)
          && (
            (input.ruleKey === 'UNASSIGNED_LEAD_ALERT' && (item.reason ?? '').startsWith(legacyRulePrefix))
            || (item.reason ?? '').includes(input.occurrenceKey)
          ),
      );
      if (activeLegacy) {
        return Object.freeze({
          workItemId: activeLegacy.id,
          workItemCreationMode: 'authoritative_pilot_work_item' as const,
          created: false,
          assignedActor: activeLegacy.actor,
          workItemStatus: activeLegacy.status,
        });
      }

      if (state.lead.status === 'Won' || state.lead.status === 'Lost') {
        return auditProposalOnlyResult();
      }

      const { actor, status } = resolveTargetAssignee(state, input.serviceIdentity);
      const workItem: WorkItem = Object.freeze({
        id: deterministicWorkItemId,
        leadId: state.lead.id,
        workspaceId: state.lead.workspaceId,
        action: input.title,
        responsibleParty: 'internal',
        origin: 'policy-sla',
        status,
        completionEvidence: 'absent',
        occurredAt: UNKNOWN_SENTINEL,
        recordedAt: input.createdAtIso,
        actor,
        reason: `[${input.ruleKey}] ${input.recommendedAction} (idempotency=${input.idempotencyKey})`,
        automationOccurrenceKey: input.occurrenceKey,
      });

      const nextState: PilotLoopState = {
        ...state,
        workItems: [...state.workItems, workItem],
      };

      try {
        await this.pilotStore.save(nextState, [
          {
            entityType: 'commercial-event',
            entityId: workItem.id,
            workspaceId: state.lead.workspaceId,
            actor: input.serviceIdentity,
            newValue: JSON.stringify({
              workItemId: workItem.id,
              leadId: state.lead.id,
              action: workItem.action,
              status: workItem.status,
              origin: workItem.origin,
              assignedActor: actor,
              ruleId: input.ruleId,
              ruleKey: input.ruleKey,
              ruleVersion: input.ruleVersion,
              findingId: input.findingId,
              runId: input.runId,
              occurrenceKey: input.occurrenceKey,
              idempotencyKey: input.idempotencyKey,
            }),
            reason: `Governed workflow automation created internal WorkItem (${input.ruleKey})`,
            eventType: 'automation_work_item_created',
          },
        ]);

        return Object.freeze({
          workItemId: workItem.id,
          workItemCreationMode: 'authoritative_pilot_work_item' as const,
          created: true,
          assignedActor: actor,
          workItemStatus: workItem.status,
        });
      } catch (error) {
        if (isRetryableOccurrenceConflict(error) && attempt < MAX_STALE_VERSION_RETRIES - 1) {
          continue;
        }
        throw error;
      }
    }

    return auditProposalOnlyResult();
  }

  async getWorkItemStatus(
    workspaceId: string,
    leadId: string,
    workItemId: string,
  ): Promise<WorkflowWorkItemStatusSnapshot | null> {
    if (!UUID_RE.test(leadId)) {
      return null;
    }
    const state = await this.pilotStore.load(leadId);
    if (!state || state.lead.workspaceId !== workspaceId) {
      return null;
    }
    const work = state.workItems.find((item) => item.id === workItemId);
    if (!work) {
      return null;
    }
    return Object.freeze({
      workItemId: work.id,
      leadId: work.leadId,
      status: work.status,
      actor: work.actor,
      completionEvidence: work.completionEvidence,
      declaration: work.declaration ?? null,
      occurredAt: work.occurredAt,
      evidenceRef: work.evidenceRef ?? null,
    });
  }
}
