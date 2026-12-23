/**
 * §4 Pancake Native Customer Directory, Full MessagesResponse Context & 7-State Field Coverage.
 * Pinned against `docs/research/p02-pancake-official-specs-2026-12-18/openapi.yaml`
 * (normalized SHA-256 eff5e519c278aafcfb86776cf2c570128fd3ed847dafdd1e86744e1de84e5d96).
 *
 * Rules:
 * - Customer directory uses `GET /api/public_api/v1/pages/{page_id}/page_customers` with required `since`, `until`,
 *   `page_number` (1-based), `page_size <= 100`, and `total` denominator. NEVER invents `GET /page_customers/{id}` (PUT-only).
 * - Preserves distinct `pageCustomerId`, page-scoped `psid`, global `customerId` (explicitly marked unverified),
 *   `threadId`, `pageId`, `accountId`, `workspaceId`, and `matchedWaFbCustomers` as relationship evidence (I-01/I-06).
 * - `allow_use_data_for_training_ai` is captured strictly as a privacy signal; read authorization NEVER authorizes AI training.
 */

import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';
import { normalizeTimestamp } from './pancake-token-normalize';

export const PANCAKE_PAGE_CUSTOMERS_MAX_PAGE_SIZE = 100;

export type PancakeFieldMatrixState = 'present' | 'null' | 'absent' | 'unauthorized' | 'unmapped' | 'unsupported' | 'truncated';

export interface PancakeProviderIdentityEvidence {
  readonly workspaceId: string; readonly accountId: string; readonly pageId: string;
  readonly pageCustomerId: string | null; readonly psid: string | null; readonly globalCustomerId: string | null;
  readonly globalCustomerScopeVerification: 'UNVERIFIED_DOCUMENTED_GLOBAL_ID' | 'NOT_PRESENT';
  readonly threadId: string | null; readonly matchedWaFbCustomers: readonly Readonly<Record<string, unknown>>[];
  readonly mergeAuthority: 'EVIDENCE_ONLY_NO_AUTO_MERGE';
}

export interface PancakeCustomerDirectoryRecord {
  readonly identity: PancakeProviderIdentityEvidence;
  readonly name: string | null; readonly gender: string | null; readonly birthday?: string | null;
  readonly livesIn?: string | null; readonly isBanned?: boolean | null;
  readonly phoneNumbers: readonly string[]; readonly emails: readonly string[];
  readonly notes: readonly Readonly<Record<string, unknown>>[]; readonly tags: readonly string[];
  readonly updatedAt: string | null; readonly insertedAt: string | null; readonly avatarUrl: string | null;
  readonly allowUseDataForTrainingAi: boolean | null; readonly aiTrainingAuthorized: false;
}

export interface PancakeCustomerDirectoryPageResult {
  readonly records: readonly PancakeCustomerDirectoryRecord[];
  readonly pagesFetched: number;
  readonly reportedTotal: number | null;
  readonly exhausted: boolean;
  readonly nextPageNumber: number | null;
  readonly invalidRecordsQuarantined: number;
  readonly providerDriftDetected: boolean;
  readonly driftReason: string | null;
}

export interface PancakeMessagesResponseContext {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly conversationId: string;
  readonly convFrom: Readonly<Record<string, unknown>> | null;
  readonly customers: readonly PancakeProviderIdentityEvidence[];
  readonly convCustomers: readonly Readonly<Record<string, unknown>>[];
  readonly profileUpdatedAt: string | null;
  readonly canInbox: boolean | null;
  readonly gender?: string | null;
  readonly birthday?: string | null;
  readonly livesIn?: string | null;
  readonly isBanned?: boolean | null;
  readonly readWatermarks: readonly Readonly<Record<string, unknown>>[];
  readonly notes: readonly Readonly<Record<string, unknown>>[];
  readonly recentOrders: readonly Readonly<Record<string, unknown>>[];
  readonly adClicks: readonly Readonly<Record<string, unknown>>[];
  readonly post: Readonly<Record<string, unknown>> | null;
  readonly activities: readonly Readonly<Record<string, unknown>>[];
  readonly recentEmails: readonly string[];
  readonly recentPhoneNumbers: readonly string[];
  readonly convPhoneNumbers: readonly string[];
  readonly convRecentPhoneNumbers: readonly string[];
  readonly matchedWaFbCustomers: readonly Readonly<Record<string, unknown>>[];
  readonly allowUseDataForTrainingAi: boolean | null;
  readonly aiTrainingAuthorized: false;
  readonly conversationContext: {
    readonly pageCustomer: Readonly<Record<string, unknown>> | null;
    readonly tagHistories: readonly Readonly<Record<string, unknown>>[];
    readonly assigneeHistories: readonly Readonly<Record<string, unknown>>[];
    readonly currentAssignUsers: readonly Readonly<Record<string, unknown>>[];
    readonly messageCount: number | null;
    readonly referral: Readonly<Record<string, unknown>> | null;
  };
  readonly fieldMatrix: Readonly<Record<string, PancakeFieldMatrixState>>;
  readonly maskedPiiFields: readonly string[];
}

