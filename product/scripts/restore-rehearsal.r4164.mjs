import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

export function buildAttentionRestoreObservation(decodeMetaSynthetic, metaSyntheticFixture) {
  return decodeMetaSynthetic({
    ...metaSyntheticFixture,
    receiptId: 'restore-attention-receipt',
    syntheticLinkage: { conversationId: 'restore-attention-conv', disclosure: 'fabricated_fixture_linkage' },
    payload: {
      object: 'page',
      entry: [{
        id: 'synthetic-page',
        time: 1795132800000,
        messaging: [{
          sender: { id: 'synthetic-sender' },
          recipient: { id: 'synthetic-page' },
          timestamp: 1795132800000,
          message: { mid: 'restore-attention-message', text: 'Fabricated Meta attention enquiry' },
        }],
      }],
    },
  });
}

export async function seedAttentionFixtures(db, { ctx, connectionId, receiptId, envelopeId, digester }) {
  const require = createRequire(import.meta.url);
  const { PgAttentionStore } = require('../dist/infra/attention/pg-attention.store.js');
  const { PgSourceIntegrationStore } = require('../dist/infra/source-integration/pg-source-integration.store.js');
  const { PgSourceEpisodeLinkStore } = require('../dist/infra/source-continuity/pg-source-episode-link.store.js');
  const { createAttentionSourceLinkReconciler } = require('../dist/infra/attention/attention-source-link-reconciler.js');
  const { decodeMetaSynthetic, META_SYNTHETIC_FIXTURE } = require('../dist/adapters/meta-synthetic/meta-page-fixture.js');
  const store = new PgAttentionStore(db);
  const policyInput = {
    expectedRevision: 0,
    idempotencyKey: 'restore-attention-policy-1',
    reason: 'Synthetic restore SLA policy',
    enabled: true,
    clockMode: 'elapsed',
    revisionStrategy: 'freeze_snapshot',
    dstAmbiguityPolicy: 'reject_unknown',
    archivePolicy: 'lifecycle_only',
    nextResponseMode: 'none',
    firstResponseTargetSeconds: 900,
    nextResponseTargetSeconds: null,
    breachWarningRatioPercent: 80,
    ianaTimezone: 'UTC',
    weeklySchedule: {},
    holidayOverrides: [],
  };
  const policyPayload = JSON.stringify(['attention-policy', policyInput.expectedRevision, policyInput.idempotencyKey]);
  const policy = await store.configurePolicy(ctx, policyInput, policyPayload, digester);
  const observeInput = {
    connectionId,
    receiptId,
    envelopeId,
    idempotencyKey: 'restore-attention-observe-1',
  };
  const observePayload = JSON.stringify([
    'attention-observe',
    observeInput.connectionId,
    observeInput.receiptId,
    observeInput.envelopeId,
    observeInput.idempotencyKey,
  ]);
  const observed = await store.observeReceipt(ctx, observeInput, observePayload, digester);
  const observation = buildAttentionRestoreObservation(decodeMetaSynthetic, META_SYNTHETIC_FIXTURE);
  const target = await new PgSourceIntegrationStore(db).intake(ctx, connectionId, {
    ...observation,
    receiptId: 'restore-attention-target',
    native: { ...observation.native, messageId: 'restore-attention-target' },
  }, { claimResponsibility: true });
  const link = {
    connectionId, receiptId, evidenceEnvelopeId: envelopeId,
    expectedVersion: 0, action: 'link',
    idempotencyKey: 'restore-attention-link-1',
    reason: 'Synthetic restore reconciliation link',
  };
  const reconciler = createAttentionSourceLinkReconciler({ enabled: true });
  await new PgSourceEpisodeLinkStore(db, reconciler).command(ctx, target.leadId, link, JSON.stringify(link), digester,
    async (_actor, _id, locked) => assertFixtureLeadOwner(ctx, locked));

  const originLeadId = observed.obligation.leadScope.originLeadId;
  const history = await store.listLeadObligations(ctx, originLeadId, { includeHistory: true });
  const obligation = history.items.find(item => item.obligationId === observed.obligation.obligationId);
  const evidence = history.events.find(event => event.obligationId === obligation?.obligationId
    && event.eventKind === 'AssociationScopeReconciled');
  if (obligation?.deadlineStatus !== 'RECONCILIATION_REQUIRED' || !evidence?.eventId) {
    throw new Error('Expected restore Attention fixture to require reconciliation');
  }
  const resolutionInput = {
    obligationId: obligation.obligationId, expectedRevision: obligation.revision,
    reconciliationEventId: evidence.eventId, disposition: 'hold_unknown',
    idempotencyKey: 'restore-attention-resolution-1', reason: 'Synthetic restore hold',
  };
  const resolution = await resolveFixtureReconciliation(store, ctx, resolutionInput, digester);
  const resolvedHistory = await store.listLeadObligations(ctx, originLeadId, { includeHistory: true });
  const resolutionEvent = resolvedHistory.events.find(event => event.obligationId === obligation.obligationId
    && event.eventKind === 'ReconciliationResolved');
  if (resolution.idempotentReplay || resolution.obligation.deadlineUnknownReason !== 'RECONCILIATION_HELD_UNKNOWN'
      || !resolutionEvent?.eventId) {
    throw new Error('Expected restore Attention fixture to retain an unknown deadline');
  }
  return { policy, observed, observeInput, observePayload, originLeadId, resolutionInput, resolution, resolutionEvent };
}

