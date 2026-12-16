import type { AuthContext } from '../../ports/auth';
import { hasExplicitCustodyKeyEnv } from './credential-broker.factory';
import type {
  ExchangedOAuthGrantPayload,
  ExchangedOAuthGrantRecord,
  ExchangedOAuthGrantStore,
  PersistedGrantSideEffectInput,
} from '../../ports/exchanged-oauth-grant';
import { resolveDeploymentMode, resolvePilotStoreMode, type PostgresService } from '../postgres/postgres.service';
import { PgExchangedOAuthGrantStore } from './pg-exchanged-oauth-grant.store';

const MIN_CLAIM_TTL_MS = 1_000;
const MAX_CLAIM_TTL_MS = 120_000;
const MAX_GRANT_TTL_MS = 30 * 60_000;

interface StoredGrant {
  record: ExchangedOAuthGrantRecord;
  claimToken: string | null;
  claimExpiresMs: number | null;
  expiresMs: number;
  payload: ExchangedOAuthGrantPayload | null;
}

/** Explicit process-local fixture/memory store; NEVER used in pilot/staging/production durable topologies. */
export class InMemoryExchangedOAuthGrantStore implements ExchangedOAuthGrantStore {
  readonly durability = 'process_local_single_instance' as const;
  private readonly grants = new Map<string, StoredGrant>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  async create(input: Parameters<ExchangedOAuthGrantStore['create']>[0]): Promise<ExchangedOAuthGrantRecord> {
    const expiresMs = Date.parse(input.expiresAt);
    const nowMs = this.now();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs || expiresMs - nowMs > MAX_GRANT_TTL_MS) {
      throw new Error('OAUTH_GRANT_TTL_INVALID');
    }
    const record: ExchangedOAuthGrantRecord = Object.freeze({
      grantId: input.grantId,
      workspaceId: input.actor.workspaceId,
      actorUserId: input.actor.userId,
      connectorId: input.connectorId,
      grantKind: input.grantKind,
      executionMode: input.executionMode,
      version: 1,
      status: 'pending',
      claimGeneration: 0,
      activationPhase: 'none',
      persistedConnectionId: null,
      persistedCredentialVersion: null,
      persistedResourceId: null,
      expiresAt: new Date(expiresMs).toISOString(),
      tokenExpiresAt: input.tokenExpiresAt,
      claimToken: null,
      claimExpiresAt: null,
      activationResultRef: null,
      payloadAvailable: true,
    });
    this.grants.set(input.grantId, {
      record,
      claimToken: null,
      claimExpiresMs: null,
      expiresMs,
      payload: structuredClone(input.payload),
    });
    return record;
  }

  async lookup(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantRecord | null> {
    const entry = this.grants.get(grantId);
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId) return null;
    if (entry.expiresMs <= this.now()) return null;
    if (entry.record.status !== 'pending' && entry.record.status !== 'claimed') return null;
    return entry.record;
  }

  async openPayload(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantPayload> {
    const entry = this.grants.get(grantId);
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId
      || entry.expiresMs <= this.now() || entry.record.status !== 'pending' || entry.record.activationPhase !== 'none') {
      throw new Error('OAUTH_GRANT_NOT_FOUND');
    }
    if (!entry.payload) throw new Error('OAUTH_GRANT_PAYLOAD_UNAVAILABLE');
    return structuredClone(entry.payload);
  }

  async openClaimedPayload(actor: AuthContext, grantId: string, claimToken: string): Promise<ExchangedOAuthGrantPayload> {
    const entry = this.grants.get(grantId);
    const nowMs = this.now();
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId
      || entry.record.status !== 'claimed' || entry.claimToken !== claimToken
      || (entry.claimExpiresMs ?? 0) <= nowMs || entry.expiresMs <= nowMs) {
      throw new Error('OAUTH_GRANT_CLAIM_CONFLICT');
    }
    if (!entry.payload) throw new Error('OAUTH_GRANT_PAYLOAD_UNAVAILABLE');
    return structuredClone(entry.payload);
  }

  async updateDiscovery(
    actor: AuthContext,
    grantId: string,
    resources: readonly Record<string, unknown>[],
    providerConfigPatch?: Record<string, unknown>,
  ): Promise<ExchangedOAuthGrantRecord> {
    const entry = this.grants.get(grantId);
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId
      || (entry.record.status !== 'pending' && entry.record.status !== 'claimed')
      || (entry.record.activationPhase !== 'none' && entry.record.activationPhase !== 'claimed')
      || entry.expiresMs <= this.now()) {
      throw new Error('OAUTH_GRANT_NOT_MUTABLE');
    }
    if (!entry.payload) throw new Error('OAUTH_GRANT_PAYLOAD_UNAVAILABLE');
    entry.payload = {
      ...entry.payload,
      discoveredResources: structuredClone(resources),
      ...(providerConfigPatch ? { providerConfig: { ...(entry.payload.providerConfig ?? {}), ...providerConfigPatch } } : {}),
    };
    entry.record = Object.freeze({ ...entry.record, version: entry.record.version + 1 });
    return entry.record;
  }

  async claim(actor: AuthContext, grantId: string, claimToken: string, ttlMs: number): Promise<ExchangedOAuthGrantRecord> {
    if (!Number.isInteger(ttlMs) || ttlMs < MIN_CLAIM_TTL_MS || ttlMs > MAX_CLAIM_TTL_MS) {
      throw new Error('OAUTH_GRANT_CLAIM_TTL_INVALID');
    }
    const entry = this.grants.get(grantId);
    const nowMs = this.now();
    const canClaim = Boolean(
      entry && entry.record.workspaceId === actor.workspaceId && entry.record.actorUserId === actor.userId
      && entry.expiresMs > nowMs
      && (entry.record.status === 'pending' || (entry.record.status === 'claimed' && (entry.claimExpiresMs ?? 0) <= nowMs)),
    );
    if (!canClaim || !entry) throw new Error('OAUTH_GRANT_CLAIM_CONFLICT');
    entry.claimToken = claimToken;
    entry.claimExpiresMs = nowMs + ttlMs;
    entry.record = Object.freeze({
      ...entry.record,
      status: 'claimed',
      claimGeneration: entry.record.claimGeneration + 1,
      activationPhase: entry.record.activationPhase === 'persisted' ? 'persisted' : 'claimed',
      claimToken: null,
      claimExpiresAt: new Date(entry.claimExpiresMs).toISOString(),
      version: entry.record.version + 1,
    });
    return entry.record;
  }

  async recordPersistedSideEffect(
    actor: AuthContext,
    grantId: string,
    claimToken: string,
    input: PersistedGrantSideEffectInput,
  ): Promise<ExchangedOAuthGrantRecord> {
    const connectionId = input.connectionId.trim();
    const resourceId = input.resourceId.trim();
    if (!connectionId || !resourceId || !Number.isSafeInteger(input.credentialVersion) || input.credentialVersion < 1) {
      throw new Error('OAUTH_GRANT_CHECKPOINT_INVALID');
    }
    const entry = this.grants.get(grantId);
    const nowMs = this.now();
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId
      || entry.record.status !== 'claimed' || entry.claimToken !== claimToken
      || entry.record.activationPhase !== 'claimed'
      || (entry.claimExpiresMs ?? 0) <= nowMs || entry.expiresMs <= nowMs) {
      throw new Error('OAUTH_GRANT_CLAIM_CONFLICT');
    }
    entry.record = Object.freeze({
      ...entry.record,
      activationPhase: 'persisted',
      persistedConnectionId: connectionId,
      persistedCredentialVersion: input.credentialVersion,
      persistedResourceId: resourceId,
      version: entry.record.version + 1,
    });
    return entry.record;
  }

  async finalize(actor: AuthContext, grantId: string, claimToken: string, activationResultRef: string): Promise<ExchangedOAuthGrantRecord> {
    const entry = this.grants.get(grantId);
    const nowMs = this.now();
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId
      || entry.record.status !== 'claimed' || entry.claimToken !== claimToken
      || (entry.record.persistedConnectionId !== null && entry.record.persistedConnectionId !== activationResultRef)
      || (entry.claimExpiresMs ?? 0) <= nowMs || entry.expiresMs <= nowMs) {
      throw new Error('OAUTH_GRANT_FINALIZE_CONFLICT');
    }
    entry.payload = null;
    entry.claimToken = null;
    entry.claimExpiresMs = null;
    entry.record = Object.freeze({
      ...entry.record,
      status: 'completed',
      activationPhase: 'completed',
      claimToken: null,
      claimExpiresAt: null,
      activationResultRef,
      payloadAvailable: false,
      version: entry.record.version + 1,
    });
    return entry.record;
  }

  async release(actor: AuthContext, grantId: string, claimToken: string): Promise<void> {
    const entry = this.grants.get(grantId);
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId
      || entry.record.status !== 'claimed' || entry.claimToken !== claimToken) return;
    entry.claimToken = null;
    entry.claimExpiresMs = null;
    entry.record = Object.freeze({
      ...entry.record,
      status: 'pending',
      activationPhase: entry.record.activationPhase === 'claimed' ? 'none' : entry.record.activationPhase,
      claimToken: null,
      claimExpiresAt: null,
      version: entry.record.version + 1,
    });
  }

  async cancel(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantRecord> {
    const entry = this.grants.get(grantId);
    if (!entry || entry.record.workspaceId !== actor.workspaceId || entry.record.actorUserId !== actor.userId) {
      throw new Error('OAUTH_GRANT_NOT_CANCELLABLE');
    }
    if (entry.record.activationPhase === 'persisted') {
      throw new Error('OAUTH_GRANT_ALREADY_COMMITTED');
    }
    if ((entry.record.status !== 'pending' && entry.record.status !== 'claimed')
      || (entry.record.activationPhase !== 'none' && entry.record.activationPhase !== 'claimed')) {
      throw new Error('OAUTH_GRANT_NOT_CANCELLABLE');
    }
    entry.payload = null;
    entry.claimToken = null;
    entry.claimExpiresMs = null;
    entry.record = Object.freeze({
      ...entry.record,
      status: 'cancelled',
      activationPhase: 'cancelled',
      claimToken: null,
      claimExpiresAt: null,
      payloadAvailable: false,
      version: entry.record.version + 1,
    });
    return entry.record;
  }

  async scrubExpired(): Promise<number> {
    const nowMs = this.now();
    let count = 0;
    for (const entry of this.grants.values()) {
      if (entry.expiresMs <= nowMs && (entry.record.status === 'pending' || entry.record.status === 'claimed')) {
        entry.payload = null;
        entry.claimToken = null;
        entry.claimExpiresMs = null;
        entry.record = Object.freeze({
          ...entry.record,
          status: 'expired',
          activationPhase: 'expired',
          claimToken: null,
          claimExpiresAt: null,
          payloadAvailable: false,
          version: entry.record.version + 1,
        });
        count += 1;
      }
    }
    return count;
  }
}

/** Fail-closed factory: durable PostgreSQL encrypted custody required in pilot/staging/production. */
export function createExchangedOAuthGrantStore(
  db: PostgresService,
  env: NodeJS.ProcessEnv = process.env,
): ExchangedOAuthGrantStore {
  const deployment = resolveDeploymentMode(env);
  const durableRequired = ['pilot', 'staging', 'production'].includes(deployment);
  if (resolvePilotStoreMode(env) === 'postgres' && hasExplicitCustodyKeyEnv(env)) {
    return new PgExchangedOAuthGrantStore(db, env);
  }
  if (durableRequired) {
    throw new Error(`EXCHANGED_OAUTH_GRANT_STORAGE_UNAVAILABLE: durable PostgreSQL custody keyring required in ${deployment} mode`);
  }
  return new InMemoryExchangedOAuthGrantStore();
}
