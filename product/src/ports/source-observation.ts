import type { AuthContext } from './auth';
import type { CommercialEnvelope } from '../domain/envelope/envelope';

/** ADR-005/007: synthetic fixtures and authorized live read-only observations; never a verified provider attestation. */
export type SourceProvider = 'pancake' | 'meta-page' | 'zalo-oa' | 'zalo-personal' | 'google-ads' | 'tiktok-ads' | 'meta-ads' | 'hubspot';
export type SourceRoute =
  | 'pancake-synthetic' | 'meta-page-synthetic' | 'zalo-oa-synthetic' | 'zalo-personal-synthetic'
  | 'google-ads-synthetic' | 'tiktok-ads-synthetic' | 'meta-ads-synthetic' | 'hubspot-synthetic'
  | 'google-ads-reporting' | 'tiktok-ads-reporting' | 'meta-ads-reporting'
  | 'google-ads-live' | 'tiktok-ads-live' | 'meta-ads-live'
  | 'pancake-page-api' | 'pancake-pos-api' | 'meta-page-api' | 'zalo-oa-api' | 'zalo-personal-companion'
  | 'hubspot-private-app' | 'hubspot-oauth';
/** Live connection classification only; this does not authorize conversation intake. */
export const LIVE_SOURCE_CONNECTION_ROUTES: ReadonlySet<SourceRoute> = new Set<SourceRoute>([
  'google-ads-live', 'tiktok-ads-live', 'meta-ads-live',
  'pancake-page-api', 'pancake-pos-api', 'meta-page-api', 'zalo-oa-api',
  'zalo-personal-companion', 'hubspot-private-app', 'hubspot-oauth',
]);
export const KNOWN_SOURCE_ROUTES: ReadonlySet<SourceRoute> = new Set<SourceRoute>([
  'pancake-synthetic', 'meta-page-synthetic', 'zalo-oa-synthetic', 'zalo-personal-synthetic',
  'google-ads-synthetic', 'tiktok-ads-synthetic', 'meta-ads-synthetic', 'hubspot-synthetic',
  'google-ads-reporting', 'tiktok-ads-reporting', 'meta-ads-reporting',
  ...LIVE_SOURCE_CONNECTION_ROUTES,
]);
export const isKnownSourceRoute = (route: string): route is SourceRoute => KNOWN_SOURCE_ROUTES.has(route as SourceRoute);