function assertFixtureLeadOwner(ctx, locked) {
  if (!locked || locked.workspaceId !== ctx.workspaceId || locked.ownerUserId !== ctx.userId) {
    throw new Error('Restore Attention fixture ownership mismatch');
  }
}

function resolveFixtureReconciliation(store, ctx, input, digester) {
  return store.resolveReconciliation(ctx, input, JSON.stringify(input), digester, async (actor, scope, leads) => {
    for (const id of new Set([scope.originLeadId, scope.effectiveLeadId])) {
      if (id) assertFixtureLeadOwner(actor, leads.find(lead => lead.leadId === id));
    }
  });
}

export async function verifyRestoredAttention(restoredDb, {
  ctx, digester, observed, observeInput, observePayload, originLeadId, resolutionInput, resolution, resolutionEvent,
}) {
  const { PgAttentionStore } = createRequire(import.meta.url)('../dist/infra/attention/pg-attention.store.js');
  const store = new PgAttentionStore(restoredDb);
  // 1. Idempotent replay of observeReceipt returns idempotentReplay: true with identical obligation snapshot.
  const replayed = await store.observeReceipt(ctx, observeInput, observePayload, digester);
  if (!replayed.idempotentReplay || replayed.obligation.obligationId !== observed.obligation.obligationId) {
    throw new Error('Restored attention observeReceipt idempotent replay failed');
  }
  const resolutionReplay = await resolveFixtureReconciliation(store, ctx, resolutionInput, digester);
  const history = await store.listLeadObligations(ctx, originLeadId, { includeHistory: true });
  const resolutions = history.events.filter(event => event.obligationId === resolutionInput.obligationId
    && event.eventKind === 'ReconciliationResolved');
  if (!resolutionReplay.idempotentReplay || resolutionReplay.obligation.revision !== resolution.obligation.revision
      || resolutionReplay.obligation.deadlineUnknownReason !== 'RECONCILIATION_HELD_UNKNOWN'
      || resolutions.length !== 1 || resolutions[0].eventId !== resolutionEvent.eventId
      || resolutions[0].reasonCode !== 'RECONCILIATION_HOLD_UNKNOWN'
      || resolutions[0].actorId !== ctx.userId) {
    throw new Error('Restored Attention resolution history or replay changed');
  }
  // 2. Duplicate receipt observation with a fresh idempotency key fails closed (409 IDEMPOTENCY_CONFLICT).
  try {
    await store.observeReceipt(
      ctx,
      { ...observeInput, idempotencyKey: 'restore-attention-observe-dup' },
      JSON.stringify(['attention-observe-dup', observeInput.receiptId]),
      digester,
    );
    throw new Error('Restored attention duplicate receipt guard was not enforced');
  } catch (error) {
    if (error?.code !== 'IDEMPOTENCY_CONFLICT') throw error;
  }
  // 3. Restored append-only and non-deletion triggers forbid DELETE and TRUNCATE on all attention tables.
  for (const sql of [
    'DELETE FROM attention_obligation WHERE workspace_id = $1',
    'DELETE FROM attention_event WHERE workspace_id = $1',
    'DELETE FROM attention_command WHERE workspace_id = $1',
    'DELETE FROM attention_sla_policy_revision WHERE workspace_id = $1',
    'DELETE FROM attention_sla_policy WHERE workspace_id = $1',
  ]) {
    try {
      await restoredDb.query(sql, [ctx.workspaceId]);
      throw new Error(`Restored attention append-only trigger was not enforced for: ${sql}`);
    } catch (error) {
      if (error.code !== '23001') throw error;
    }
  }
  for (const sql of [
    'TRUNCATE TABLE attention_obligation CASCADE',
    'TRUNCATE TABLE attention_event',
    'TRUNCATE TABLE attention_command',
    'TRUNCATE TABLE attention_sla_policy_revision CASCADE',
    'TRUNCATE TABLE attention_sla_policy',
  ]) {
    try {
      await restoredDb.query(sql);
      throw new Error(`Restored attention truncate trigger was not enforced for: ${sql}`);
    } catch (error) {
      if (error.code !== '23001') throw error;
    }
  }
  return {
    observeReplayIdempotent: true,
    resolutionReplayIdempotent: true,
    resolutionHistoryPreserved: true,
    duplicateReceiptRejected: true,
    appendOnlyTriggersEnforced: true,
    truncateTriggersEnforced: true,
    obligationId: observed.obligation.obligationId,
  };
}

