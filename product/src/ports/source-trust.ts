import type { SourceAuthority, SourceConnection, SourceObservation } from './source-observation';

/** A read projection, never an authentication credential or stored provider assertion. */
export interface SourceTrustProjection {
  readonly sourceAuthority: SourceAuthority;
  readonly verification: 'UNVERIFIED';
  readonly admission: 'LEGACY_UNVERIFIED' | 'SERVER_BOUND_SYNTHETIC' | 'SERVER_BOUND_LIVE';
  readonly authority: 'LEGACY_UNVERIFIED' | 'LOCAL_SYNTHETIC_FIXTURE' | 'AUTHORIZED_PROVIDER_API';
  readonly transportIdentity: 'LOCAL_ADMIN_SIMULATION' | 'AUTHORIZED_CONNECTOR_API' | 'UNKNOWN';
  readonly origin: 'LOCAL_FIXTURE' | 'EXTERNAL_PROVIDER_API';
  readonly nativeMapping: 'USER_ASSERTED_CANDIDATE' | 'UNKNOWN';
  readonly providerAttestation: 'NOT_AVAILABLE';
  readonly independentVerification: 'NOT_AVAILABLE';
}

export interface SourceAdmissionContext {
  readonly workspaceId: string;
  readonly connection: SourceConnection;
}

export type SyntheticSourceAdmission = SourceAdmissionContext;

export type SourceTrustObservation = Pick<SourceObservation,
  'provider' | 'route' | 'accountId' | 'synthetic' | 'sourceAuthority' | 'verification' | 'native'>;