const isRec = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const safeStr = (v: unknown, max = 256): string | null =>
  typeof v === 'string' && v.trim()
    ? (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v) ? null : v.trim().slice(0, max))
    : typeof v === 'number' && Number.isSafeInteger(v)
      ? String(v)
      : null;

function recArray(v: unknown, max = 50): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(v)) return Object.freeze([]);
  return Object.freeze(v.filter(isRec).slice(0, max).map((r) => Object.freeze({ ...r })));
}

/** Flattens both array and `{ [customerId]: Record[] | Record }` object-map shapes (openapi.yaml:4107). */
function flattenRecordMapOrArray(v: unknown, max = 50, keyField = 'customerId'): readonly Readonly<Record<string, unknown>>[] {
  if (Array.isArray(v)) return recArray(v, max);
  if (!isRec(v)) return Object.freeze([]);
  const out: Readonly<Record<string, unknown>>[] = [];
  const values = Object.entries(v);
  // Single flat object (not a map of arrays/objects) -> wrap directly
  if (values.length > 0 && values.every(([, val]) => !Array.isArray(val) && !isRec(val))) {
    return Object.freeze([Object.freeze({ ...v })]);
  }
  for (const [k, entry] of values) {
    if (Array.isArray(entry)) {
      for (const item of entry) {
        if (out.length >= max) break;
        if (isRec(item)) out.push(Object.freeze({ [keyField]: k, ...item }));
      }
    } else if (isRec(entry)) {
      out.push(Object.freeze({ [keyField]: k, ...entry }));
    }
    if (out.length >= max) break;
  }
  return Object.freeze(out);
}

