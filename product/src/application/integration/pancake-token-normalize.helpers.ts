import { sanitizeExternalAssetUrl } from './pancake-content-sanitizer';

const MAX_PROTECTED_EVIDENCE_BYTES = 16_384;
const MAX_EVIDENCE_STRING_CHARS = 2048;

export interface PancakeFieldLossAccounting {
  readonly droppedFields: readonly string[];
  readonly truncatedFields: readonly string[];
  readonly originalByteSize: number;
  readonly retainedByteSize: number;
}

export function buildProtectedEvidencePayloadWithRedactor(
  rawMsg: Record<string, unknown>,
  redact: (s: string) => string,
  preTruncatedFields: readonly string[] = [],
  maxBytes = MAX_PROTECTED_EVIDENCE_BYTES,
): { readonly payload: Readonly<Record<string, unknown>>; readonly fieldLossAccounting: PancakeFieldLossAccounting } {
  const originalByteSize = Buffer.byteLength(JSON.stringify(rawMsg), 'utf8');
  const truncatedSet = new Set<string>(preTruncatedFields);
  const droppedFields: string[] = [];
  const retained: Record<string, unknown> = {};
  let retainedByteSize = 2;
  const sanitizeEvidenceValue = (key: string, value: unknown): unknown => {
    if (typeof value === 'string') {
      const redacted = redact(value);
      if (redacted.length > MAX_EVIDENCE_STRING_CHARS) { truncatedSet.add(key); return redacted.slice(0, MAX_EVIDENCE_STRING_CHARS); }
      return redacted;
    }
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
    const serialized = redact(JSON.stringify(value));
    if (serialized.length > MAX_EVIDENCE_STRING_CHARS) { truncatedSet.add(key); return serialized.slice(0, MAX_EVIDENCE_STRING_CHARS); }
    try { return JSON.parse(serialized); } catch { return serialized; }
  };
  for (const [key, value] of Object.entries(rawMsg)) {
    if (value === undefined) continue;
    const safeVal = sanitizeEvidenceValue(key, value);
    const entryBytes = Buffer.byteLength(JSON.stringify(key) + ':' + JSON.stringify(safeVal), 'utf8') + (retainedByteSize > 2 ? 1 : 0);
    if (retainedByteSize + entryBytes > maxBytes) { droppedFields.push(key); continue; }
    retained[key] = safeVal;
    retainedByteSize += entryBytes;
  }
  return {
    payload: Object.freeze(retained),
    fieldLossAccounting: Object.freeze({
      droppedFields: Object.freeze(droppedFields),
      truncatedFields: Object.freeze([...truncatedSet]),
      originalByteSize,
      retainedByteSize,
    }),
  };
}

export interface PancakeMessageActorMetadata {
  readonly senderId: string | null;
  readonly senderName: string | null;
  readonly adminId: string | null;
  readonly adminName: string | null;
  readonly isAutomated: boolean;
  readonly aiGenerated: boolean;
}

export interface PancakeConversationSummaryMetadata {
  readonly conversationInsertedAt: string | null;
  readonly conversationUpdatedAt: string | null;
  readonly seen: boolean | null;
  readonly messageCount: number | null;
  readonly hasPhone: boolean | null;
  readonly snippet: string | null;
  readonly fromPsid: string | null;
  readonly pageCustomerId: string | null;
  readonly globalCustomerId: string | null;
  readonly assigneeIds: readonly string[];
  readonly currentAssignUsers: readonly Readonly<Record<string, unknown>>[];
  readonly lastSentBy: Readonly<Record<string, unknown>> | null;
  readonly customerProfileSummary: Readonly<Record<string, unknown>> | null;
}

const isRec = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const safeId = (v: unknown): string | null => {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
};
const safeStr = (v: unknown, max = 256): string | null => {
  if (typeof v !== 'string') return null;
  const cleaned = v.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return cleaned ? cleaned.slice(0, max) : null;
};

