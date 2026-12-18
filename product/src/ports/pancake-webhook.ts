export const PANCAKE_CHAT_WEBHOOK_EVENTS = ['messaging', 'conversation', 'post', 'subscription', 'connect_status'] as const;
export type PancakeChatWebhookEventType = (typeof PANCAKE_CHAT_WEBHOOK_EVENTS)[number];
export const PANCAKE_CHAT_OFFICIAL_SOURCE_IP = '203.171.22.6';
export const PANCAKE_CHAT_WEBHOOK_ACK_DEADLINE_MS = 4_500;
export const PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE = Symbol('PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE');

export interface PancakeChatWebhookBinding {
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly boundPageId: string;
  readonly callbackPathSecret: string;
  readonly status: 'active' | 'revoked';
  readonly enforceSourceIpAllowlist?: boolean;
  readonly allowedSourceIps?: readonly string[];
  readonly trustedProxyIps?: readonly string[];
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