export async function seedDistributionFixtures(db, { digester, workspaceId }) {
  const require = createRequire(import.meta.url);
  const { PgDistributionStore } = require('../dist/infra/distribution/pg-distribution.store.js');
  const { PgMembershipStore } = require('../dist/infra/membership/pg-membership.store.js');
  const { PersistentDistributionProposalService } = require('../dist/application/distribution/persistent-distribution.service.js');

  const memberships = new PgMembershipStore(db);
  const issuer = 'https://idp.restore-synthetic.invalid';
  const manager = await memberships.grant({
    workspaceId,
    issuer,
    subject: 'synthetic-restore-manager',
    baseRole: 'manager',
  });
  const sales = await memberships.grant({
    workspaceId,
    issuer,
    subject: 'synthetic-restore-sales',
    baseRole: 'sales',
  });

  const store = new PgDistributionStore(db);
  const service = new PersistentDistributionProposalService({
    config: { enabled: true, proposalTtlSeconds: 3600 },
    membershipReader: memberships,
    store,
    contentDigester: digester,
  });

  const policy = {
    policyId: 'restore-dist-policy',
    workspaceId,
    revision: 1,
    active: true,
    priority: 10,
    overlapResolution: 'fail_closed_conflict',
    capacityScope: 'per_policy',
    fairnessStrategy: 'round_robin',
    dailyCapacityLimit: 2,
    eligibleRoles: ['sales'],
    criteria: { productIds: ['synthetic-product'], branchIds: ['synthetic-branch'] },
    candidates: [{ userId: sales.userId }],
  };
  const recorded = await service.recordPolicyRevision({ workspaceId, actorUserId: manager.userId, policy });
  if (recorded.kind !== 'recorded') {
    throw new Error(`Expected synthetic distribution policy to record (got ${recorded.code})`);
  }

  const evaluatedAt = new Date('2026-11-28T10:00:00.000Z');
  const lead = {
    leadId: randomUUID(),
    workspaceId,
    status: 'New',
    productId: 'synthetic-product',
    branchId: 'synthetic-branch',
  };
  const idempotencyKey = 'restore-dist-idem-1';
  const outcome = await service.propose({
    workspaceId,
    idempotencyKey,
    actorUserId: manager.userId,
    lead,
    evaluatedAt,
  });
  if (outcome.kind !== 'proposed' || outcome.replayed !== false) {
    throw new Error('Expected synthetic distribution proposal to persist');
  }
  return {
    workspaceId,
    managerUserId: manager.userId,
    salesUserId: sales.userId,
    policy,
    lead,
    idempotencyKey,
    evaluatedAt,
    proposal: outcome.proposal,
  };
}

