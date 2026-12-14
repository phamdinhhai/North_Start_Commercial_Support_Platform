import type { AuthContext } from './auth';

export const EXCHANGED_OAUTH_GRANT_STORE = Symbol('EXCHANGED_OAUTH_GRANT_STORE');

export type ExchangedGrantKind = 'native-oauth' | 'mcp-oauth';
export type ExchangedGrantStatus = 'pending' | 'claimed' | 'completed' | 'cancelled' | 'expired';
export type ExchangedGrantActivationPhase = 'none' | 'claimed' | 'persisted' | 'completed' | 'cancelled' | 'expired';
export type ExchangedGrantDurability = 'postgres_encrypted' | 'process_local_single_instance';

export interface ExchangedOAuthGrantPayload {
  readonly accessToken: string;
  readonly refreshToken?: string | null;
  readonly tokenType?: string;
  readonly grantedScopes?: readonly string[];
  readonly discoveredResources?: readonly Record<string, unknown>[] | null;
  readonly providerConfig?: Record<string, unknown>;
}

export interface ExchangedOAuthGrantRecord {
  readonly grantId: string;
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly connectorId: string;
  readonly grantKind: ExchangedGrantKind;
  readonly executionMode: 'synthetic' | 'live';
  readonly version: number;
  readonly status: ExchangedGrantStatus;
  readonly claimGeneration: number;
  readonly activationPhase: ExchangedGrantActivationPhase;
  readonly persistedConnectionId: string | null;
  readonly persistedCredentialVersion: number | null;
  readonly persistedResourceId: string | null;
  readonly expiresAt: string;
  readonly tokenExpiresAt: string | null;
  readonly claimToken: string | null;
  readonly claimExpiresAt: string | null;
  readonly activationResultRef: string | null;
  readonly payloadAvailable: boolean;
}

export interface PersistedGrantSideEffectInput {
  readonly connectionId: string;
  readonly credentialVersion: number;
  readonly resourceId: string;
}

export interface ExchangedOAuthGrantStore {
  readonly durability: ExchangedGrantDurability;
  create(input: {
    readonly grantId: string;
    readonly actor: AuthContext;
    readonly connectorId: string;
    readonly grantKind: ExchangedGrantKind;
    readonly executionMode: 'synthetic' | 'live';
    readonly expiresAt: string;
    readonly tokenExpiresAt: string | null;
    readonly payload: ExchangedOAuthGrantPayload;
  }): Promise<ExchangedOAuthGrantRecord>;
  lookup(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantRecord | null>;
  openPayload(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantPayload>;
  openClaimedPayload(actor: AuthContext, grantId: string, claimToken: string): Promise<ExchangedOAuthGrantPayload>;
  updateDiscovery(
    actor: AuthContext,
    grantId: string,
    resources: readonly Record<string, unknown>[],
    providerConfigPatch?: Record<string, unknown>,
  ): Promise<ExchangedOAuthGrantRecord>;
  claim(actor: AuthContext, grantId: string, claimToken: string, ttlMs: number): Promise<ExchangedOAuthGrantRecord>;
  recordPersistedSideEffect(
    actor: AuthContext,
    grantId: string,
    claimToken: string,
    input: PersistedGrantSideEffectInput,
  ): Promise<ExchangedOAuthGrantRecord>;
  finalize(actor: AuthContext, grantId: string, claimToken: string, activationResultRef: string): Promise<ExchangedOAuthGrantRecord>;
  release(actor: AuthContext, grantId: string, claimToken: string): Promise<void>;
  cancel(actor: AuthContext, grantId: string): Promise<ExchangedOAuthGrantRecord>;
  scrubExpired(): Promise<number>;
}
