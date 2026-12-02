export const META_LEAD_ADS_FIXTURE_FACTORY = Symbol('META_LEAD_ADS_FIXTURE_FACTORY');

export interface MetaLeadAdsScope {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly pageId: string;
  readonly formId: string;
  readonly appSecret: Uint8Array;
}

export interface MetaLeadAdsObservation {
  readonly pageId: string;
  readonly formId: string;
  readonly leadId: string;
  readonly createdAt: string;
}

export type MetaLeadAdsFixtureFactory = (scope: MetaLeadAdsScope) => {
  /** Validates immutable event input and returns a deferred provider read. */
  prepareSingleLead(
    rawBody: Uint8Array, signature: unknown, expectedLeadId: string,
  ): () => Promise<MetaLeadAdsObservation>;
  recoverSingleLead(
    expectedLeadId: string, since: number, until: number, beforePage: () => Promise<void>,
  ): Promise<MetaLeadAdsObservation | undefined>;
  discoverFormLeads(
    since: number, until: number, beforePage: () => Promise<void>,
  ): Promise<{ readonly leads: readonly MetaLeadAdsObservation[]; readonly exhausted: boolean }>;
};

export class MetaLeadAdsReadError extends Error {
  constructor(readonly code: 'INVALID_CONFIG' | 'INVALID_SIGNATURE' | 'INVALID_WEBHOOK' | 'SCOPE_MISMATCH' |
    'AUTH_EXPIRED' | 'FORBIDDEN' | 'RATE_LIMITED' | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_REJECTED' |
    'INVALID_RESPONSE') {
    super(code);
    this.name = 'MetaLeadAdsReadError';
  }
}
