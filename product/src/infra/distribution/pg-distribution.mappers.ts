import type { AuthRole, WorkspaceMembership } from '../../ports/auth';
import { decodeDigest, digestAsContent, encodeDigest } from '../../domain/content-digest/versioned-content-digest';
import type { ContentDigest } from '../../domain/content-digest/content-digester';
import type { LeadId } from '../../domain/lead/lead';
import type {
  CapacityScope,
  DistributionAuditEntry,
  DistributionAuditEventType,
  DistributionCandidatePolicyEntry,
  DistributionEligibilityCriteria,
  DistributionPolicy,
  DistributionProposal,
  DistributionProposalStatus,
  DistributionRefusalCode,
  FairnessDisclosure,
  FairnessStrategy,
  OverlapResolution,
} from '../../domain/distribution/distribution.types';
import type { AuthoritativeLeadRow, DistributionAuditWrite } from '../../ports/distribution';
import type { SqlExecutor } from '../postgres/postgres.service';

import {
  normalizeIdentifier,
  normalizePolicyCandidateEntry,
  normalizePolicyCriteriaRoutingIds,
} from '../../application/distribution/distribution-identifiers';

const BASE_ROLES: ReadonlySet<string> = new Set(['admin', 'manager', 'sales', 'viewer']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export { normalizeIdentifier };

export function normalizeUuid(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeCandidateEntries(
  candidates: readonly DistributionCandidatePolicyEntry[],
): readonly DistributionCandidatePolicyEntry[] {
  return Object.freeze(candidates.map(normalizePolicyCandidateEntry));
}

export interface LeadAuthorityRow {
  id: string;
  workspace_id: string;
  status: string;
  owner_user_id: string | null;
  version: number;
}

export interface ActiveMembershipRow {
  id: string;
  workspace_id: string;
  user_id: string;
  base_role: string;
  status: string;
  created_at: Date;
  revoked_at: Date | null;
}

export interface PolicyRevisionRow {
  workspace_id: string;
  policy_id: string;
  revision: number;
  active: boolean;
  priority: number;
  overlap_resolution: OverlapResolution;
  capacity_scope: CapacityScope;
  fairness_strategy: FairnessStrategy;
  daily_capacity_limit: number;
  eligible_roles: AuthRole[];
  criteria: DistributionEligibilityCriteria;
  candidates: DistributionCandidatePolicyEntry[];
}

export interface ProposalRow {
  proposal_id: string;
  workspace_id: string;
  idempotency_key: string;
  request_digest: ContentDigest;
  lead_id: string;
  proposed_recipient_user_id: string;
  proposed_by_actor_id: string;
  policy_id: string;
  policy_revision: number;
  bucket_key: string;
  day_key: string;
  status: DistributionProposalStatus;
  status_reason: string | null;
  requires_recipient_acceptance: boolean;
  ownership_mutated: boolean;
  lead_state_mutated: boolean;
  fairness_disclosure: FairnessDisclosure;
  created_at: Date | string;
  expires_at: Date | string;
  resolved_at: Date | string | null;
}

export interface AuditRow {
  id: string;
  workspace_id: string;
  proposal_id: string | null;
  lead_id: string | null;
  policy_id: string | null;
  policy_revision: number | null;
  event_type: DistributionAuditEventType;
  actor_user_id: string;
  idempotency_key: string | null;
  refusal_code: DistributionRefusalCode | null;
  details: Record<string, unknown>;
  recorded_at: Date | string;
}

export const PROPOSAL_SELECT_COLUMNS = `
  proposal_id, workspace_id, idempotency_key, request_digest, lead_id,
  proposed_recipient_user_id, proposed_by_actor_id, policy_id, policy_revision,
  bucket_key, day_key, status, status_reason, requires_recipient_acceptance,
  ownership_mutated, lead_state_mutated, fairness_disclosure,
  created_at, expires_at, resolved_at
`;

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapPolicyRow(row: PolicyRevisionRow): DistributionPolicy {
  return Object.freeze({
    policyId: row.policy_id,
    workspaceId: row.workspace_id,
    revision: row.revision,
    active: row.active,
    priority: row.priority,
    overlapResolution: row.overlap_resolution,
    capacityScope: row.capacity_scope,
    fairnessStrategy: row.fairness_strategy,
    dailyCapacityLimit: row.daily_capacity_limit,
    eligibleRoles: Object.freeze([...row.eligible_roles]),
    criteria: normalizePolicyCriteriaRoutingIds(row.criteria),
    candidates: normalizeCandidateEntries(row.candidates),
  });
}

export function mapProposalRow(row: ProposalRow): DistributionProposal {
  const encodedDigest = encodeDigest({
    algorithm_version: 'hmac-sha256-v1',
    kid: row.request_digest.kid,
    value: row.request_digest.value,
  });
  return Object.freeze({
    proposalId: row.proposal_id,
    idempotencyKey: row.idempotency_key,
    requestDigest: encodedDigest,
    workspaceId: row.workspace_id,
    leadId: row.lead_id as LeadId,
    proposedRecipientUserId: row.proposed_recipient_user_id,
    proposedByActorId: row.proposed_by_actor_id,
    policyId: row.policy_id,
    policyRevision: row.policy_revision,
    bucketKey: row.bucket_key,
    dayKey: row.day_key,
    status: row.status,
    statusReason: row.status_reason,
    requiresRecipientAcceptance: true as const,
    ownershipMutated: false as const,
    leadStateMutated: false as const,
    fairnessDisclosure: row.fairness_disclosure,
    createdAt: toIso(row.created_at),
    expiresAt: toIso(row.expires_at),
    resolvedAt: row.resolved_at ? toIso(row.resolved_at) : null,
  });
}

export function mapAuditRow(row: AuditRow): DistributionAuditEntry {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    proposalId: row.proposal_id,
    leadId: row.lead_id ? (row.lead_id as LeadId) : null,
    policyId: row.policy_id,
    policyRevision: row.policy_revision,
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    idempotencyKey: row.idempotency_key,
    refusalCode: row.refusal_code,
    details: row.details ?? {},
    recordedAt: toIso(row.recorded_at),
  });
}