export async function verifyRestoredDistribution(
  restoredDb,
  { digester, workspaceId, managerUserId, policy, lead, idempotencyKey, evaluatedAt, proposal },
) {
  const require = createRequire(import.meta.url);
  const { PgDistributionStore } = require('../dist/infra/distribution/pg-distribution.store.js');
  const { PgMembershipStore } = require('../dist/infra/membership/pg-membership.store.js');
  const { PersistentDistributionProposalService } = require('../dist/application/distribution/persistent-distribution.service.js');

  const store = new PgDistributionStore(restoredDb);
  const memberships = new PgMembershipStore(restoredDb);
  const service = new PersistentDistributionProposalService({
    config: { enabled: true, proposalTtlSeconds: 3600 },
    membershipReader: memberships,
    store,
    contentDigester: digester,
  });

  // 1. Verify restored policy, proposal, capacity bucket, and audit rows exist.
  const activePolicies = await store.listActivePolicies(workspaceId);
  if (!activePolicies.some((p) => p.policyId === policy.policyId && p.revision === policy.revision)) {
    throw new Error('Restored distribution active policy missing');
  }
  const restoredProposal = await store.findProposalById(workspaceId, proposal.proposalId);
  if (!restoredProposal || restoredProposal.status !== 'proposed' || restoredProposal.ownershipMutated !== false) {
    throw new Error('Restored distribution proposal missing or mutated');
  }
  const capBefore = await restoredDb.query(
    'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
    [workspaceId, proposal.bucketKey],
  );
  if (capBefore.rows[0]?.reserved_count !== 1) {
    throw new Error('Restored distribution capacity bucket count mismatch');
  }

  // 2. Verify ADR-009 idempotency replay succeeds without duplicating capacity reservation.
  const replay = await service.propose({
    workspaceId,
    idempotencyKey,
    actorUserId: managerUserId,
    lead,
    evaluatedAt,
  });
  if (replay.kind !== 'proposed' || !replay.replayed || replay.proposal.proposalId !== proposal.proposalId) {
    throw new Error('Restored distribution idempotency replay failed');
  }
  const capAfterReplay = await restoredDb.query(
    'SELECT reserved_count FROM distribution_capacity_bucket WHERE workspace_id = $1 AND bucket_key = $2',
    [workspaceId, proposal.bucketKey],
  );
  if (capAfterReplay.rows[0]?.reserved_count !== 1) {
    throw new Error('Restored distribution replay mutated capacity bucket');
  }

  // 3. Verify idempotency conflict is refused fail-closed.
  const conflict = await service.propose({
    workspaceId,
    idempotencyKey,
    actorUserId: managerUserId,
    lead: { ...lead, leadId: randomUUID() },
    evaluatedAt,
  });
  if (conflict.kind !== 'refused' || conflict.code !== 'IDEMPOTENCY_CONFLICT') {
    throw new Error('Restored distribution idempotency conflict was not refused');
  }

  // 4. Verify restored I-05 append-only, non-deletion, and TRUNCATE DB triggers remain enforced.
  try {
    await restoredDb.query('DELETE FROM distribution_audit WHERE workspace_id = $1', [workspaceId]);
    throw new Error('Restored distribution_audit DELETE guard was not enforced');
  } catch (error) { if (error.code !== '23001') throw error; }
  try {
    await restoredDb.query('UPDATE distribution_policy_revision SET priority = 999 WHERE workspace_id = $1 AND policy_id = $2', [workspaceId, policy.policyId]);
    throw new Error('Restored distribution_policy_revision UPDATE guard was not enforced');
  } catch (error) { if (error.code !== '23001') throw error; }
  try {
    await restoredDb.query('DELETE FROM distribution_policy_active WHERE workspace_id = $1 AND policy_id = $2', [workspaceId, policy.policyId]);
    throw new Error('Restored distribution_policy_active DELETE guard was not enforced');
  } catch (error) { if (error.code !== '23001') throw error; }
  try {
    await restoredDb.query('DELETE FROM distribution_proposal WHERE proposal_id = $1', [proposal.proposalId]);
    throw new Error('Restored distribution_proposal DELETE guard was not enforced');
  } catch (error) { if (error.code !== '23001') throw error; }
  try {
    await restoredDb.query("UPDATE distribution_proposal SET proposed_recipient_user_id = 'tampered' WHERE proposal_id = $1", [proposal.proposalId]);
    throw new Error('Restored distribution_proposal immutability guard was not enforced');
  } catch (error) { if (error.code !== '23514') throw error; }
  for (const sql of [
    'TRUNCATE TABLE distribution_audit',
    'TRUNCATE TABLE distribution_policy_revision CASCADE',
    'TRUNCATE TABLE distribution_policy_active',
    'TRUNCATE TABLE distribution_proposal CASCADE',
  ]) {
    try {
      await restoredDb.query(sql);
      throw new Error(`Restored distribution truncate trigger was not enforced for: ${sql}`);
    } catch (error) {
      if (error.code !== '23001') throw error;
    }
  }

  const auditRows = await store.listAuditForWorkspace(workspaceId, 50);
  const events = auditRows.map((a) => a.eventType);
  for (const required of ['POLICY_RECORDED', 'CAPACITY_RESERVED', 'PROPOSAL_CREATED', 'PROPOSAL_REPLAYED', 'PROPOSAL_REFUSED']) {
    if (!events.includes(required)) throw new Error(`Restored distribution audit missing ${required}`);
  }

  return {
    policyAndProposalRestored: true,
    idempotencyReplayPreserved: true,
    idempotencyConflictRefused: true,
    appendOnlyGuardsEnforced: true,
    truncateTriggersEnforced: true,
    capacityPreserved: true,
  };
}
