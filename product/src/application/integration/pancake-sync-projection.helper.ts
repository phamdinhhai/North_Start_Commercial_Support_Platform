import type { AuthContext } from '../../ports/auth';
import { mapPancakeMessagesResponseContext } from './pancake-native-customer-context';
import type { PancakeConversationContextEnvelope } from './pancake-token-http';
import type { NormalizedPancakeMessage } from './pancake-token-normalize';

export interface PancakeCanonicalCustomerProjectorPort {
  (actor: AuthContext, record: {
    readonly identity: {
      readonly pageId: string; readonly pageCustomerId: string | null; readonly psid: string | null;
      readonly globalCustomerId: string | null; readonly globalCustomerScopeVerification: 'UNVERIFIED_DOCUMENTED_GLOBAL_ID' | 'NOT_PRESENT';
    };
    readonly name: string | null; readonly gender?: string | null; readonly birthday?: string | null;
    readonly livesIn?: string | null; readonly canInbox?: boolean | null; readonly avatarUrl?: string | null;
    readonly orderCount?: number | null; readonly purchasedAmount?: number | null; readonly levelName?: string | null;
    readonly recentOrdersSummary?: readonly Readonly<Record<string, unknown>>[];
    readonly adClicks?: readonly Readonly<Record<string, unknown>>[];
    readonly phoneNumbers: readonly string[]; readonly emails: readonly string[]; readonly tags: readonly string[];
    readonly allowUseDataForTrainingAi: boolean | null;
  }): Promise<{ readonly customerId: string; readonly created: boolean }>;
}

export interface PancakeMediaReferenceRegistrarPort {
  (actor: AuthContext, input: {
    readonly domain: 'avatar' | 'conversation_attachment';
    readonly provider: string;
    readonly sourceObjectRef: string;
    readonly sourceUrl?: string | null;
    readonly mimeType?: string | null;
  }): Promise<void>;
}

export async function projectPancakeSyncArtifacts(input: {
  readonly actor: AuthContext;
  readonly pageId: string;
  readonly messages: readonly NormalizedPancakeMessage[];
  readonly conversationContexts?: readonly PancakeConversationContextEnvelope[];
  readonly includeCustomers: boolean;
  readonly projectCanonicalCustomer?: PancakeCanonicalCustomerProjectorPort | null;
  readonly registerMediaReference?: PancakeMediaReferenceRegistrarPort | null;
}): Promise<void> {
  if (input.registerMediaReference) {
    for (const msg of input.messages) {
      if (!msg.attachments?.length) continue;
      for (let idx = 0; idx < msg.attachments.length; idx += 1) {
        const att = msg.attachments[idx]!;
        if (!att.url) continue;
        await input.registerMediaReference(input.actor, {
          domain: 'conversation_attachment',
          provider: 'pancake',
          sourceObjectRef: `${msg.messageId}:att:${idx}`,
          sourceUrl: att.url,
          mimeType: att.mimeType ?? null,
        }).catch(() => undefined);
      }
    }
  }
  if (!input.projectCanonicalCustomer || !input.includeCustomers || !input.conversationContexts?.length) return;
  for (const env of input.conversationContexts) {
    if (!env.rawMessagesResponse) continue;
    const mapped = mapPancakeMessagesResponseContext({
      workspaceId: input.actor.workspaceId,
      accountId: input.pageId,
      pageId: input.pageId,
      conversationId: env.conversationId,
      messagesResponse: env.rawMessagesResponse,
      conversation: env.rawConversation,
      allowContactPii: false,
    });
    const firstIdentity = mapped.customers[0];
    if (!firstIdentity || (!firstIdentity.pageCustomerId && !firstIdentity.psid && !firstIdentity.globalCustomerId)) continue;
    const pc = mapped.conversationContext.pageCustomer;
    const rawCustList = Array.isArray(env.rawMessagesResponse.customers) ? env.rawMessagesResponse.customers : [];
    const firstRawCust = rawCustList[0] && typeof rawCustList[0] === 'object' ? (rawCustList[0] as Record<string, unknown>) : null;
    const rawAvatar = typeof pc?.avatar === 'string' ? pc.avatar : typeof firstRawCust?.avatar === 'string' ? firstRawCust.avatar : typeof firstRawCust?.avatar_url === 'string' ? firstRawCust.avatar_url : null;
    const avatarUrl = rawAvatar && /^https?:\/\//i.test(rawAvatar) ? rawAvatar : null;
    await input.projectCanonicalCustomer(input.actor, {
      identity: firstIdentity,
      name: typeof pc?.name === 'string' ? pc.name : typeof mapped.convFrom?.name === 'string' ? mapped.convFrom.name : null,
      gender: mapped.gender ?? null,
      birthday: mapped.birthday ?? null,
      livesIn: mapped.livesIn ?? null,
      canInbox: mapped.canInbox,
      avatarUrl,
      orderCount: mapped.recentOrders.length || null,
      recentOrdersSummary: mapped.recentOrders,
      adClicks: mapped.adClicks,
      phoneNumbers: mapped.recentPhoneNumbers,
      emails: mapped.recentEmails,
      tags: [],
      allowUseDataForTrainingAi: mapped.allowUseDataForTrainingAi,
    }).catch(() => undefined);
    if (input.registerMediaReference && avatarUrl) {
      const custRef = firstIdentity.pageCustomerId ?? firstIdentity.psid ?? firstIdentity.globalCustomerId ?? env.conversationId;
      await input.registerMediaReference(input.actor, {
        domain: 'avatar',
        provider: 'pancake',
        sourceObjectRef: `pancake:avatar:${input.pageId}:${custRef}`,
        sourceUrl: avatarUrl,
      }).catch(() => undefined);
    }
  }
}
