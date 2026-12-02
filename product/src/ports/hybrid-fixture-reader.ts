import type {IntegrationScope} from './integration';
import type {AuthContext} from './auth';
import type {ProviderReadCredentialFence, ResolvedProviderCredential} from './provider-credentials';
export const HYBRID_FIXTURE_READER = Symbol('HYBRID_FIXTURE_READER');

export type HybridFixtureFacts = Readonly<Record<string, string | number |
  Readonly<Record<string, string | Readonly<Record<string, string>>>>>>;

export type CheckHybridEnrollment = () => Promise<AuthContext | void>;

export interface ManagedPancakeFixtureCredential {
  readonly baseUrl: string;
  owns(scope: Pick<IntegrationScope, 'workspaceId' | 'connectionId'>): boolean;
  supports(scope: IntegrationScope): boolean;
  resolve(scope: IntegrationScope, check?: CheckHybridEnrollment): Promise<ResolvedProviderCredential>;
  verify(scope: IntegrationScope, credential: ProviderReadCredentialFence, check?: CheckHybridEnrollment): Promise<void>;
}

/** Only the composition root supplies this reader; clients cannot submit API authority. */
export interface HybridFixtureReader {
  supports?(scope: IntegrationScope): boolean;
  read(scope: IntegrationScope, beforeDispatch?: CheckHybridEnrollment): Promise<{
    native: Readonly<Record<string, string>>;
    facts?: HybridFixtureFacts;
    credentialFence?: ProviderReadCredentialFence;
  }>;
}
