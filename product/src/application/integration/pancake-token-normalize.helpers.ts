import { createHash } from 'node:crypto';
import { sanitizeExternalAssetUrl } from './pancake-content-sanitizer';
import { redactPiiRecursive } from './pancake-native-customer-context';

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
  readonly unreadCount?: number | null;
  readonly readWatermarks?: Readonly<Record<string, unknown>> | null;
  readonly allowUseDataForTrainingAi?: boolean | null;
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
    const maskedPaths: string[] = [];
    const notesList = r.notes
      .filter(isRec)
      .slice(0, 10)
      .map((n) => {
        const safeNote = redactPiiRecursive(n, maskedPaths, 'summary.note');
        const createdByRaw = isRec(safeNote.created_by) ? safeNote.created_by.fb_name ?? safeNote.created_by.name : safeNote.created_by;
        const createdBy = safeStr(createdByRaw, 100);
        const createdAt = normalizeTs(safeNote.created_at ?? safeNote.updated_at);
        return {
          ...(safeId(safeNote.id) ? { id: safeId(safeNote.id) } : {}),
          message: safeStr(safeNote.message ?? safeNote.content, 400) ?? '',
          ...(createdBy ? { createdBy } : {}),
          ...(createdAt ? { createdAt } : {}),
        };
      })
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

  const allowUseDataForTrainingAi = typeof r.allow_use_data_for_training_ai === 'boolean'
    ? r.allow_use_data_for_training_ai
    : typeof pageCustomer?.allow_use_data_for_training_ai === 'boolean'
      ? pageCustomer.allow_use_data_for_training_ai
      : null;
  if (allowUseDataForTrainingAi !== null) profileSummary.allowUseDataForTrainingAi = allowUseDataForTrainingAi;
  const unreadCount = typeof c.unread_count === 'number' && Number.isSafeInteger(c.unread_count) && c.unread_count >= 0
    ? c.unread_count
    : null;
  const readWatermarks = isRec(r.read_watermarks) ? r.read_watermarks : isRec(c.read_watermarks) ? c.read_watermarks : null;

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
    ...(unreadCount !== null ? { unreadCount } : {}),
    ...(readWatermarks ? { readWatermarks: Object.freeze({ ...readWatermarks }) } : {}),
    ...(allowUseDataForTrainingAi !== null ? { allowUseDataForTrainingAi } : {}),
  };
}

/**
 * Checksum-preserving compaction when a Pancake SourceObservation approaches the 64 KB
 * intake validation ceiling. Never silently discards commercial evidence: computes
 * deterministic SHA-256 digests, preserves required identity/commercial fields, and
 * records explicit `protectedEvidenceRef` + `fieldLossAccounting` metadata.
 */