export function extractPancakeMessageActor(rawMsg: Record<string, unknown>): PancakeMessageActorMetadata {
  const from = isRec(rawMsg.from) ? rawMsg.from : null;
  const senderId = safeId(from?.id ?? rawMsg.sender_id);
  const senderName = safeStr(from?.name ?? rawMsg.sender_name, 128);
  const adminId = safeId(from?.admin_id ?? rawMsg.admin_id);
  const adminName = safeStr(from?.admin_name ?? rawMsg.admin_name ?? (adminId ? from?.name : undefined), 128);
  const isAutomated = rawMsg.is_automated === true || rawMsg.automated === true || rawMsg.is_bot === true || rawMsg.sent_by_bot === true;
  const aiGenerated = rawMsg.ai_generated === true || rawMsg.is_ai_generated === true || rawMsg.from_ai === true;
  return { senderId, senderName, adminId, adminName, isAutomated, aiGenerated };
}

export function extractPancakeConversationSummary(
  conv: Record<string, unknown> | undefined,
  rawMessagesResponse: Record<string, unknown> | null | undefined,
  normalizeTs: (v: unknown) => string | null,
): PancakeConversationSummaryMetadata | null {
  if (!conv && !rawMessagesResponse) return null;
  const c = conv ?? {};
  const r = rawMessagesResponse ?? {};
  const pageCustomer = isRec(c.page_customer) ? c.page_customer : null;
  const firstCustomer = Array.isArray(c.customers) && isRec(c.customers[0])
    ? c.customers[0]
    : Array.isArray(r.customers) && isRec(r.customers[0])
      ? r.customers[0]
      : null;
  const convFrom = isRec(r.conv_from) ? r.conv_from : isRec(c.from) ? c.from : null;

  const assigneeIds = Array.isArray(c.assignee_ids)
    ? c.assignee_ids.map((id) => safeId(id)).filter((id): id is string => id !== null).slice(0, 30)
    : [];
  const currentAssignUsers = Array.isArray(c.current_assign_users)
    ? c.current_assign_users.filter(isRec).slice(0, 30).map((u) => Object.freeze({
        id: safeId(u.id ?? u.user_id),
        name: safeStr(u.name, 128),
        ...(sanitizeExternalAssetUrl(u.avatar_url ?? u.avatar) ? { avatarUrl: sanitizeExternalAssetUrl(u.avatar_url ?? u.avatar) } : {}),
      }))
    : [];
  const rawLastSentBy = isRec(c.last_sent_by) ? c.last_sent_by : null;
  const lastSentBy = rawLastSentBy
    ? Object.freeze({
        id: safeId(rawLastSentBy.id),
        name: safeStr(rawLastSentBy.name, 128),
        adminId: safeId(rawLastSentBy.admin_id),
        adminName: safeStr(rawLastSentBy.admin_name, 128),
      })
    : null;

  const rawMsgCount = c.message_count ?? r.message_count;
  const messageCount = typeof rawMsgCount === 'number' && Number.isSafeInteger(rawMsgCount) && rawMsgCount >= 0 ? rawMsgCount : null;
  const fromPsid = safeId(c.from_psid ?? convFrom?.id ?? pageCustomer?.psid ?? firstCustomer?.fb_id ?? firstCustomer?.psid);
  const pageCustomerId = safeId(pageCustomer?.id ?? c.page_customer_id ?? firstCustomer?.id);
  const globalCustomerId = safeId(pageCustomer?.customer_id ?? c.customer_id ?? firstCustomer?.customer_id);

  const profileSource = pageCustomer ?? firstCustomer ?? convFrom;
  const profileSummary: Record<string, unknown> = {};
  const gender = safeStr(r.gender ?? profileSource?.gender, 32);
  const birthday = safeStr(r.birthday ?? profileSource?.birthday, 64);
  const livesIn = safeStr(r.lives_in ?? profileSource?.lives_in, 160);
  const canInbox = typeof r.can_inbox === 'boolean' ? r.can_inbox : typeof c.can_inbox === 'boolean' ? c.can_inbox : null;
  const isBanned = typeof r.is_banned === 'boolean' ? r.is_banned : typeof profileSource?.is_banned === 'boolean' ? profileSource.is_banned : null;
  const orderCount = typeof profileSource?.order_count === 'number' ? profileSource.order_count : (Array.isArray(r.recent_orders) ? r.recent_orders.length : null);
  const purchasedAmount = typeof profileSource?.purchased_amount === 'number' ? profileSource.purchased_amount : null;
  const levelName = safeStr(profileSource?.level_name, 64);
  const avatarUrl = sanitizeExternalAssetUrl(profileSource?.avatar ?? profileSource?.avatar_url);
  if (gender) profileSummary.gender = gender;
  if (birthday) profileSummary.birthday = birthday;
  if (livesIn) profileSummary.livesIn = livesIn;
  if (canInbox !== null) profileSummary.canInbox = canInbox;
  if (isBanned !== null) profileSummary.isBanned = isBanned;
  if (orderCount !== null) profileSummary.orderCount = orderCount;
  if (purchasedAmount !== null) profileSummary.purchasedAmount = purchasedAmount;
  if (levelName) profileSummary.levelName = levelName;
  if (avatarUrl) profileSummary.avatarUrl = avatarUrl;
  if (fromPsid) profileSummary.psid = fromPsid;
  if (globalCustomerId) profileSummary.globalCustomerId = globalCustomerId;
  if (Array.isArray(r.notes) && r.notes.length > 0) {
    profileSummary.notesCount = r.notes.length;
    const notesList = r.notes
      .filter(isRec)
      .slice(0, 10)
      .map((n) => ({
        ...(safeId(n.id) ? { id: safeId(n.id) } : {}),
        message: safeStr(n.message ?? n.content, 400) ?? '',
        ...(safeStr(isRec(n.created_by) ? n.created_by.fb_name ?? n.created_by.name : n.created_by, 100)
          ? { createdBy: safeStr(isRec(n.created_by) ? n.created_by.fb_name ?? n.created_by.name : n.created_by, 100) }
          : {}),
        ...(normalizeTs(n.created_at ?? n.updated_at) ? { createdAt: normalizeTs(n.created_at ?? n.updated_at) } : {}),
      }))
      .filter((n) => n.message.length > 0);
    if (notesList.length > 0) profileSummary.notes = notesList;
  }
  if (Array.isArray(r.recent_orders) && r.recent_orders.length > 0) {
    profileSummary.recentOrdersCount = r.recent_orders.length;
    const ordersList = r.recent_orders
      .filter(isRec)
      .slice(0, 10)
      .map((o) => ({
        ...(safeId(o.id ?? o.order_id) ? { id: safeId(o.id ?? o.order_id) } : {}),
        ...(safeStr(o.status_name ?? o.status, 64) ? { status: safeStr(o.status_name ?? o.status, 64) } : {}),
        ...(typeof o.total_price === 'number' ? { total: o.total_price } : typeof o.cod === 'number' ? { total: o.cod } : {}),
      }));
    if (ordersList.length > 0) profileSummary.recentOrders = ordersList;
  }
  if (Array.isArray(r.ad_clicks) && r.ad_clicks.length > 0) {
    const clicksList = r.ad_clicks
      .filter(isRec)
      .slice(0, 10)
      .map((ac) => ({
        ...(safeId(ac.ad_id) ? { adId: safeId(ac.ad_id) } : {}),
        ...(safeId(ac.post_id) ? { postId: safeId(ac.post_id) } : {}),
        ...(normalizeTs(ac.inserted_at ?? ac.created_at) ? { insertedAt: normalizeTs(ac.inserted_at ?? ac.created_at) } : {}),
      }));
    if (clicksList.length > 0) profileSummary.adClicks = clicksList;
  }

  return {
    conversationInsertedAt: normalizeTs(c.inserted_at),
    conversationUpdatedAt: normalizeTs(c.updated_at),
    seen: typeof c.seen === 'boolean' ? c.seen : null,
    messageCount,
    hasPhone: typeof c.has_phone === 'boolean' ? c.has_phone : null,
    snippet: safeStr(c.snippet, 512),
    fromPsid,
    pageCustomerId,
    globalCustomerId,
    assigneeIds: Object.freeze(assigneeIds),
    currentAssignUsers: Object.freeze(currentAssignUsers),
    lastSentBy,
    customerProfileSummary: Object.keys(profileSummary).length > 0 ? Object.freeze(profileSummary) : null,
  };
}