export function toJsonbDigest(encoded: string): ContentDigest {
  const decoded = decodeDigest(encoded);
  if (!decoded) {
    throw new Error('distribution_invalid_request_digest');
  }
  return digestAsContent(decoded);
}

export async function listActivePoliciesWith(
  exec: SqlExecutor,
  workspaceId: string,
): Promise<readonly DistributionPolicy[]> {
  const res = await exec.query<PolicyRevisionRow>(
    `SELECT r.workspace_id, r.policy_id, r.revision, r.active, r.priority,
            r.overlap_resolution, r.capacity_scope, r.fairness_strategy,
            r.daily_capacity_limit, r.eligible_roles, r.criteria, r.candidates
       FROM distribution_policy_active a
       JOIN distribution_policy_revision r
         ON r.workspace_id = a.workspace_id
        AND r.policy_id = a.policy_id
        AND r.revision = a.active_revision
      WHERE a.workspace_id = $1
        AND a.active = true
      ORDER BY r.priority DESC, r.policy_id ASC`,
    [workspaceId],
  );
  return res.rows.map(mapPolicyRow);
}

export async function findActiveWorkspaceMembershipWith(
  exec: SqlExecutor,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceMembership | null> {
  const normalizedUserId = normalizeUuid(userId);
  if (!UUID_PATTERN.test(normalizedUserId)) return null;
  const res = await exec.query<ActiveMembershipRow>(
    `SELECT m.id, m.workspace_id, m.user_id, m.base_role, m.status, m.created_at, m.revoked_at
       FROM memberships m
       JOIN platform_user u ON u.id = m.user_id
      WHERE m.workspace_id = $1
        AND m.user_id = $2::uuid
        AND m.status = 'active'
        AND m.revoked_at IS NULL
        AND u.status = 'active'
      FOR SHARE OF m, u`,
    [workspaceId, normalizedUserId],
  );
  const row = res.rows[0];
  if (!row || !BASE_ROLES.has(row.base_role) || row.status !== 'active' || row.revoked_at !== null) {
    return null;
  }
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    userId: row.user_id,
    baseRole: row.base_role as AuthRole,
    status: 'active',
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    revokedAt: null,
  });
}

