import { createCapabilityCatalog } from '../../domain/governed-action/capability-catalog';
import { PANCAKE_TAG_FIXTURE } from '../../domain/governed-action/testing/pancake-tag.fixture';
import type { TargetResource } from '../../domain/governed-action/governed-action.types';
import type { AuthContext, MembershipReader } from '../../ports/auth';
import { SourceIntegrationError, type SourceObservation } from '../../ports/source-observation';
import type { ActionExecutor, ActionVerifier } from '../../ports/governed-action';
import type { PostgresService } from '../postgres/postgres.service';
import type { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';
import { AuthContextActorResolver } from './actor-resolution';
import { CapabilityMatrixActionPolicy } from './capability-matrix.policy';
import { InMemoryAssertionSink, NoCommercialEventLookup } from './commercial-evidence';
import { StaticCapabilityEnablement, StaticKillSwitch } from './defaults';
import { PgActionStore } from './pg-action.store';
import { SyntheticExecutor, SyntheticProviderLedger, SyntheticVerifier } from './synthetic-executor';

interface Binding {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly pageId: string;
  readonly conversationId: string;
  readonly tagRef: string;
}

const fixtureId = /^(?:fixture|synthetic)-[A-Za-z0-9_-]{1,96}$/u;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const unavailable = () => new SourceIntegrationError('SOURCE_GOVERNED_PROPOSAL_DISABLED', 404);
const scopedTarget = (binding: Binding): TargetResource => ({
  provider: 'pancake', accountId: binding.pageId, resourceType: 'conversation', resourceId: binding.conversationId,
});

function configuration(env: NodeJS.ProcessEnv): Binding | undefined {
  if (env.PANCAKE_TAG_FIXTURE_ENABLED !== 'true' || env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV !== 'test' ||
      env.AUTH_MODE !== 'oidc' || env.PILOT_STORE_MODE !== 'postgres' || /^(?:prod|production|pilot)$/iu.test(env.APP_MODE ?? '')) return undefined;
  try {
    const database = new URL(env.DATABASE_URL ?? '');
    if (!['postgres:', 'postgresql:'].includes(database.protocol) || database.hostname !== '127.0.0.1' ||
        !database.port || !/^\/(?:qa_browser_|north_start_ci_|qa_)[A-Za-z0-9_]+$/u.test(database.pathname) ||
        database.search || database.hash || (env.PANCAKE_TAG_FIXTURE_JSON?.length ?? 0) > 2048) throw Error();
    const value = JSON.parse(env.PANCAKE_TAG_FIXTURE_JSON ?? '') as Binding;
    if (!value || Object.keys(value).sort().join() !== 'connectionId,conversationId,pageId,tagRef,workspaceId' ||
        typeof value.workspaceId !== 'string' || !/^(?:qa|fixture|synthetic)-[A-Za-z0-9_-]{1,96}$/u.test(value.workspaceId) ||
        typeof value.connectionId !== 'string' || !uuid.test(value.connectionId) ||
        ![value.pageId, value.conversationId, value.tagRef].every(id => typeof id === 'string' && fixtureId.test(id))) throw Error();
    return value;
  } catch {
    throw new SourceIntegrationError('TAG_FIXTURE_CONFIGURATION_INVALID', 503);
  }
}

export function createOperatorTagFixture(
  db: PostgresService, members: MembershipReader, sources: PgSourceIntegrationStore,
  sourceEnabled: boolean, env: NodeJS.ProcessEnv = process.env,
) {
  const binding = sourceEnabled ? configuration(env) : undefined;
  if (!binding) return null;
  const target = scopedTarget(binding);
  const isScoped = (workspaceId: string, candidate: TargetResource) => workspaceId === binding.workspaceId &&
    candidate.provider === target.provider && candidate.accountId === target.accountId &&
    candidate.resourceType === target.resourceType && candidate.resourceId === target.resourceId;
  const sourceActive = async () => {
    const connection = await sources.getConnection(binding.workspaceId, binding.connectionId);
    return connection?.status === 'active' && connection.pageId === binding.pageId &&
      connection.provider === 'pancake' && connection.route === 'pancake-synthetic';
  };
  const roles = { baseRoleOf: async (workspaceId: string, userId: string) => {
    if (workspaceId !== binding.workspaceId) return undefined;
    const membership = (await members.listActive(userId)).find(row => row.workspaceId === workspaceId &&
      row.status === 'active' && row.revokedAt === null);
    return membership?.baseRole === 'admin' ? membership.baseRole : undefined;
  } };
  const assertOperator = async (ctx: AuthContext, connectionId: string) => {
    if (ctx.workspaceId !== binding.workspaceId || connectionId !== binding.connectionId) throw unavailable();
    if (ctx.isDemo || ctx.role !== 'admin' || (await roles.baseRoleOf(ctx.workspaceId, ctx.userId)) !== 'admin') {
      throw new SourceIntegrationError('FORBIDDEN', 403);
    }
  };
  const ledger = new SyntheticProviderLedger();
  const executor = new SyntheticExecutor(ledger, 'apply-then-hang');
  const verifier = new SyntheticVerifier(ledger);
  ledger.seed({ workspaceId: binding.workspaceId, target }, { tagRef: 'fixture-unassigned' });
  const capabilityId = PANCAKE_TAG_FIXTURE.id;
  const deps = {
    store: new PgActionStore(db), actors: new AuthContextActorResolver({ roles, servicePrincipals: [] }),
    policy: new CapabilityMatrixActionPolicy({ roles, leads: { canAccessLead: async () => false },
      constraints: { maxBudgetDeltaPercent: 0, protectedAccountIds: [], approvalTtlMs: 120_000 } }),
    executor: { mode: 'synthetic', execute: async (request, signal) => {
      if (!isScoped(request.workspaceId, request.target) || !await sourceActive()) {
        return { status: 'NOT_APPLIED', reason: 'SOURCE_CONNECTION_INACTIVE' };
      }
      // The simulator is the only side effect. Do not apply after a deadline elapsed in authorization.
      if (signal.aborted) return { status: 'UNKNOWN', reason: 'DISPATCH_DEADLINE' };
      return executor.execute(request, signal);
    } } satisfies ActionExecutor,
    verifier: {
      readCurrentState: async request => isScoped(request.workspaceId, request.target) && await sourceActive()
        ? verifier.readCurrentState(request) : { status: 'UNKNOWN', reason: 'SOURCE_CONNECTION_INACTIVE' },
      readback: async request => isScoped(request.workspaceId, request.target) && ledger.wasApplied(request.idempotencyKey)
        ? verifier.readback(request) : { observation: 'UNKNOWN', evidence: { synthetic: true },
          reason: 'SIMULATOR_READBACK_UNAVAILABLE', observedAt: new Date().toISOString() },
    } satisfies ActionVerifier,
    catalog: createCapabilityCatalog([PANCAKE_TAG_FIXTURE]), killSwitch: new StaticKillSwitch({ globalEngaged: false }),
    enablement: new StaticCapabilityEnablement([{ workspaceId: binding.workspaceId, capabilityId }]),
    commercialEvents: new NoCommercialEventLookup(), assertions: new InMemoryAssertionSink(), outcomeAssertionsEnabled: false,
    executionTimeoutMs: 300,
  };
  const authorizeProposal = async (ctx: AuthContext, connectionId: string, observation: SourceObservation, tagRef: string) => {
    await assertOperator(ctx, connectionId);
    if (observation.accountId !== binding.pageId || observation.native.conversationId !== binding.conversationId ||
        !observation.native.messageId || !fixtureId.test(observation.native.messageId) || tagRef !== binding.tagRef) {
      throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    }
    if (!await sourceActive()) throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
  };
  return {
    deps,
    authorizeProposal,
    async discover(ctx: AuthContext) {
      if (ctx.workspaceId !== binding.workspaceId) return [];
      await assertOperator(ctx, binding.connectionId);
      return await sourceActive() ? [{ connectionId: binding.connectionId, target, tagRef: binding.tagRef, capabilityId }] : [];
    },
    async admitsEvidence(references: readonly string[]) {
      if (references.length !== 1 || !references[0].startsWith('source-envelope:')) return false;
      const id = references[0].slice('source-envelope:'.length);
      if (!uuid.test(id)) return false;
      const result = await db.query(`SELECT id FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2
        AND envelope_id=$3 AND quarantine_reason IS NULL LIMIT 1`, [binding.workspaceId, binding.connectionId, id]);
      return result.rows.length === 1;
    },
    assertOperator, isScoped, sourceActive, capabilityId,
  };
}