export function compactOversizedPancakeOriginal(
  original: Record<string, unknown>,
  measureBytes: () => number,
  ceilingBytes = 52_000,
): void {
  if (measureBytes() <= ceilingBytes) return;
  const compactedFields: string[] = [];
  const fullSerialized = JSON.stringify(original);
  const originalTotalBytes = Buffer.byteLength(fullSerialized, 'utf8');
  const fullEvidence = isRec(original.protectedEvidencePayload) ? original.protectedEvidencePayload : null;
  const evidenceJson = JSON.stringify(fullEvidence ?? original);
  const evidenceSha256 = createHash('sha256').update(evidenceJson).digest('hex');

  if (fullEvidence) {
    const fromObj = isRec(fullEvidence.from)
      ? {
          ...(safeId(fullEvidence.from.id) ? { id: safeId(fullEvidence.from.id) } : {}),
          ...(safeStr(fullEvidence.from.name, 128) ? { name: safeStr(fullEvidence.from.name, 128) } : {}),
          ...(safeId(fullEvidence.from.admin_id) ? { admin_id: safeId(fullEvidence.from.admin_id) } : {}),
        }
      : undefined;
    original.protectedEvidencePayload = {
      ...(safeId(fullEvidence.id) ? { id: safeId(fullEvidence.id) } : {}),
      ...(safeId(fullEvidence.conversation_id) ? { conversation_id: safeId(fullEvidence.conversation_id) } : {}),
      ...(safeStr(fullEvidence.inserted_at, 64) ? { inserted_at: safeStr(fullEvidence.inserted_at, 64) } : {}),
      ...(safeStr(fullEvidence.updated_at, 64) ? { updated_at: safeStr(fullEvidence.updated_at, 64) } : {}),
      ...(fromObj && Object.keys(fromObj).length > 0 ? { from: fromObj } : {}),
      ...(typeof fullEvidence.is_removed === 'boolean' ? { is_removed: fullEvidence.is_removed } : {}),
    };
    compactedFields.push('protectedEvidencePayload');
  }

  if (measureBytes() > ceilingBytes && isRec(original.customerProfileSummary)) {
    const prof = original.customerProfileSummary;
    const profSha = createHash('sha256').update(JSON.stringify(prof)).digest('hex');
    original.customerProfileSummary = {
      ...(prof.psid ? { psid: prof.psid } : {}),
      ...(prof.globalCustomerId ? { globalCustomerId: prof.globalCustomerId } : {}),
      ...(prof.orderCount !== undefined ? { orderCount: prof.orderCount } : {}),
      ...(prof.purchasedAmount !== undefined ? { purchasedAmount: prof.purchasedAmount } : {}),
      ...(prof.levelName ? { levelName: prof.levelName } : {}),
      ...(prof.avatarUrl ? { avatarUrl: prof.avatarUrl } : {}),
      ...(prof.notesCount !== undefined ? { notesCount: prof.notesCount } : {}),
      ...(prof.recentOrdersCount !== undefined ? { recentOrdersCount: prof.recentOrdersCount } : {}),
      ...(prof.allowUseDataForTrainingAi !== undefined ? { allowUseDataForTrainingAi: prof.allowUseDataForTrainingAi } : {}),
      compactedSha256: profSha,
    };
    compactedFields.push('customerProfileSummary');
  }

  let attachmentsTotalCount: number | undefined;
  let attachmentsOmittedCount = 0;
  let attachmentsManifestSha256: string | undefined;
  if (measureBytes() > ceilingBytes && Array.isArray(original.attachments)) {
    const allAtts = original.attachments as readonly unknown[];
    attachmentsTotalCount = allAtts.length;
    attachmentsManifestSha256 = createHash('sha256').update(JSON.stringify(allAtts)).digest('hex');
    const minimal = allAtts.map((a) => (isRec(a)
      ? {
          ...(a.id ? { id: a.id } : {}),
          ...(a.kind ? { kind: a.kind } : {}),
          ...(a.type ? { type: a.type } : {}),
          ...(a.url ? { url: a.url } : {}),
          ...(a.mimeType ? { mimeType: a.mimeType } : {}),
          ...(a.assetState ? { assetState: a.assetState } : {}),
        }
      : a));
    original.attachments = minimal;
    compactedFields.push('attachments.metadata');
    if (measureBytes() > ceilingBytes && minimal.length > 20) {
      original.attachments = minimal.slice(0, 20);
      attachmentsOmittedCount = minimal.length - 20;
      compactedFields.push('attachments.overflow');
    }
  }

  original.protectedEvidenceRef = Object.freeze({
    storageMode: 'checksummed_summary_reference',
    originalSha256: evidenceSha256,
    originalByteLength: originalTotalBytes,
    retainedByteLength: measureBytes(),
    retentionPolicy: 'workspace_authorized_retention',
    privacyClass: 'pii_redacted_evidence',
    compactedFields: Object.freeze([...compactedFields]),
    ...(attachmentsTotalCount !== undefined ? { attachmentsTotalCount, attachmentsOmittedCount, attachmentsManifestSha256 } : {}),
  });
  const priorAccounting = isRec(original.fieldLossAccounting) ? original.fieldLossAccounting : null;
  const priorTrunc = Array.isArray(priorAccounting?.truncatedFields) ? (priorAccounting.truncatedFields as string[]) : [];
  original.fieldLossAccounting = Object.freeze({
    droppedFields: Array.isArray(priorAccounting?.droppedFields) ? priorAccounting.droppedFields : [],
    truncatedFields: [...new Set([...priorTrunc, ...compactedFields])],
    originalByteSize: Math.max(Number(priorAccounting?.originalByteSize ?? 0), originalTotalBytes),
    retainedByteSize: measureBytes(),
    evidenceOriginalSha256: evidenceSha256,
  });
}
