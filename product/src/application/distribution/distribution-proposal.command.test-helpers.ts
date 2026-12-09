import { randomBytes, randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import type { AuthRole, MembershipReader, WorkspaceMembership } from '../../ports/auth';
import type { LeadId, LeadStatus } from '../../domain/lead/lead';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import type {
  DistributionAuditEntry,
  DistributionPolicy,
  DistributionProposal,
} from '../../domain/distribution/distribution.types';
import type {
  AuthoritativeLeadRow,
  DistributionAuditWrite,
  DistributionCapacityState,
  DistributionPersistenceStore,
  DistributionProposalRecord,
  DistributionTransaction,
  ReserveCapacityResult,
} from '../../ports/distribution';
import type { PilotLoopState } from '../../ports/pilot-loop.types';
import { PersistentDistributionProposalService } from './persistent-distribution.service';
import { DistributionProposalCommandService } from './distribution-proposal.command';
import {
  compareBucketKeys,
  EXPIRATION_SWEEP_MAX_LIMIT,
  EXPIRATION_SWEEP_MIN_LIMIT,
  normalizeIdentifier,
} from './distribution-identifiers';

export const WS = 'ws-orch-1';
export const OTHER_WS = 'ws-orch-other';
export const LEAD_A = '11111111-1111-4111-8111-111111111111' as LeadId;
export const LEAD_B = '22222222-2222-4222-8222-222222222222' as LeadId;
export const LEAD_C = '33333333-3333-4333-8333-333333333333' as LeadId;
export const EVAL_AT = new Date('2026-11-29T10:00:00.000Z');

export class LiveMembershipStub implements Pick<MembershipReader, 'listActive'> {
  private readonly rows = new Map<string, WorkspaceMembership[]>();

  grant(userId: string, workspaceId: string, baseRole: AuthRole): void {
    const rest = (this.rows.get(userId) ?? []).filter((m) => m.workspaceId !== workspaceId);
    rest.push({
      id: `mem-${userId}-${workspaceId}`,
      workspaceId,
      userId,
      baseRole,
      status: 'active',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      revokedAt: null,
    });
    this.rows.set(userId, rest);
  }

  revoke(userId: string, workspaceId: string): void {
    this.rows.set(userId, (this.rows.get(userId) ?? []).filter((m) => m.workspaceId !== workspaceId));
  }

  async listActive(userId: string): Promise<WorkspaceMembership[]> {
    return this.rows.get(userId) ?? [];
  }
}

interface SnapshotState {
  policies: Map<string, DistributionPolicy[]>;
  proposals: Map<string, DistributionProposalRecord>;
  capacities: Map<string, DistributionCapacityState>;
  audits: DistributionAuditEntry[];
}

export class TransactionalMemoryDistributionStore implements DistributionPersistenceStore {
  private policies = new Map<string, DistributionPolicy[]>();
  private proposals = new Map<string, DistributionProposalRecord>();
  private capacities = new Map<string, DistributionCapacityState>();
  private audits: DistributionAuditEntry[] = [];
  private txChain: Promise<unknown> = Promise.resolve();
  failNextTryReserve = false;
  failNextAppendAuditEvent: DistributionAuditWrite['eventType'] | null = null;
  authoritativeLeadLookup?: (leadId: LeadId) => AuthoritativeLeadRow | null;

  private cloneState(): SnapshotState {
    const policies = new Map<string, DistributionPolicy[]>();
    for (const [k, list] of this.policies.entries()) {
      policies.set(k, [...list]);
    }
    return {
      policies,
      proposals: new Map(this.proposals),
      capacities: new Map(this.capacities),
      audits: [...this.audits],
    };
  }

  private restoreState(snap: SnapshotState): void {
    this.policies = snap.policies;
    this.proposals = snap.proposals;
    this.capacities = snap.capacities;
    this.audits = snap.audits;
  }

  private async recordPolicyRevisionInCurrentState(
    input: { readonly policy: DistributionPolicy; readonly actorUserId: string },
    appendAudit: (entry: DistributionAuditWrite) => Promise<void>,
  ): Promise<DistributionPolicy> {
    const k = `${input.policy.workspaceId}\0${input.policy.policyId}`;
    const list = this.policies.get(k) ?? [];
    if (list.some((p) => p.revision >= input.policy.revision)) {
      throw new Error('non_monotonic_policy_revision');
    }
    this.policies.set(k, [...list, input.policy]);
    await appendAudit({
      workspaceId: input.policy.workspaceId,
      policyId: input.policy.policyId,
      policyRevision: input.policy.revision,
      eventType: 'POLICY_RECORDED',
      actorUserId: input.actorUserId,
      details: { active: input.policy.active },
    });
    return input.policy;
  }

  async withTransaction<T>(fn: (tx: DistributionTransaction) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const snapshot = this.cloneState();
      const tx: DistributionTransaction = {
        lockIdempotencyScope: async () => undefined,
        lockLeadProposalScope: async () => undefined,
        findProposalById: async (ws, id) => {
          for (const rec of this.proposals.values()) {
            if (rec.workspaceId === ws && rec.proposal.proposalId === id) return rec.proposal;
          }
          return null;
        },
        findProposalByIdempotencyKey: async (ws, key) => this.proposals.get(`${ws}\0${key}`) ?? null,
        findActiveProposalByLead: async (ws, leadId) => {
          for (const rec of this.proposals.values()) {
            if (rec.workspaceId === ws && rec.proposal.leadId === leadId && rec.proposal.status === 'proposed') {
              return rec.proposal;
            }
          }
          return null;
        },
        ...(this.authoritativeLeadLookup
          ? {
              findAuthoritativeLeadForShare: async (leadId: LeadId) =>
                this.authoritativeLeadLookup ? this.authoritativeLeadLookup(leadId) : null,
            }
          : {}),
        listActivePolicies: async (ws) => this.listActivePolicies(ws),
        recordPolicyRevision: async (input) =>
          this.recordPolicyRevisionInCurrentState(input, (entry) => tx.appendAudit(entry)),
        getCapacityForUpdate: async (ws, bucketKey, dayKey) => {
          const k = `${ws}\0${bucketKey}`;
          let state = this.capacities.get(k);
          if (!state) {
            state = { bucketKey, dayKey, reservedCount: 0 };
            this.capacities.set(k, state);
          }
          return state;
        },
        tryReserveCapacity: async (input): Promise<ReserveCapacityResult> => {
          if (this.failNextTryReserve) {
            this.failNextTryReserve = false;
            return { reserved: false, reservedCount: input.limit };
          }
          const k = `${input.workspaceId}\0${input.bucketKey}`;
          const cur = this.capacities.get(k) ?? { bucketKey: input.bucketKey, dayKey: input.dayKey, reservedCount: 0 };
          if (cur.reservedCount >= input.limit) {
            return { reserved: false, reservedCount: cur.reservedCount };
          }
          const next = { ...cur, reservedCount: cur.reservedCount + 1 };
          this.capacities.set(k, next);
          await tx.appendAudit({
            workspaceId: input.workspaceId,
            proposalId: input.proposalId,
            leadId: input.leadId,
            eventType: 'CAPACITY_RESERVED',
            actorUserId: input.actorUserId,
            details: {
              bucketKey: input.bucketKey,
              dayKey: input.dayKey,
              reservedCount: next.reservedCount,
              limit: input.limit,
            },
          });
          return { reserved: true, reservedCount: next.reservedCount };
        },
        releaseCapacity: async (input) => {
          const k = `${input.workspaceId}\0${input.bucketKey}`;
          const cur = this.capacities.get(k);
          if (!cur) {
            throw new Error(`distribution_capacity_release_bucket_missing:${input.bucketKey}`);
          }
          if (cur.reservedCount <= 0) {
            throw new Error(`distribution_capacity_release_zero_reservation:${input.bucketKey}:${cur.reservedCount}`);
          }
          const nextCount = cur.reservedCount - 1;
          this.capacities.set(k, { ...cur, reservedCount: nextCount });
          await tx.appendAudit({
            workspaceId: input.workspaceId,
            proposalId: input.proposalId,
            leadId: input.leadId,
            eventType: 'CAPACITY_RELEASED',
            actorUserId: input.actorUserId,
            details: {
              bucketKey: input.bucketKey,
              dayKey: cur.dayKey,
              reservedCount: nextCount,
              reason: input.reason,
            },
          });
          return nextCount;
        },
        getLastAssignedAt: async (ws, userId) => {
          let latest: string | null = null;
          for (const rec of this.proposals.values()) {
            if (rec.workspaceId === ws && rec.proposal.proposedRecipientUserId === userId) {
              if (!latest || rec.proposal.createdAt > latest) latest = rec.proposal.createdAt;
            }
          }
          return latest;
        },
        getActiveProposalCount: async (ws, userId) => {
          let count = 0;
          for (const rec of this.proposals.values()) {
            if (rec.workspaceId === ws && rec.proposal.proposedRecipientUserId === userId && rec.proposal.status === 'proposed') {
              count++;
            }
          }
          return count;
        },
        insertProposal: async (record) => {
          const k = `${record.workspaceId}\0${record.idempotencyKey}`;
          if (this.proposals.has(k)) throw new Error('duplicate_idempotency_key');
          if (record.proposal.status === 'proposed') {
            const normalizedLeadId = normalizeIdentifier(record.proposal.leadId);
            for (const existing of this.proposals.values()) {
              if (
                existing.workspaceId === record.workspaceId &&
                existing.proposal.status === 'proposed' &&
                normalizeIdentifier(existing.proposal.leadId) === normalizedLeadId
              ) {
                throw new Error('duplicate_active_lead_proposal');
              }
            }
          }
          this.proposals.set(k, record);
        },
        transitionProposalStatus: async (input) => {
          for (const [k, rec] of this.proposals.entries()) {
            if (
              rec.workspaceId === input.workspaceId &&
              rec.proposal.proposalId === input.proposalId &&
              rec.proposal.status === 'proposed'
            ) {
              const updated: DistributionProposal = {
                ...rec.proposal,
                status: input.nextStatus,
                statusReason: input.reason,
                resolvedAt: input.resolvedAt.toISOString(),
              };
              this.proposals.set(k, { ...rec, proposal: updated });
              return updated;
            }
          }
          return null;
        },
        appendAudit: async (entry) => {
          if (this.failNextAppendAuditEvent && this.failNextAppendAuditEvent === entry.eventType) {
            this.failNextAppendAuditEvent = null;
            throw new Error(`simulated_audit_failure:${entry.eventType}`);
          }
          this.audits.push({
            id: randomUUID(),
            workspaceId: entry.workspaceId,
            proposalId: entry.proposalId ?? null,
            leadId: entry.leadId ?? null,
            policyId: entry.policyId ?? null,
            policyRevision: entry.policyRevision ?? null,
            eventType: entry.eventType,
            actorUserId: entry.actorUserId,
            idempotencyKey: entry.idempotencyKey ?? null,
            refusalCode: entry.refusalCode ?? null,
            details: entry.details ?? {},
            recordedAt: new Date().toISOString(),
          });
        },
        listExpiredActiveProposals: async (ws, asOf, limit) => {
          const bounded = Math.max(EXPIRATION_SWEEP_MIN_LIMIT, Math.min(limit, EXPIRATION_SWEEP_MAX_LIMIT));
          const due: DistributionProposal[] = [];
          for (const rec of this.proposals.values()) {
            if (
              rec.workspaceId === ws &&
              rec.proposal.status === 'proposed' &&
              rec.proposal.expiresAt &&
              Date.parse(rec.proposal.expiresAt) <= asOf.getTime()
            ) {
              due.push(rec.proposal);
            }
          }
          due.sort((left, right) => {
            const byExpiry = Date.parse(left.expiresAt!) - Date.parse(right.expiresAt!);
            if (byExpiry !== 0) return byExpiry;
            return compareBucketKeys(left.proposalId, right.proposalId);
          });
          return due.slice(0, bounded);
        },
      };
      try {
        return await fn(tx);
      } catch (err) {
        this.restoreState(snapshot);
        throw err;
      }
    };

    const next = this.txChain.then(run, run);
    this.txChain = next.then(() => undefined, () => undefined);
    return next;
  }

  async recordPolicyRevision(input: { readonly policy: DistributionPolicy; readonly actorUserId: string }): Promise<DistributionPolicy> {
    return this.withTransaction((tx) => tx.recordPolicyRevision!(input));
  }

  async listActivePolicies(workspaceId: string): Promise<readonly DistributionPolicy[]> {
    const active: DistributionPolicy[] = [];
    for (const [k, list] of this.policies.entries()) {
      if (!k.startsWith(`${workspaceId}\0`) || list.length === 0) continue;
      const latest = list[list.length - 1];
      if (latest.active) active.push(latest);
    }
    return active;
  }

  async getPolicyRevision(workspaceId: string, policyId: string, revision: number): Promise<DistributionPolicy | null> {
    const list = this.policies.get(`${workspaceId}\0${policyId}`) ?? [];
    return list.find((p) => p.revision === revision) ?? null;
  }

  async findProposalById(workspaceId: string, proposalId: string): Promise<DistributionProposal | null> {
    for (const rec of this.proposals.values()) {
      if (rec.workspaceId === workspaceId && rec.proposal.proposalId === proposalId) return rec.proposal;
    }
    return null;
  }

  async listProposals(workspaceId: string): Promise<readonly DistributionProposal[]> {
    return Array.from(this.proposals.values())
      .filter((r) => r.workspaceId === workspaceId)
      .map((r) => r.proposal);
  }

  async listAuditForWorkspace(workspaceId: string): Promise<readonly DistributionAuditEntry[]> {
    return this.audits.filter((a) => a.workspaceId === workspaceId);
  }

  getCapacityCount(workspaceId: string, bucketKey: string): number {
    return this.capacities.get(`${workspaceId}\0${bucketKey}`)?.reservedCount ?? 0;
  }
}