function strArray(v: unknown, max = 30): readonly string[] {
  if (!Array.isArray(v)) return Object.freeze([]);
  const out: string[] = [];
  for (const item of v) {
    const s = safeStr(isRec(item) ? (item.phone_number ?? item.email ?? item.text ?? item.name ?? item.id) : item, 128);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return Object.freeze(out);
}

function classifyField(
  obj: Record<string, unknown> | null,
  key: string,
  opts: { readonly authorized?: boolean; readonly unsupported?: boolean; readonly maxArray?: number } = {},
): PancakeFieldMatrixState {
  if (opts.unsupported) return 'unsupported';
  if (opts.authorized === false) return 'unauthorized';
  if (!obj || !(key in obj)) return 'absent';
  const val = obj[key];
  if (val === null || val === undefined) return 'null';
  if (Array.isArray(val) && opts.maxArray !== undefined && val.length > opts.maxArray) return 'truncated';
  return 'present';
}

export function buildPancakeIdentityEvidence(
  scope: { readonly workspaceId: string; readonly accountId: string; readonly pageId: string },
  raw: Record<string, unknown>,
  matchedSource?: unknown,
): PancakeProviderIdentityEvidence {
  const globalCustomerId = safeStr(raw.customer_id);
  const pageCustomerId = safeStr(raw.page_customer_id ?? raw.id);
  const psid = safeStr(raw.fb_id ?? raw.psid ?? raw.global_id);
  const threadId = safeStr(raw.thread_id);
  const matchedWaFbCustomers = flattenRecordMapOrArray(matchedSource ?? raw.matched_wa_fb_customers, 20, 'matchedKey');
  return Object.freeze({
    workspaceId: scope.workspaceId,
    accountId: scope.accountId,
    pageId: scope.pageId,
    pageCustomerId,
    psid,
    globalCustomerId,
    globalCustomerScopeVerification: globalCustomerId ? 'UNVERIFIED_DOCUMENTED_GLOBAL_ID' : 'NOT_PRESENT',
    threadId,
    matchedWaFbCustomers,
    mergeAuthority: 'EVIDENCE_ONLY_NO_AUTO_MERGE' as const,
  });
}

const PII_KEY_RE = /^(?:phone|phones|phone_number|phone_numbers|phoneNumber|phoneNumbers|recent_phone_numbers|conv_phone_numbers|conv_recent_phone_numbers|bill_phone_number|customer_phone|shipping_phone|sdt|so_dien_thoai|mobile|mobile_phone|mobilePhone|tel|telephone|hotline|caller|callee|caller_number|callee_number|email|emails|recent_emails|fb_email|customer_email|mail|address|full_address|fullAddress|shipping_address|shippingAddress|billing_address|billingAddress|street_address|streetAddress|diachi|dia_chi|cccd|cmnd|id_card|idCard|citizen_id|citizenId|bank_account|bankAccount|so_tai_khoan|tax_code|taxCode|mst)$/i;
const AUTHORIZED_NATIVE_ID_KEYS = new Set([
  'id', 'page_id', 'pageid', 'conversation_id', 'conversationid', 'message_id', 'messageid', 'fb_id', 'fbid', 'psid', 'global_id', 'globalid', 'customer_id', 'customerid', 'page_customer_id', 'pagecustomerid', 'thread_id', 'threadid',
  'ad_id', 'adid', 'post_id', 'postid', 'fb_post_id', 'fbpostid', 'campaign_id', 'campaignid', 'adset_id', 'adsetid', 'adgroup_id', 'adgroupid', 'order_id', 'orderid', 'call_id', 'callid', 'user_id', 'userid', 'tag_id', 'tagid',
  'form_id', 'formid', 'leadgen_id', 'leadgenid', 'account_id', 'accountid', 'advertiser_id', 'advertiserid', 'admin_id', 'adminid', 'sip_id', 'sipid', 'crm_customer_id', 'crmcustomerid', 'receipt_id', 'receiptid',
  'canonical_customer_id', 'canonicalcustomerid', 'workspace_id', 'workspaceid', 'connection_id', 'connectionid', 'matchedkey', 'shop_id', 'shopid', 'product_id', 'productid', 'creative_id', 'creativeid',
  'sender_id', 'senderid', 'assignee_id', 'assigneeid', 'display_id', 'displayid', 'system_id', 'systemid', 'tracking_number', 'trackingnumber',
  'inserted_at', 'insertedat', 'updated_at', 'updatedat', 'created_at', 'createdat', 'clicked_at', 'clickedat', 'order_date', 'orderdate', 'assigned_at', 'assignedat', 'read_at', 'readat', 'start_time', 'starttime', 'birthday', 'date',
]);
const INLINE_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const INLINE_PHONE_RE = /(?<!\d)(?:\+?\d[\d\s().-]{7,14}\d)(?!\d)/g;
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}$/;
const VN_FORMATTED_AMOUNT_RE = /^\d{1,3}(?:\.\d{3}){2,}$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const SIGNED_URL_RE = /(https?:\/\/[^\s"'<>?]+)\?([^\s"'<>]+)/gi;

export function scrubUrlQueryStrings(text: string): { readonly value: string; readonly scrubbed: boolean } {
  let scrubbed = false;
  const value = text.replace(SIGNED_URL_RE, (_full, base: string) => {
    scrubbed = true;
    return `${base}?[REDACTED_QUERY]`;
  });
  return { value, scrubbed };
}

/**
 * W01-06 Recursive fail-closed field-level PII & signed-URL masker for nested `MessagesResponse`
 * objects, notes, customer profiles, call logs, and recent orders when `allowContactPii === false`.
 * - Fails closed (`'[REDACTED_DEPTH_EXCEEDED]'`) when `depth > 8`.
 * - Preserves authorized native ID keys from inline phone regex corruption.
 * - Redacts Vietnamese/English PII aliases, numeric PII on PII keys, and signed URL query strings.
 */
export function redactPiiRecursive<T>(value: T, maskedPaths: string[], path = '', depth = 0, parentKey?: string): T {
  if (value === null || value === undefined) return value;
  if (depth > 8) {
    const markerPath = path || 'depth_exceeded';
    if (!maskedPaths.includes(markerPath)) maskedPaths.push(markerPath);
    return '[REDACTED_DEPTH_EXCEEDED]' as unknown as T;
  }
  if (typeof value === 'string') {
    const keyLower = parentKey?.toLowerCase();
    if (keyLower && AUTHORIZED_NATIVE_ID_KEYS.has(keyLower)) {
      const urlChecked = scrubUrlQueryStrings(value);
      if (urlChecked.scrubbed && path && !maskedPaths.includes(path)) maskedPaths.push(path);
      return urlChecked.value as unknown as T;
    }
    let next: string = value;
    const urlChecked = scrubUrlQueryStrings(next);
    if (urlChecked.scrubbed) {
      next = urlChecked.value;
      if (path && !maskedPaths.includes(path)) maskedPaths.push(path);
    }
    if (INLINE_EMAIL_RE.test(next)) {
      INLINE_EMAIL_RE.lastIndex = 0;
      next = next.replace(INLINE_EMAIL_RE, '[REDACTED_PII]');
      if (path && !maskedPaths.includes(path)) maskedPaths.push(path);
    }
    INLINE_EMAIL_RE.lastIndex = 0;
    let phoneRedacted = false;
    next = next.replace(INLINE_PHONE_RE, (match) => {
      const trimmed = match.trim();
      if (ISO_DATE_PREFIX_RE.test(trimmed) || VN_FORMATTED_AMOUNT_RE.test(trimmed) || IPV4_RE.test(trimmed)) {
        return match;
      }
      phoneRedacted = true;
      return '[REDACTED_PII]';
    });
    if (phoneRedacted && path && !maskedPaths.includes(path)) maskedPaths.push(path);
    return next as unknown as T;
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item, idx) => redactPiiRecursive(item, maskedPaths, `${path}[${idx}]`, depth + 1, parentKey))) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const childPath = path ? `${path}.${k}` : k;
      if (PII_KEY_RE.test(k)) {
        const hasSensitiveValue = v !== null && v !== undefined && (!Array.isArray(v) || v.length > 0) && v !== '';
        if (hasSensitiveValue && !maskedPaths.includes(childPath)) maskedPaths.push(childPath);
        out[k] = Array.isArray(v) ? Object.freeze([]) : (hasSensitiveValue ? '[REDACTED_PII]' : v);
      } else {
        out[k] = redactPiiRecursive(v, maskedPaths, childPath, depth + 1, k);
      }
    }
    return Object.freeze(out) as unknown as T;
  }
  return value;
}

