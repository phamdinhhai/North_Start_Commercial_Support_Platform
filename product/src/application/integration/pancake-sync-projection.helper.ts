import type { AuthContext } from '../../ports/auth';
import { buildPancakeIdentityEvidence, mapPancakeMessagesResponseContext, redactPiiRecursive } from './pancake-native-customer-context';
import type { PancakeConversationContextEnvelope } from './pancake-token-http';
import type { NormalizedPancakeMessage } from './pancake-token-normalize';

export interface PancakeCanonicalCustomerProjectorPort {
  (actor: AuthContext, record: {
    readonly identity: {
      readonly pageId: string; readonly pageCustomerId: string | null; readonly psid: string | null;
      readonly globalCustomerId: string | null; readonly globalCustomerScopeVerification: 'UNVERIFIED_DOCUMENTED_GLOBAL_ID' | 'NOT_PRESENT';
    };
    readonly name: string | null; readonly gender?: string | null; readonly birthday?: string | null;
    readonly livesIn?: string | null; readonly canInbox?: boolean | null; readonly isBanned?: boolean | null;
    readonly avatarUrl?: string | null;
    readonly orderCount?: number | null; readonly purchasedAmount?: number | null; readonly levelName?: string | null;
    readonly recentOrdersSummary?: readonly Readonly<Record<string, unknown>>[];
    readonly adClicks?: readonly Readonly<Record<string, unknown>>[];
    readonly notes?: readonly Readonly<Record<string, unknown>>[];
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

export interface PancakeSyncArtifactsOutcome {
  readonly customersProjected: number;
  readonly customersFailed: number;
  readonly mediaRegistered: number;
  readonly mediaFailed: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const optStr = (v: unknown, max = 256): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

function extractTagNames(rawTags: unknown): string[] {
  if (!Array.isArray(rawTags)) return [];
  const out: string[] = [];
  for (const item of rawTags) {
    const label = isObj(item)
      ? optStr(item.text ?? item.name ?? item.label, 80)
      : optStr(item, 80);
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

function extractContactStrings(raw: Record<string, unknown>, keys: readonly string[]): string[] {
  const out: string[] = [];
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === 'string' && val.trim()) {
      const clean = val.trim().slice(0, 128);
      if (!out.includes(clean)) out.push(clean);
    } else if (Array.isArray(val)) {
      for (const item of val) {
        const s = isObj(item)
          ? optStr(item.phone_number ?? item.phone ?? item.email ?? item.value, 128)
          : optStr(item, 128);
        if (s && !out.includes(s)) out.push(s);
        if (out.length >= 10) break;
      }
    }
  }
  return out;
}

function sanitizeNotesList(rawNotes: readonly Readonly<Record<string, unknown>>[]): readonly Readonly<Record<string, unknown>>[] {
  const masked: string[] = [];
  const out: Readonly<Record<string, unknown>>[] = [];
  for (const n of rawNotes.slice(0, 20)) {
    const safe = redactPiiRecursive(n, masked, 'note');
    const msg = optStr(safe.message ?? safe.content, 500);
    if (!msg) continue;
    const createdBy = isObj(safe.created_by)
      ? optStr(safe.created_by.fb_name ?? safe.created_by.name, 100)
      : optStr(safe.created_by, 100);
    const createdAt = optStr(safe.created_at ?? safe.updated_at, 64);
    const id = optStr(safe.id, 80);
    out.push(Object.freeze({
      ...(id ? { id } : {}),
      message: msg,
      ...(createdBy ? { createdBy } : {}),
      ...(createdAt ? { createdAt } : {}),
    }));
  }
  return out;
}

export async function projectPancakeSyncArtifacts(input: {
  readonly actor: AuthContext;
  readonly pageId: string;
  readonly messages: readonly NormalizedPancakeMessage[];
  readonly conversationContexts?: readonly PancakeConversationContextEnvelope[];
  readonly pageCustomers?: readonly Record<string, unknown>[];
  readonly includeCustomers: boolean;
  readonly projectCanonicalCustomer?: PancakeCanonicalCustomerProjectorPort | null;
  readonly registerMediaReference?: PancakeMediaReferenceRegistrarPort | null;
}): Promise<PancakeSyncArtifactsOutcome> {
  let customersProjected = 0;
  let customersFailed = 0;
  let mediaRegistered = 0;
  let mediaFailed = 0;

  if (input.registerMediaReference) {
    for (const msg of input.messages) {
      if (!msg.attachments?.length) continue;
      for (let idx = 0; idx < msg.attachments.length; idx += 1) {
        const att = msg.attachments[idx]!;
        if (!att.url) continue;
        try {
          await input.registerMediaReference(input.actor, {
            domain: 'conversation_attachment',
            provider: 'pancake',
            sourceObjectRef: `${msg.messageId}:att:${idx}`,
            sourceUrl: att.url,
            mimeType: att.mimeType ?? null,
          });
          mediaRegistered += 1;
        } catch {
          mediaFailed += 1;
        }
      }
    }
  }

  if (!input.projectCanonicalCustomer || !input.includeCustomers) {
    return Object.freeze({ customersProjected, customersFailed, mediaRegistered, mediaFailed });
  }

  const tagsByConversation = new Map<string, string[]>();
  for (const msg of input.messages) {
    if (!msg.tags?.length) continue;
    const list = tagsByConversation.get(msg.conversationId) ?? [];
    for (const t of msg.tags) {
      if (!list.includes(t)) list.push(t);
    }
    tagsByConversation.set(msg.conversationId, list);
  }

  // 1. Project customers from conversation message envelopes (with tags, notes, orders, adClicks)
  for (const env of input.conversationContexts ?? []) {
    if (!env.rawMessagesResponse) continue;
    const mapped = mapPancakeMessagesResponseContext({
      workspaceId: input.actor.workspaceId,
      accountId: input.pageId,
      pageId: input.pageId,
      conversationId: env.conversationId,
      messagesResponse: env.rawMessagesResponse,
      conversation: env.rawConversation,
      allowContactPii: true,
    });
    const firstIdentity = mapped.customers[0];
    if (!firstIdentity || (!firstIdentity.pageCustomerId && !firstIdentity.psid && !firstIdentity.globalCustomerId)) continue;
    const pc = mapped.conversationContext.pageCustomer;
    const rawCustList = Array.isArray(env.rawMessagesResponse.customers) ? env.rawMessagesResponse.customers : [];
    const firstRawCust = isObj(rawCustList[0]) ? rawCustList[0] : null;
    const rawAvatar = typeof pc?.avatar === 'string'
      ? pc.avatar
      : typeof firstRawCust?.avatar === 'string'
        ? firstRawCust.avatar
        : typeof firstRawCust?.avatar_url === 'string'
          ? firstRawCust.avatar_url
          : null;
    const permanentPancakeAvatar = firstIdentity.psid
      ? `https://pages.fm/api/v1/pages/${encodeURIComponent(input.pageId)}/avatar/${encodeURIComponent(firstIdentity.psid)}`
      : null;
    const avatarUrl = permanentPancakeAvatar ?? (rawAvatar && /^https?:\/\//i.test(rawAvatar) ? rawAvatar : null);
    const convTags = [
      ...new Set([
        ...extractTagNames(env.rawConversation?.tags),
        ...(tagsByConversation.get(env.conversationId) ?? []),
      ]),
    ];
    const orderCount = typeof pc?.order_count === 'number'
      ? pc.order_count
      : (mapped.recentOrders.length || null);
    const purchasedAmount = typeof pc?.purchased_amount === 'number' ? pc.purchased_amount : null;
    const levelName = optStr(pc?.level_name, 64);
    const sanitizedNotes = sanitizeNotesList(mapped.notes);

    try {
      await input.projectCanonicalCustomer(input.actor, {
        identity: firstIdentity,
        name: typeof pc?.name === 'string' ? pc.name : typeof mapped.convFrom?.name === 'string' ? mapped.convFrom.name : null,
        gender: mapped.gender ?? null,
        birthday: mapped.birthday ?? null,
        livesIn: mapped.livesIn ?? null,
        canInbox: mapped.canInbox,
        isBanned: mapped.isBanned ?? null,
        avatarUrl,
        orderCount,
        purchasedAmount,
        levelName,
        recentOrdersSummary: mapped.recentOrders,
        adClicks: mapped.adClicks,
        notes: sanitizedNotes,
        phoneNumbers: mapped.recentPhoneNumbers,
        emails: mapped.recentEmails,
        tags: convTags,
        allowUseDataForTrainingAi: mapped.allowUseDataForTrainingAi,
      });
      customersProjected += 1;
    } catch {
      customersFailed += 1;
    }

    if (input.registerMediaReference && avatarUrl) {
      const custRef = firstIdentity.pageCustomerId ?? firstIdentity.psid ?? firstIdentity.globalCustomerId ?? env.conversationId;
      try {
        await input.registerMediaReference(input.actor, {
          domain: 'avatar',
          provider: 'pancake',
          sourceObjectRef: `pancake:avatar:${input.pageId}:${custRef}`,
          sourceUrl: avatarUrl,
        });
        mediaRegistered += 1;
      } catch {
        mediaFailed += 1;
      }
    }
  }

  // 2. Project customers from official Pancake `GET /page_customers` directory
  for (const raw of input.pageCustomers ?? []) {
    if (!isObj(raw)) continue;
    const identity = buildPancakeIdentityEvidence(
      { workspaceId: input.actor.workspaceId, accountId: input.pageId, pageId: input.pageId },
      raw,
    );
    if (!identity.pageCustomerId && !identity.psid && !identity.globalCustomerId) continue;
    const rawAvatar = optStr(raw.avatar ?? raw.avatar_url, 1024);
    const permanentPancakeAvatar = identity.psid
      ? `https://pages.fm/api/v1/pages/${encodeURIComponent(input.pageId)}/avatar/${encodeURIComponent(identity.psid)}`
      : null;
    const avatarUrl = permanentPancakeAvatar ?? (rawAvatar && /^https?:\/\//i.test(rawAvatar) ? rawAvatar : null);
    const rawNotes = Array.isArray(raw.notes) ? raw.notes.filter(isObj) : [];
    const sanitizedNotes = sanitizeNotesList(rawNotes);
    const tags = extractTagNames(raw.tags);

    try {
      await input.projectCanonicalCustomer(input.actor, {
        identity,
        name: optStr(raw.name, 160),
        gender: optStr(raw.gender, 32),
        birthday: optStr(raw.birthday, 64),
        livesIn: optStr(raw.lives_in, 160),
        canInbox: typeof raw.can_inbox === 'boolean' ? raw.can_inbox : null,
        isBanned: typeof raw.is_banned === 'boolean' ? raw.is_banned : null,
        avatarUrl,
        orderCount: typeof raw.order_count === 'number' ? raw.order_count : null,
        purchasedAmount: typeof raw.purchased_amount === 'number' ? raw.purchased_amount : null,
        levelName: optStr(raw.level_name, 64),
        notes: sanitizedNotes,
        phoneNumbers: extractContactStrings(raw, ['recent_phone_numbers', 'phone_numbers', 'phone_number', 'phone']),
        emails: extractContactStrings(raw, ['recent_emails', 'emails', 'email', 'fb_email']),
        tags,
        allowUseDataForTrainingAi: typeof raw.allow_use_data_for_training_ai === 'boolean'
          ? raw.allow_use_data_for_training_ai
          : null,
      });
      customersProjected += 1;
    } catch {
      customersFailed += 1;
    }

    if (input.registerMediaReference && avatarUrl) {
      const custRef = identity.pageCustomerId ?? identity.psid ?? identity.globalCustomerId ?? 'unknown';
      try {
        await input.registerMediaReference(input.actor, {
          domain: 'avatar',
          provider: 'pancake',
          sourceObjectRef: `pancake:avatar:${input.pageId}:${custRef}`,
          sourceUrl: avatarUrl,
        });
        mediaRegistered += 1;
      } catch {
        mediaFailed += 1;
      }
    }
  }

  return Object.freeze({ customersProjected, customersFailed, mediaRegistered, mediaFailed });
}
