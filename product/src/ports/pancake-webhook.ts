export const PANCAKE_CHAT_WEBHOOK_EVENTS = ['messaging', 'conversation', 'post', 'subscription', 'connect_status'] as const;
export type PancakeChatWebhookEventType = (typeof PANCAKE_CHAT_WEBHOOK_EVENTS)[number];
export const PANCAKE_CHAT_OFFICIAL_SOURCE_IP = '203.171.22.6';
export const PANCAKE_CHAT_WEBHOOK_ACK_DEADLINE_MS = 4_500;
export const PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE = Symbol('PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE');

export const PANCAKE_CHAT_WEBHOOK_SINGLE_SLOT_DISCLOSURE =
  'Pancake supports only 1 active webhook slot per Page (Settings -> Tools -> Webhook). Registering this callback URL in Pancake replaces any existing webhook configured on that Page.';

export type PancakeChatWebhookBindingStatus = 'active' | 'paused' | 'revoked';

export interface PancakeChatWebhookBinding {
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly boundPageId: string;
  /** Raw secret (in-memory unit tests only; PG rows store SHA-256 `callbackSecretHash` only). */
  readonly callbackPathSecret?: string;
  /** SHA-256 hex digest of the callback path secret (durable PG storage). */
  readonly callbackSecretHash?: string;
  readonly status: PancakeChatWebhookBindingStatus;
  readonly enforceSourceIpAllowlist?: boolean;
  readonly allowedSourceIps?: readonly string[];
  readonly subscribedEvents?: readonly PancakeChatWebhookEventType[];
  readonly trustedProxyIps?: readonly string[];
  readonly createdBy?: string | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly revokedAt?: string | null;
}

export interface PancakeChatWebhookBindingSummary {
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly pageId: string;
  readonly status: PancakeChatWebhookBindingStatus;
  readonly allowedSourceIps: readonly string[];
  readonly subscribedEvents: readonly PancakeChatWebhookEventType[];
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revokedAt: string | null;
  readonly singleSlotDisclosure: string;
}

export interface PancakeChatWebhookDurableRecord {
  readonly admissionId: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly pageId: string;
  readonly eventType: PancakeChatWebhookEventType;
  readonly requestId: string | null;
  readonly conversationId: string | null;
  readonly version: number | null;
  readonly payloadDigest: string;
  readonly receivedAt: string;
  readonly protectedPayload?: Readonly<Record<string, unknown>>;
}

export interface PancakeChatWebhookAtomicResult {
  readonly disposition: 'admitted' | 'duplicate_request_id' | 'stale_version_ignored';
  readonly lastProcessedVersion?: number | null;
  readonly queuedJobId?: string | null;
}

export interface PancakeChatWebhookAdmissionStore {
  getBinding(connectionId: string): Promise<PancakeChatWebhookBinding | null>;
  upsertDurableBinding?(input: {
    readonly workspaceId: string;
    readonly connectionId: string;
    readonly pageId: string;
    readonly callbackPathSecret: string;
    readonly allowedSourceIps?: readonly string[];
    readonly subscribedEvents?: readonly PancakeChatWebhookEventType[];
    readonly status?: PancakeChatWebhookBindingStatus;
    readonly createdBy: string;
  }): Promise<PancakeChatWebhookBindingSummary>;
  listWorkspaceBindings?(workspaceId: string): Promise<readonly PancakeChatWebhookBindingSummary[]>;
  updateBindingStatus?(workspaceId: string, connectionId: string, status: PancakeChatWebhookBindingStatus): Promise<PancakeChatWebhookBindingSummary | null>;
  hasRequestId(workspaceId: string, connectionId: string, requestId: string): Promise<boolean>;
  getConversationVersion(workspaceId: string, connectionId: string, conversationId: string): Promise<number | null>;
  persistAdmission(record: PancakeChatWebhookDurableRecord): Promise<void>;
  admitAtomic?(record: PancakeChatWebhookDurableRecord): Promise<PancakeChatWebhookAtomicResult>;
  recordDeliveryHealth?(connectionId: string, ok: boolean, occurredAtIso: string): Promise<void>;
}

export interface NativePancakeChatWebhookAdmissionResult {
  readonly accepted: boolean;
  readonly disposition: 'admitted' | 'duplicate_request_id' | 'stale_version_ignored';
  readonly eventType: PancakeChatWebhookEventType;
  readonly pageId: string;
  readonly requestId: string | null;
  readonly conversationId: string | null;
  readonly version: number | null;
  readonly lastProcessedVersion?: number | null;
  readonly admissionId: string | null;
  readonly queuedJobId?: string | null;
  readonly ackWithinMs: number;
  readonly completeness: 'UNKNOWN';
  readonly verification: 'UNVERIFIED';
}