export async function fetchPancakeCustomerDirectory(input: {
  readonly workspaceId: string;
  readonly accountId: string;
  readonly pageId: string;
  readonly sinceSec: number;
  readonly untilSec: number;
  readonly pageSize?: number;
  readonly startPage?: number;
  readonly maxPages?: number;
  readonly priorAcquiredCount?: number;
  readonly allowContactPii?: boolean;
  readonly fetchPage: (params: {
    readonly pageId: string;
    readonly sinceSec: number;
    readonly untilSec: number;
    readonly pageNumber: number;
    readonly pageSize: number;
  }) => Promise<{ readonly customers?: readonly Record<string, unknown>[]; readonly total?: number | null }>;
}): Promise<PancakeCustomerDirectoryPageResult> {
  if (!Number.isSafeInteger(input.sinceSec) || !Number.isSafeInteger(input.untilSec) || input.sinceSec <= 0 || input.untilSec < input.sinceSec) {
    throw new DurableAdaptiveError('PANCAKE_CUSTOMER_WINDOW_INVALID', 400, 'page_customers requires valid integer since <= until Unix seconds');
  }
  const pageSize = Math.max(1, Math.min(PANCAKE_PAGE_CUSTOMERS_MAX_PAGE_SIZE, Math.trunc(input.pageSize ?? 100)));
  const maxPages = Math.max(1, Math.trunc(input.maxPages ?? 20));
  let pageNumber = Math.max(1, Math.trunc(input.startPage ?? 1));
  const seenIds = new Set<string>();
  const records: PancakeCustomerDirectoryRecord[] = [];
  let pagesFetched = 0;
  let reportedTotal: number | null = null;
  let exhausted = false;
  let invalidRecordsQuarantined = 0;
  let providerDriftDetected = false;
  let driftReason: string | null = null;
  const priorAcquired = input.priorAcquiredCount !== undefined
    ? Math.max(0, Math.trunc(input.priorAcquiredCount))
    : Math.max(0, (pageNumber - 1) * pageSize);

  while (pagesFetched < maxPages) {
    const res = await input.fetchPage({
      pageId: input.pageId,
      sinceSec: input.sinceSec,
      untilSec: input.untilSec,
      pageNumber,
      pageSize,
    });
    pagesFetched += 1;
    if (typeof res.total === 'number' && Number.isSafeInteger(res.total) && res.total >= 0) {
      if (reportedTotal !== null && reportedTotal !== res.total) {
        providerDriftDetected = true;
        driftReason = `REPORTED_TOTAL_CHANGED_${reportedTotal}_TO_${res.total}`;
      }
      reportedTotal = res.total;
    }
    const items = Array.isArray(res.customers) ? res.customers : [];
    if (items.length === 0) {
      if (reportedTotal !== null && (priorAcquired + records.length) < reportedTotal) {
        providerDriftDetected = true;
        driftReason = driftReason ?? `EMPTY_PAGE_BEFORE_REPORTED_TOTAL_${priorAcquired + records.length}_OF_${reportedTotal}`;
        exhausted = false;
      } else {
        exhausted = true;
      }
      break;
    }
    let newlyAdded = 0;
    for (const raw of items) {
      if (!isRec(raw)) {
        invalidRecordsQuarantined += 1;
        continue;
      }
      const identity = buildPancakeIdentityEvidence(input, raw);
      const dedupKey = identity.pageCustomerId ?? identity.psid ?? identity.globalCustomerId;
      if (!dedupKey) {
        invalidRecordsQuarantined += 1;
        continue;
      }
      if (seenIds.has(dedupKey)) continue;
      seenIds.add(dedupKey);
      newlyAdded += 1;
      const allowPii = input.allowContactPii === true;
      const rawNotes = recArray(raw.notes, 30);
      const safeNotes = allowPii ? rawNotes : redactPiiRecursive(rawNotes, [], 'notes');
      const rawAvatar = safeStr(raw.avatar ?? raw.avatar_url, 1024);
      const safeAvatar = rawAvatar && !allowPii ? scrubUrlQueryStrings(rawAvatar).value : rawAvatar;
      records.push(Object.freeze({
        identity,
        name: safeStr(raw.name, 160),
        gender: safeStr(raw.gender, 32),
        birthday: safeStr(raw.birthday, 64),
        livesIn: allowPii ? safeStr(raw.lives_in, 160) : null,
        isBanned: typeof raw.is_banned === 'boolean' ? raw.is_banned : null,
        phoneNumbers: allowPii ? strArray(raw.phone_numbers ?? raw.recent_phone_numbers) : Object.freeze([]),
        emails: allowPii ? strArray(raw.emails ?? raw.recent_emails) : Object.freeze([]),
        notes: safeNotes,
        tags: strArray(raw.tags, 30),
        updatedAt: normalizeTimestamp(raw.updated_at),
        insertedAt: normalizeTimestamp(raw.inserted_at),
        avatarUrl: safeAvatar,
        allowUseDataForTrainingAi: typeof raw.allow_use_data_for_training_ai === 'boolean' ? raw.allow_use_data_for_training_ai : null,
        aiTrainingAuthorized: false as const,
      }));
    }
    if (newlyAdded === 0) {
      providerDriftDetected = true;
      driftReason = driftReason ?? 'DUPLICATE_ONLY_PAGE_WITHOUT_EXHAUSTION';
      exhausted = false;
      break;
    }
    if (items.length < pageSize || (reportedTotal !== null && (priorAcquired + records.length) >= reportedTotal)) {
      if (reportedTotal !== null && (priorAcquired + records.length) < reportedTotal && items.length < pageSize) {
        providerDriftDetected = true;
        driftReason = driftReason ?? `SHORT_PAGE_BEFORE_REPORTED_TOTAL_${priorAcquired + records.length}_OF_${reportedTotal}`;
        exhausted = false;
      } else {
        exhausted = !providerDriftDetected;
      }
      break;
    }
    pageNumber += 1;
  }

  records.sort((a, b) => (a.identity.pageCustomerId ?? '').localeCompare(b.identity.pageCustomerId ?? ''));
  return Object.freeze({
    records: Object.freeze(records),
    pagesFetched,
    reportedTotal,
    exhausted,
    nextPageNumber: exhausted ? null : pageNumber,
    invalidRecordsQuarantined,
    providerDriftDetected,
    driftReason,
  });
}