export type SourceAuthority = 'synthetic_fixture' | 'authorized_live_api';
export type SourceConnectionHealth = 'SYNTHETIC_ONLY' | 'LIVE_READ_ONLY';
export type SourceNativeSystem = 'meta' | 'pancake' | 'zalo-oa' | 'zalo-personal';
export interface SourceObservation {
  readonly schemaVersion: 1;
  readonly provider: SourceProvider;
  readonly route: SourceRoute;
  /** Transport page/account binding; native original identity can refer to a different page namespace. */
  readonly accountId: string;
  readonly synthetic: boolean;
  readonly sourceAuthority: SourceAuthority;
  readonly completeness: 'UNKNOWN' | 'partial';
  readonly verification: 'UNVERIFIED';
  readonly receiptId: string;
  readonly native: {
    readonly system: SourceNativeSystem | null;
    readonly pageId: string | null;
    readonly conversationId: string | null;
    readonly messageId: string | null;
    readonly eventId: string | null;
    readonly revision: string | null;
  };
  readonly observedAt: string;
  readonly occurredAt: string | null;
  readonly lifecycle: 'upsert-observed' | 'deletion-labelled';
  readonly displayName: string;
  readonly rawPayload: {
    readonly utterance: string;
    readonly speaker: 'customer' | 'staff' | 'unknown';
    readonly original: Record<string, unknown>;
  };
}
export interface SourceConnection {
  readonly id: string;
  readonly workspaceId: string;
  readonly provider: SourceProvider;
  readonly route: SourceRoute;
  readonly pageId: string;
  readonly status: 'active' | 'revoked';
  readonly health: SourceConnectionHealth;
  /** Local persistence receipts only; never a provider cursor or successful sync. */
  readonly delivery?: { readonly receiptCount: number; readonly quarantineCount: number; readonly lastReceiptAt: string | null };
}
export interface SourceReceipt {
  readonly receiptId: string;
  readonly connectionId: string;
  readonly leadId: string | null;
  readonly envelopeId: string | null;
  readonly disposition: 'stored' | 'receipt_duplicate' | 'object_aligned' | 'distinct_event' | 'unknown';
  readonly quarantineReason: 'UNKNOWN_NATIVE_ID' | null;
  readonly verification: 'UNVERIFIED';
  readonly completeness: 'UNKNOWN';
}
export interface SourceEvidence {
  readonly receipt: SourceReceipt;
  readonly observation: Omit<SourceObservation, 'rawPayload'>;
  readonly envelope: CommercialEnvelope;
}
export interface SourceEvidencePageOptions { readonly limit?: number; readonly cursor?: string }
export interface SourceEvidencePage { readonly items: readonly SourceEvidence[]; readonly nextCursor: string | null }
export interface SourceConversationMessage { readonly messageId: string | null; readonly conversationId: string; readonly pageId: string | null; readonly observedAt: string; readonly utterance: string | null; readonly speaker: string; readonly receiptId: string; readonly verification: 'UNVERIFIED'; readonly completeness: 'UNKNOWN' }
export interface SourceConversationLead { readonly leadId: string; readonly displayName: string; readonly status: string }
export interface SourceConversation { readonly canonicalId: string; readonly conversationId: string; readonly connectionId: string; readonly pageId: string | null; readonly provider: SourceProvider | null; readonly messages: readonly SourceConversationMessage[]; readonly associatedLeads?: readonly SourceConversationLead[]; readonly associationState?: 'known' | 'none' | 'partial'; readonly messageHistoryLimit?: number; readonly messageHistoryTruncated?: boolean; readonly completeness: 'UNKNOWN'; readonly verification: 'UNVERIFIED' }
export interface SourceConversationPage { readonly items: readonly SourceConversation[]; readonly nextCursor: string | null }
export type PancakeInboxConnector = 'pancake-page-token-api' | 'pancake-remote-mcp';
export interface SourceConversationQuery extends SourceEvidencePageOptions {
  readonly conversationId?: string;
  readonly pageId?: string;
  readonly connectionId?: string;
  readonly provider?: SourceProvider;
  readonly actorRole?: AuthContext['role'];
  readonly scopedPancakeConnectors?: readonly PancakeInboxConnector[];
}
export interface SourceIntegrationStore {
  getConnection?(workspaceId: string, id: string): Promise<SourceConnection | null>;
  evidencePage?(workspaceId: string, leadId: string, actorId: string, options?: SourceEvidencePageOptions): Promise<SourceEvidencePage>;
  conversationPage?(workspaceId: string, actorId: string, options?: SourceConversationQuery): Promise<SourceConversationPage>;
  hasScopedPancakeInbox?(workspaceId: string, connectors: readonly PancakeInboxConnector[]): Promise<boolean>;
  recordConversationContextAccess?(ctx: AuthContext, scope: Pick<SourceConversation, 'conversationId' | 'connectionId' | 'pageId' | 'provider'>, count: number): Promise<void>;
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  listConnections(workspaceId: string): Promise<readonly SourceConnection[]>;
  intake(ctx: AuthContext, connectionId: string, observation: SourceObservation, options?: { readonly claimResponsibility: boolean }): Promise<SourceReceipt>;
  evidence(workspaceId: string, leadId: string, actorId: string): Promise<readonly SourceEvidence[]>;
}
export class SourceIntegrationError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}
export const SOURCE_INTEGRATION_SERVICE = Symbol('SOURCE_INTEGRATION_SERVICE');