export function makeLeadState(
  leadId: LeadId,
  overrides: { workspaceId?: string; status?: LeadStatus; ownerUserId?: string; version?: number } = {},
): PilotLoopState {
  return {
    lead: {
      id: leadId,
      workspaceId: overrides.workspaceId ?? WS,
      status: overrides.status ?? 'New',
      displayName: 'Prospect',
      createdAt: '2026-11-28T00:00:00.000Z',
    },
    ownerUserId: overrides.ownerUserId,
    version: overrides.version ?? 1,
    workItems: [],
    outcomes: [],
  } as unknown as PilotLoopState;
}

export function makePolicy(overrides: Partial<DistributionPolicy> = {}): DistributionPolicy {
  return {
    policyId: 'pol-default',
    workspaceId: WS,
    revision: 1,
    active: true,
    priority: 10,
    overlapResolution: 'fail_closed_conflict',
    capacityScope: 'per_policy',
    fairnessStrategy: 'round_robin',
    dailyCapacityLimit: 2,
    eligibleRoles: ['sales'],
    criteria: { productIds: ['prod-ielts'], branchIds: ['hcm-q1'] },
    candidates: [{ userId: 'sales-a' }, { userId: 'sales-b' }],
    ...overrides,
  };
}

export function makeHarness(opts: { enabled?: boolean; ttlSeconds?: number; kid?: string; qualificationRequired?: boolean; qualificationDecision?: 'qualified' | 'rejected' | 'deferred' } = {}) {
  const store = new TransactionalMemoryDistributionStore();
  const memberships = new LiveMembershipStub();
  memberships.grant('admin-1', WS, 'admin');
  memberships.grant('mgr-1', WS, 'manager');
  memberships.grant('sales-a', WS, 'sales');
  memberships.grant('sales-b', WS, 'sales');
  memberships.grant('viewer-1', WS, 'viewer');

  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(WS, opts.kid ?? 'k1', randomBytes(32));
  const digester = createHmacContentDigester(keyring);

  const leads = new Map<LeadId, PilotLoopState>([
    [LEAD_A, makeLeadState(LEAD_A)],
    [LEAD_B, makeLeadState(LEAD_B)],
    [LEAD_C, makeLeadState(LEAD_C)],
  ]);
  store.authoritativeLeadLookup = (leadId: LeadId) => {
    const s = leads.get(leadId);
    if (!s) return null;
    return {
      leadId: s.lead.id,
      workspaceId: s.lead.workspaceId,
      status: s.lead.status,
      ownerUserId: s.ownerUserId ?? null,
      version: s.version ?? 1,
    };
  };
  const pilotStore = {
    load: vi.fn(async (id: string) => leads.get(id as LeadId)),
  };

  const config = { enabled: opts.enabled ?? true, proposalTtlSeconds: opts.ttlSeconds ?? 1800 };
  const proposals = new PersistentDistributionProposalService({
    config,
    membershipReader: memberships,
    store,
    contentDigester: digester,
  });
  const qualificationStore = opts.qualificationRequired ? { latest: vi.fn(async () => opts.qualificationDecision ? { decision: opts.qualificationDecision } as never : undefined) } : undefined;
  const commandService = new DistributionProposalCommandService({
    proposals,
    pilotStore,
    config,
    qualificationStore,
    qualificationRequired: opts.qualificationRequired,
    clock: () => EVAL_AT,
  });

  return { store, memberships, leads, pilotStore, proposals, qualificationStore, commandService };
}
