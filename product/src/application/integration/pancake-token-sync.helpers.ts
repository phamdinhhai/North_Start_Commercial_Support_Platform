import type { AuthContext } from '../../ports/auth';
import type { ConnectorCheckpointStorePort } from '../../ports/connector-destination';
import type { ConnectorSyncOutcome, IntegrationHistoryMode, IntegrationSyncDateCoverage } from '../../ports/integration-sync';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceReceipt } from '../../ports/source-observation';
import type { NormalizedPancakeMessage } from './pancake-token-normalize';

export interface QuarantinedPancakeRecord {
  readonly conversationId: string;
  readonly messageId: string;
  readonly reason: string;
  readonly quarantineReceiptId: string | null;
  readonly recoveryAction: string;
}

export async function recordPancakeQuarantine(input: {
  readonly actor: AuthContext;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly pageId: string;
  readonly route: 'pancake-page-api' | 'pancake-synthetic';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly observedAt: string;
  readonly msg: NormalizedPancakeMessage;
  readonly reason: string;
  readonly intake: (ctx: AuthContext, connectionId: string, obs: unknown, opts?: { claimResponsibility: boolean }) => Promise<SourceReceipt>;
}): Promise<QuarantinedPancakeRecord> {
  const { actor, connectionId, connectorId, pageId, route, executionMode, observedAt, msg, reason, intake } = input;
  const quarantineObs = {
    schemaVersion: 1,
    provider: 'pancake' as const,
    route,
    accountId: pageId,
    synthetic: executionMode !== 'live',
    sourceAuthority: executionMode === 'live' ? ('authorized_live_api' as const) : ('synthetic_fixture' as const),
    completeness: 'UNKNOWN' as const,
    verification: 'UNVERIFIED' as const,
    receiptId: `quarantine:${pageId}:${msg.conversationId}:${msg.messageId}`.slice(0, 128),
    native: {
      system: 'pancake' as const,
      pageId,
      conversationId: msg.conversationId,
      messageId: null,
      eventId: null,
      revision: null,
    },
    observedAt,
    occurredAt: msg.occurredAt,
    lifecycle: 'upsert-observed' as const,
    displayName: `Quarantined ${msg.conversationId}`.slice(0, 128),
    rawPayload: {
      utterance: '',
      speaker: msg.speaker,
      original: {
        connector: connectorId,
        quarantinedMessageId: msg.messageId,
        quarantinedConversationId: msg.conversationId,
        quarantineReason: reason.slice(0, 256),
        recoveryAction: 'REPLAY_EXACT_CONVERSATION_AFTER_INSPECTION',
      },
    },
  };
  let quarantineReceiptId: string | null = null;
  try {
    const qRec = await intake(actor, connectionId, quarantineObs, { claimResponsibility: false });
    quarantineReceiptId = qRec.receiptId;
  } catch {
    /* best-effort quarantine receipt; failure still tracked in failedRecords & quarantinedRecords */
  }
  return Object.freeze({
    conversationId: msg.conversationId,
    messageId: msg.messageId,
    reason,
    quarantineReceiptId,
    recoveryAction: `Replay conversationId=${msg.conversationId} after schema inspection`,
  });
}

export async function persistPancakeSyncCheckpoint(input: {
  readonly checkpointStore: ConnectorCheckpointStorePort;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly resourceScope: string;
  readonly actorUserId: string;
  readonly continuationCursor: string | null;
  readonly truncated: boolean;
  readonly newlyAdmitted: number;
  readonly duplicateReceipts: number;
  readonly observedAt: string;
  readonly now: Date;
}): Promise<void> {
  const key = {
    workspaceId: input.workspaceId,
    connectionId: input.connectionId,
    connectorId: input.connectorId,
    resourceScope: input.resourceScope,
  };
  if (!input.checkpointStore.claimLease) return;
  const cpLease = await input.checkpointStore.claimLease(key, {
    leaseOwner: `pancake-sync:${input.actorUserId}`,
    ttlMs: 60_000,
    now: input.now,
  }).catch(() => null);
  if (!cpLease) return;
  const watermark = input.continuationCursor
    ?? (input.truncated ? `partial:${input.observedAt}` : `completed:${input.observedAt}`);
  const outcome: ConnectorSyncOutcome = input.newlyAdmitted > 0
    ? 'persisted_new_records'
    : input.duplicateReceipts > 0
      ? 'replayed_no_new_records'
      : 'empty_provider_result';
  await input.checkpointStore.advanceCheckpoint(key, {
    leaseToken: cpLease.leaseToken,
    cursorWatermark: watermark,
    cursorStrategy: 'composite_cursor',
    recordsPersistedDelta: input.newlyAdmitted,
    syncOutcome: outcome,
    updatedAt: input.observedAt,
  }).catch(() => undefined);
}

export function buildPancakeDateCoverage(input: {
  readonly historyMode?: IntegrationHistoryMode;
  readonly requestedSince?: string;
  readonly requestedUntil?: string;
  readonly effectiveSince?: string;
  readonly effectiveUntil: string;
  readonly syncWindowDays?: number;
  readonly truncated: boolean;
}): IntegrationSyncDateCoverage | undefined {
  if (!input.effectiveSince) return undefined;
  const spanDays = Math.max(
    1,
    Math.floor((Date.parse(`${input.effectiveUntil}T00:00:00.000Z`) - Date.parse(`${input.effectiveSince}T00:00:00.000Z`)) / 86_400_000) + 1,
  );
  return Object.freeze({
    historyMode: input.historyMode ?? (
      input.requestedSince || input.requestedUntil
        ? 'custom_range'
        : spanDays === 7 ? 'preset_7d' : spanDays === 90 ? 'preset_90d' : spanDays === 365 ? 'preset_365d' : 'preset_30d'
    ),
    requestedSince: input.requestedSince ?? input.effectiveSince,
    requestedUntil: input.requestedUntil ?? input.effectiveUntil,
    effectiveSince: input.effectiveSince,
    effectiveUntil: input.effectiveUntil,
    effectiveWindowDays: spanDays,
    boundedByProviderLimit: input.truncated,
  });
}