export async function findAuthoritativeLeadForShareWith(
  exec: SqlExecutor,
  leadId: LeadId,
): Promise<AuthoritativeLeadRow | null> {
  const normalizedLeadId = normalizeUuid(leadId);
  if (!UUID_PATTERN.test(normalizedLeadId)) return null;
  const res = await exec.query<LeadAuthorityRow>(
    `SELECT id, workspace_id, status, owner_user_id, version
       FROM lead
      WHERE id = $1::uuid
      FOR SHARE`,
    [normalizedLeadId],
  );
  const row = res.rows[0];
  if (!row) {
    return null;
  }
  return Object.freeze({
    leadId: normalizeIdentifier(row.id) as LeadId,
    workspaceId: row.workspace_id,
    status: row.status,
    ownerUserId: row.owner_user_id ? (normalizeIdentifier(row.owner_user_id) || null) : null,
    version: Number(row.version),
  });
}

export async function recordPolicyRevisionWith(
  exec: SqlExecutor,
  input: { readonly policy: DistributionPolicy; readonly actorUserId: string },
): Promise<DistributionPolicy> {
  const { policy } = input;
  const actorUserId = normalizeIdentifier(input.actorUserId);
  const normalizedCriteria = normalizePolicyCriteriaRoutingIds(policy.criteria);
  const normalizedCandidates = normalizeCandidateEntries(policy.candidates);
  const inserted = await exec.query<PolicyRevisionRow>(
    `INSERT INTO distribution_policy_revision (
       workspace_id, policy_id, revision, active, priority,
       overlap_resolution, capacity_scope, fairness_strategy,
       daily_capacity_limit, eligible_roles, criteria, candidates, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11::jsonb, $12::jsonb, $13)
     RETURNING workspace_id, policy_id, revision, active, priority,
               overlap_resolution, capacity_scope, fairness_strategy,
               daily_capacity_limit, eligible_roles, criteria, candidates`,
    [
      policy.workspaceId, policy.policyId, policy.revision, policy.active, policy.priority,
      policy.overlapResolution, policy.capacityScope, policy.fairnessStrategy,
      policy.dailyCapacityLimit, policy.eligibleRoles,
      JSON.stringify(normalizedCriteria), JSON.stringify(normalizedCandidates), actorUserId,
    ],
  );

  await exec.query(
    `INSERT INTO distribution_policy_active (
       workspace_id, policy_id, active_revision, active, updated_by
     ) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (workspace_id, policy_id)
     DO UPDATE SET active_revision = EXCLUDED.active_revision,
                   active = EXCLUDED.active,
                   updated_by = EXCLUDED.updated_by,
                   updated_at = transaction_timestamp()`,
    [policy.workspaceId, policy.policyId, policy.revision, policy.active, actorUserId],
  );

  await appendAuditWith(exec, {
    workspaceId: policy.workspaceId,
    policyId: policy.policyId,
    policyRevision: policy.revision,
    eventType: 'POLICY_RECORDED',
    actorUserId,
    details: {
      active: policy.active,
      priority: policy.priority,
      overlapResolution: policy.overlapResolution,
      capacityScope: policy.capacityScope,
      fairnessStrategy: policy.fairnessStrategy,
      dailyCapacityLimit: policy.dailyCapacityLimit,
    },
  });
  return mapPolicyRow(inserted.rows[0]);
}

export async function appendAuditWith(exec: SqlExecutor, entry: DistributionAuditWrite): Promise<void> {
  await exec.query(
    `INSERT INTO distribution_audit (
       workspace_id, proposal_id, lead_id, policy_id, policy_revision,
       event_type, actor_user_id, idempotency_key, refusal_code, details
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
    [
      entry.workspaceId,
      entry.proposalId ? normalizeIdentifier(entry.proposalId) : null,
      entry.leadId ? normalizeIdentifier(entry.leadId) : null,
      entry.policyId ?? null,
      entry.policyRevision ?? null,
      entry.eventType,
      normalizeIdentifier(entry.actorUserId),
      entry.idempotencyKey ?? null,
      entry.refusalCode ?? null,
      JSON.stringify(entry.details ?? {}),
    ],
  );
}