export function mapPancakeMessagesResponseContext(input: {
  readonly workspaceId: string;
  readonly accountId: string;
  readonly pageId: string;
  readonly conversationId: string;
  readonly messagesResponse: Record<string, unknown>;
  readonly conversation?: Record<string, unknown> | null;
  readonly allowContactPii?: boolean;
}): PancakeMessagesResponseContext {
  const resp = input.messagesResponse;
  const conv = input.conversation ?? null;
  const allowPii = input.allowContactPii === true;
  const maskedPiiFields: string[] = [];

  const maybePiiStrings = (key: string): readonly string[] => {
    if (!allowPii) {
      if (key in resp && resp[key] !== null && resp[key] !== undefined) maskedPiiFields.push(key);
      return Object.freeze([]);
    }
    return strArray(resp[key]);
  };

  const scrub = <T>(val: T, rootPath: string): T => (allowPii ? val : redactPiiRecursive(val, maskedPiiFields, rootPath));
  const customersRaw = Array.isArray(resp.customers) ? resp.customers.filter(isRec) : [];
  const safeMatchedWaFb = scrub(flattenRecordMapOrArray(resp.matched_wa_fb_customers, 20, 'matchedKey'), 'matched_wa_fb_customers');
  const customers = Object.freeze(
    customersRaw.slice(0, 20).map((c) => buildPancakeIdentityEvidence(input, scrub(c, 'customers'), safeMatchedWaFb)),
  );
  const firstCustomer = customersRaw[0] ?? null;
  const pageCustomer = isRec(conv?.page_customer) ? scrub(Object.freeze({ ...conv.page_customer }), 'conversation.page_customer') : null;
  const rawMessageCount = conv?.message_count ?? resp.message_count;
  const messageCount = typeof rawMessageCount === 'number' && Number.isSafeInteger(rawMessageCount) && rawMessageCount >= 0
    ? rawMessageCount
    : null;

  const fieldMatrix: Record<string, PancakeFieldMatrixState> = {
    conv_from: classifyField(resp, 'conv_from'),
    customers: classifyField(resp, 'customers', { maxArray: 20 }),
    conv_customers: classifyField(resp, 'conv_customers', { maxArray: 50 }),
    profile_updated_at: classifyField(resp, 'profile_updated_at'),
    can_inbox: classifyField(resp, 'can_inbox'),
    read_watermarks: classifyField(resp, 'read_watermarks', { maxArray: 50 }),
    notes: classifyField(resp, 'notes', { maxArray: 50 }),
    recent_orders: classifyField(resp, 'recent_orders', { maxArray: 50 }),
    ad_clicks: classifyField(resp, 'ad_clicks', { maxArray: 50 }),
    post: classifyField(resp, 'post'),
    activities: classifyField(resp, 'activities', { maxArray: 50 }),
    recent_emails: classifyField(resp, 'recent_emails', { authorized: allowPii, maxArray: 30 }),
    recent_phone_numbers: classifyField(resp, 'recent_phone_numbers', { authorized: allowPii, maxArray: 30 }),
    conv_phone_numbers: classifyField(resp, 'conv_phone_numbers', { authorized: allowPii, maxArray: 30 }),
    conv_recent_phone_numbers: classifyField(resp, 'conv_recent_phone_numbers', { authorized: allowPii, maxArray: 30 }),
    matched_wa_fb_customers: classifyField(resp, 'matched_wa_fb_customers', { maxArray: 20 }),
    allow_use_data_for_training_ai: classifyField(resp, 'allow_use_data_for_training_ai'),
    'conversation.page_customer': classifyField(conv, 'page_customer'),
    'conversation.tag_histories': classifyField(conv, 'tag_histories', { maxArray: 50 }),
    'conversation.assignee_histories': classifyField(conv, 'assignee_histories', { maxArray: 50 }),
    'conversation.current_assign_users': classifyField(conv, 'current_assign_users', { maxArray: 50 }),
    'conversation.message_count': classifyField(conv, 'message_count'),
    'conversation.referral': classifyField(conv, 'referral'),
    'page_customers.get_by_id': 'unsupported',
  };

  return Object.freeze({
    workspaceId: input.workspaceId,
    pageId: input.pageId,
    conversationId: input.conversationId,
    convFrom: isRec(resp.conv_from) ? scrub(Object.freeze({ ...resp.conv_from }), 'conv_from') : null,
    customers,
    convCustomers: scrub(recArray(resp.conv_customers, 50), 'conv_customers'),
    profileUpdatedAt: normalizeTimestamp(resp.profile_updated_at),
    canInbox: typeof resp.can_inbox === 'boolean' ? resp.can_inbox : null,
    gender: safeStr(resp.gender ?? firstCustomer?.gender ?? pageCustomer?.gender, 32),
    birthday: safeStr(resp.birthday ?? firstCustomer?.birthday ?? pageCustomer?.birthday, 64),
    livesIn: allowPii ? safeStr(resp.lives_in ?? firstCustomer?.lives_in ?? pageCustomer?.lives_in, 160) : null,
    isBanned: typeof resp.is_banned === 'boolean' ? resp.is_banned : typeof firstCustomer?.is_banned === 'boolean' ? firstCustomer.is_banned : null,
    readWatermarks: scrub(recArray(resp.read_watermarks, 50), 'read_watermarks'),
    notes: scrub(recArray(resp.notes, 50), 'notes'),
    recentOrders: scrub(recArray(resp.recent_orders, 50), 'recent_orders'),
    adClicks: scrub(flattenRecordMapOrArray(resp.ad_clicks, 50, 'customerId'), 'ad_clicks'),
    post: isRec(resp.post) ? scrub(Object.freeze({ ...resp.post }), 'post') : null,
    activities: scrub(recArray(resp.activities, 50), 'activities'),
    recentEmails: maybePiiStrings('recent_emails'),
    recentPhoneNumbers: maybePiiStrings('recent_phone_numbers'),
    convPhoneNumbers: maybePiiStrings('conv_phone_numbers'),
    convRecentPhoneNumbers: maybePiiStrings('conv_recent_phone_numbers'),
    matchedWaFbCustomers: safeMatchedWaFb,
    allowUseDataForTrainingAi: typeof resp.allow_use_data_for_training_ai === 'boolean' ? resp.allow_use_data_for_training_ai : null,
    aiTrainingAuthorized: false as const,
    conversationContext: Object.freeze({
      pageCustomer,
      tagHistories: scrub(recArray(conv?.tag_histories, 50), 'conversation.tag_histories'),
      assigneeHistories: scrub(recArray(conv?.assignee_histories, 50), 'conversation.assignee_histories'),
      currentAssignUsers: scrub(recArray(conv?.current_assign_users, 50), 'conversation.current_assign_users'),
      messageCount,
      referral: isRec(conv?.referral) ? scrub(Object.freeze({ ...conv.referral }), 'conversation.referral') : null,
    }),
    fieldMatrix: Object.freeze(fieldMatrix),
    maskedPiiFields: Object.freeze(maskedPiiFields),
  });
}
