import type {IntegrationScope} from './integration';
import type {AuthContext} from './auth';
import type {ProviderReadCredentialFence, ResolvedProviderCredential} from './provider-credentials';
export const HYBRID_FIXTURE_READER = Symbol('HYBRID_FIXTURE_READER');

export type HybridFixtureFacts = Readonly<Record<string, string | number |
  Readonly<Record<string, string | Readonly<Record<string, string>>>>>>;

export type CheckHybridEnrollment = () => Promise<AuthContext | void>;

export type ManagedFixtureCredentialView =
  | { readonly state: 'AUTHORIZATION_REQUIRED' | 'UNAVAILABLE' }
  | { readonly state: 'READY' | 'EXPIRED' | 'REVOKED'; readonly credentialId: string;
      readonly version: number; readonly expiresAt: string | null; readonly scopes: readonly string[] };

export interface ManagedFixtureCredential {
  endpoint(scope: IntegrationScope): string | undefined;
  owns(scope: Pick<IntegrationScope, 'workspaceId' | 'connectionId'>): boolean;
  supports(scope: IntegrationScope): boolean;
  status(ctx: AuthContext, scope: IntegrationScope): Promise<ManagedFixtureCredentialView>;
  resolve(scope: IntegrationScope, check?: CheckHybridEnrollment): Promise<ResolvedProviderCredential>;
  verify(scope: IntegrationScope, credential: ProviderReadCredentialFence, check?: CheckHybridEnrollment): Promise<void>;
}

export interface HybridFixtureReadContext {
  readonly periodStart?: string;
  readonly periodEnd?: string;
  readonly accountTimezone?: string;
  readonly currency?: string;
}

/** Only the composition root supplies this reader; clients cannot submit API authority. */
export interface HybridFixtureReader {
  supports?(scope: IntegrationScope): boolean;
  credentialStatus?(ctx: AuthContext, scope: IntegrationScope): Promise<ManagedFixtureCredentialView | undefined>;
  read(scope: IntegrationScope, beforeDispatch?: CheckHybridEnrollment, context?: HybridFixtureReadContext): Promise<{
    native: Readonly<Record<string, string>>;
    facts?: HybridFixtureFacts;
    credentialFence?: ProviderReadCredentialFence;
  }>;
  readPancakeTechnicalHistory?(...args: Parameters<HybridFixtureReader['read']>): ReturnType<HybridFixtureReader['read']>;
}
