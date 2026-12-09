export const META_LEAD_ADS_FIXTURE_FACTORY = Symbol('META_LEAD_ADS_FIXTURE_FACTORY');

export interface MetaLeadAdsScope {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly pageId: string;
  readonly formId: string;
  readonly appSecret?: Uint8Array;
  readonly managedBearer?: boolean;
  readonly syntheticContactFields?: true;
}

export type MetaSubmittedContactFields = Readonly<Partial<Record<'email' | 'phone_number', 'PRESENT' | 'EMPTY'>>>;
export const META_J02_FIXTURE_EMAIL = 'j02-learner@example.invalid';
export const META_J02_EMAIL_FIXTURE = 'J02_SYNTHETIC_EMAIL_V1';

export interface MetaLeadAdsObservation {
  readonly pageId: string;
  readonly formId: string;
  readonly leadId: string;
  readonly createdAt: string;
  readonly submittedContactFields?: MetaSubmittedContactFields;
  readonly syntheticEmailFixture?: typeof META_J02_EMAIL_FIXTURE;
}

export interface MetaLeadQualificationObservation extends MetaLeadAdsObservation {
  readonly nativeObservationId: string;
  readonly firstSeenAt: string;
  readonly firstReceiptId: string;
  readonly deliveries: readonly {
    readonly receiptId: string;
    readonly connectionId: string;
    readonly captureId: string;
    readonly receivedAt: string;
    readonly source: 'FORM_DISCOVERY' | 'SIGNED_WEBHOOK' | 'KNOWN_LEAD_RECOVERY' | 'UNKNOWN';
    readonly submittedContactFields?: MetaSubmittedContactFields;
    readonly syntheticEmailFixture?: typeof META_J02_EMAIL_FIXTURE;
  }[];
  readonly deliveryHistoryTruncated: boolean;
  readonly timestampAgreement: 'MATCHED_IN_INSPECTED_DELIVERIES' | 'CONFLICT_IN_INSPECTED_DELIVERIES' | 'UNKNOWN';
  readonly completeness: 'UNKNOWN';
  readonly contactFieldAvailability: Readonly<Record<keyof MetaSubmittedContactFields, 'PRESENT' | 'EMPTY' | 'UNKNOWN'>>;
  readonly conflictingContactFields: readonly (keyof MetaSubmittedContactFields)[];
}

export type MetaLeadQualificationListItem = Pick<MetaLeadQualificationObservation,
  'leadId' | 'createdAt' | 'nativeObservationId' | 'firstSeenAt' | 'firstReceiptId'> & {
  readonly eligibleReceiptId?: string;
};
export const META_QUALIFICATION_LIMIT = 100;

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
