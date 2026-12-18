export const EXACT_ATTRIBUTION_EVENT_TYPES = new Set(['lead', 'conversation', 'touchpoint', 'order', 'payment'] as const);
export type ExactAttributionEventType = 'lead' | 'conversation' | 'touchpoint' | 'order' | 'payment';
export type ExactAttributionErrorCode =
  | 'INPUT_INVALID' | 'SCOPE_MISMATCH' | 'CONFLICTING_DUPLICATE_EVENT' | 'CURRENCY_MISMATCH' | 'OPEN_DECISION_MM1_DEFERRED';

export class ExactAttributionError extends Error {
  constructor(readonly code: ExactAttributionErrorCode, readonly status: number, message: string) {
    super(message); this.name = 'ExactAttributionError';
  }
}

const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const ISO_TZ_RE = /(?:Z|[+-]\d{2}:\d{2})$/i;
const EXACT_DECIMAL_RE = /^(\d{1,18})(?:\.(\d{1,6}))?$/;
const MICRO_SCALE = 1_000_000n;
const SUPPORTED_MODEL_VERSION = 'exact-namespace-order-ref-v1';

export interface AttributionScopeContext { readonly workspaceId: string; readonly accountNamespace: string; readonly connectionId: string; }
export interface RawAttributionEvent {
  readonly schemaVersion: '1.0.0'; readonly workspaceId: string; readonly accountNamespace: string; readonly connectionId: string;
  readonly eventId: string; readonly eventType: ExactAttributionEventType; readonly occurredAt: string; readonly referenceId: string;
  readonly source?: string; readonly orderReference?: string; readonly paymentStatus?: string; readonly currency?: string; readonly amount?: string | bigint;
}
export interface NormalizedAttributionEvent {
  readonly schemaVersion: '1.0.0'; readonly workspaceId: string; readonly accountNamespace: string; readonly connectionId: string;
  readonly eventId: string; readonly eventType: ExactAttributionEventType; readonly occurredAt: string; readonly referenceId: string;
  readonly source?: string; readonly orderReference?: string; readonly paymentStatus?: string; readonly currency?: string;
  readonly amountMicros?: bigint; readonly amountDecimal?: string;
}
export interface ExactAttributionOrderInput {
  readonly workspaceId: string; readonly accountNamespace: string; readonly canonicalOrderId: string;
  readonly sourceOrderReference: string; readonly occurredAt: string; readonly currency: string; readonly eligibleNetRevenue: string | bigint;
}
export interface ExactAttributionTouchpointInput {
  readonly workspaceId: string; readonly accountNamespace: string; readonly eventId: string;
  readonly orderReference: string; readonly occurredAt: string; readonly currency?: string;
}
export interface ExactOrderAllocationRow {
  readonly workspaceId: string; readonly accountNamespace: string; readonly canonicalOrderId: string; readonly touchpointId: string | null;
  readonly allocatedRevenue: string; readonly unattributedRevenue: string; readonly allocatedMicros: bigint; readonly unattributedMicros: bigint;
  readonly currency: string; readonly modelVersion: string; readonly evidence: 'exact_scoped_order_reference' | 'unmatched' | 'chronologically_ineligible';
}
export interface CurrencyAttributionTotals {
  readonly currency: string; readonly eligibleRevenue: string; readonly allocatedRevenue: string; readonly unattributedRevenue: string;
  readonly eligibleMicros: bigint; readonly allocatedMicros: bigint; readonly unattributedMicros: bigint;
}
export interface ExactAttributionSummary {
  readonly modelVersion: string; readonly mm1MultiTouchStatus: 'DEFERRED_OPEN_MM_1';
  readonly results: readonly ExactOrderAllocationRow[]; readonly totalsByCurrency: Readonly<Record<string, CurrencyAttributionTotals>>;
}

function requireText(value: unknown, field: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ExactAttributionError('INPUT_INVALID', 400, `${field} must be a non-empty string`);
  return value.trim();
}
function requireIsoTimestamp(value: unknown, field = 'occurredAt'): string {
  if (typeof value !== 'string' || !ISO_TZ_RE.test(value)) throw new ExactAttributionError('INPUT_INVALID', 400, `${field} must be an ISO timestamp with explicit timezone`);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new ExactAttributionError('INPUT_INVALID', 400, `${field} is not a valid timestamp`);
  return new Date(parsed).toISOString();
}
function requireCurrency(value: unknown): string {
  if (typeof value !== 'string' || !ISO_CURRENCY_RE.test(value)) throw new ExactAttributionError('INPUT_INVALID', 400, 'currency must be a 3-letter uppercase ISO-4217 code');
  return value;
}

/** Parses exact non-negative decimal string or BigInt integer into BigInt micro-units (10^-6). ZERO JS float drift! */
export function parseExactDecimalToMicros(value: unknown, field = 'amount'): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new ExactAttributionError('INPUT_INVALID', 400, `${field} must be non-negative`);
    return value * MICRO_SCALE;
  }
  if (typeof value !== 'string') throw new ExactAttributionError('INPUT_INVALID', 400, `${field} must be an exact decimal string or BigInt (JS floats forbidden)`);
  const match = EXACT_DECIMAL_RE.exec(value.trim());
  if (!match) throw new ExactAttributionError('INPUT_INVALID', 400, `${field} must match non-negative exact decimal format`);
  return BigInt(match[1]) * MICRO_SCALE + BigInt((match[2] ?? '').padEnd(6, '0'));
}

/** Formats BigInt micro-units back into exact canonical decimal string without float conversion. */
export function formatMicrosToDecimal(micros: bigint): string {
  if (micros < 0n) throw new ExactAttributionError('INPUT_INVALID', 400, 'Negative micro-unit value is forbidden');
  const whole = micros / MICRO_SCALE;
  const frac = (micros % MICRO_SCALE).toString().padStart(6, '0').replace(/0+$/, '');
  return frac.length > 0 ? `${whole.toString()}.${frac}` : whole.toString();
}

/** Validates and normalizes an attribution event strictly within workspace + accountNamespace + connection scope. */
export function normalizeScopedAttributionEvent(event: RawAttributionEvent, context: AttributionScopeContext): NormalizedAttributionEvent {
  if (!event || event.schemaVersion !== '1.0.0') throw new ExactAttributionError('INPUT_INVALID', 400, 'Unsupported attribution event schemaVersion');
  if (!context || event.workspaceId !== context.workspaceId || event.accountNamespace !== context.accountNamespace || event.connectionId !== context.connectionId) {
    throw new ExactAttributionError('SCOPE_MISMATCH', 403, 'Event workspace/accountNamespace/connection scope mismatch');
  }
  const eventType = requireText(event.eventType, 'eventType', 32) as ExactAttributionEventType;
  if (!EXACT_ATTRIBUTION_EVENT_TYPES.has(eventType)) throw new ExactAttributionError('INPUT_INVALID', 400, `Unsupported eventType: ${eventType}`);
  const amountMicros = event.amount !== undefined ? parseExactDecimalToMicros(event.amount, 'amount') : undefined;
  return Object.freeze({
    schemaVersion: '1.0.0', workspaceId: requireText(event.workspaceId, 'workspaceId'),
    accountNamespace: requireText(event.accountNamespace, 'accountNamespace'), connectionId: requireText(event.connectionId, 'connectionId'),
    eventId: requireText(event.eventId, 'eventId'), eventType, occurredAt: requireIsoTimestamp(event.occurredAt),
    referenceId: requireText(event.referenceId, 'referenceId'),
    ...(event.source ? { source: requireText(event.source, 'source') } : {}),
    ...(event.orderReference ? { orderReference: requireText(event.orderReference, 'orderReference') } : {}),
    ...(event.paymentStatus ? { paymentStatus: requireText(event.paymentStatus, 'paymentStatus') } : {}),
    ...(event.currency ? { currency: requireCurrency(event.currency) } : {}),
    ...(amountMicros !== undefined ? { amountMicros, amountDecimal: formatMicrosToDecimal(amountMicros) } : {}),
  });
}

/** Deduplicates events by workspace+accountNamespace+connection+eventId and rejects conflicting duplicates fail-closed. */
export function dedupeScopedAttributionEvents(events: readonly NormalizedAttributionEvent[]): readonly NormalizedAttributionEvent[] {
  const seen = new Map<string, NormalizedAttributionEvent>();
  const canonicalJson = (e: NormalizedAttributionEvent) => JSON.stringify(e, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  for (const event of events) {
    const key = `${event.workspaceId}:${event.accountNamespace}:${event.connectionId}:${event.eventId}`;
    const prior = seen.get(key);
    if (prior && canonicalJson(prior) !== canonicalJson(event)) {
      throw new ExactAttributionError('CONFLICTING_DUPLICATE_EVENT', 409, `Conflicting duplicate event detected for key ${key}`);
    }
    seen.set(key, event);
  }
  return Object.freeze([...seen.values()]);
}

/** Workspace + account-namespace scoped exact-match attribution using BigInt micro-units and explicit unattributedRevenue. */
export function attributeExactScopedRevenue(input: {
  readonly orders: readonly ExactAttributionOrderInput[]; readonly touchpoints: readonly ExactAttributionTouchpointInput[]; readonly modelVersion?: string;
}): ExactAttributionSummary {
  const modelVersion = input.modelVersion ?? SUPPORTED_MODEL_VERSION;
  // OPEN: MM-1 — see docs/canonical/OPEN_DECISIONS.md (multi-touch attribution weights remain canonically open)
  if (modelVersion !== SUPPORTED_MODEL_VERSION) {
    throw new ExactAttributionError('OPEN_DECISION_MM1_DEFERRED', 400, `Unsupported attribution model ${modelVersion}; multi-touch weights are deferred under OPEN: MM-1`);
  }
  const uniqueOrders = new Map<string, { readonly order: ExactAttributionOrderInput; readonly occurredMs: number; readonly eligibleMicros: bigint }>();
  for (const raw of input.orders) {
    const ws = requireText(raw.workspaceId, 'workspaceId'); const ns = requireText(raw.accountNamespace, 'accountNamespace');
    const cid = requireText(raw.canonicalOrderId, 'canonicalOrderId'); const ref = requireText(raw.sourceOrderReference, 'sourceOrderReference');
    const occurredAt = requireIsoTimestamp(raw.occurredAt, 'order.occurredAt'); const currency = requireCurrency(raw.currency);
    const eligibleMicros = parseExactDecimalToMicros(raw.eligibleNetRevenue, 'eligibleNetRevenue');
    const key = `${ws}:${ns}:${cid}`;
    const normalized: ExactAttributionOrderInput = { workspaceId: ws, accountNamespace: ns, canonicalOrderId: cid, sourceOrderReference: ref, occurredAt, currency, eligibleNetRevenue: formatMicrosToDecimal(eligibleMicros) };
    const prior = uniqueOrders.get(key);
    if (prior && JSON.stringify(prior.order) !== JSON.stringify(normalized)) {
      throw new ExactAttributionError('CONFLICTING_DUPLICATE_EVENT', 409, `Conflicting duplicate order detected: ${key}`);
    }
    uniqueOrders.set(key, { order: normalized, occurredMs: Date.parse(occurredAt), eligibleMicros });
  }
  const normalizedTouchpoints = input.touchpoints.map((tp) => {
    const occurredAt = requireIsoTimestamp(tp.occurredAt, 'touchpoint.occurredAt');
    return {
      workspaceId: requireText(tp.workspaceId, 'workspaceId'), accountNamespace: requireText(tp.accountNamespace, 'accountNamespace'),
      eventId: requireText(tp.eventId, 'eventId'), orderReference: requireText(tp.orderReference, 'orderReference'),
      occurredMs: Date.parse(occurredAt), currency: tp.currency !== undefined ? requireCurrency(tp.currency) : undefined,
    };
  });
  const results: ExactOrderAllocationRow[] = [];
  const bucketMap = new Map<string, { eligibleMicros: bigint; allocatedMicros: bigint; unattributedMicros: bigint }>();
  for (const { order, occurredMs, eligibleMicros } of uniqueOrders.values()) {
    const bucket = bucketMap.get(order.currency) ?? { eligibleMicros: 0n, allocatedMicros: 0n, unattributedMicros: 0n };
    bucket.eligibleMicros += eligibleMicros;
    const scopedMatches = normalizedTouchpoints.filter((tp) => tp.workspaceId === order.workspaceId && tp.accountNamespace === order.accountNamespace && tp.orderReference === order.sourceOrderReference);
    for (const tp of scopedMatches) {
      if (tp.currency !== undefined && tp.currency !== order.currency) {
        throw new ExactAttributionError('CURRENCY_MISMATCH', 400, `Touchpoint ${tp.eventId} currency (${tp.currency}) mismatches order ${order.canonicalOrderId} currency (${order.currency})`);
      }
    }
    // OPEN: MM-1 — see docs/canonical/OPEN_DECISIONS.md (deterministic latest-eligible exact reference link only; no multi-touch split)
    const selected = scopedMatches.filter((tp) => tp.occurredMs <= occurredMs).sort((a, b) => b.occurredMs - a.occurredMs || a.eventId.localeCompare(b.eventId))[0] ?? null;
    if (selected) {
      bucket.allocatedMicros += eligibleMicros;
      results.push(Object.freeze({ workspaceId: order.workspaceId, accountNamespace: order.accountNamespace, canonicalOrderId: order.canonicalOrderId, touchpointId: selected.eventId, allocatedRevenue: formatMicrosToDecimal(eligibleMicros), unattributedRevenue: '0', allocatedMicros: eligibleMicros, unattributedMicros: 0n, currency: order.currency, modelVersion, evidence: 'exact_scoped_order_reference' }));
    } else {
      bucket.unattributedMicros += eligibleMicros;
      results.push(Object.freeze({ workspaceId: order.workspaceId, accountNamespace: order.accountNamespace, canonicalOrderId: order.canonicalOrderId, touchpointId: null, allocatedRevenue: '0', unattributedRevenue: formatMicrosToDecimal(eligibleMicros), allocatedMicros: 0n, unattributedMicros: eligibleMicros, currency: order.currency, modelVersion, evidence: scopedMatches.length > 0 ? 'chronologically_ineligible' : 'unmatched' }));
    }
    bucketMap.set(order.currency, bucket);
  }
  const totalsByCurrency: Record<string, CurrencyAttributionTotals> = {};
  for (const [currency, b] of bucketMap.entries()) {
    totalsByCurrency[currency] = Object.freeze({ currency, eligibleRevenue: formatMicrosToDecimal(b.eligibleMicros), allocatedRevenue: formatMicrosToDecimal(b.allocatedMicros), unattributedRevenue: formatMicrosToDecimal(b.unattributedMicros), eligibleMicros: b.eligibleMicros, allocatedMicros: b.allocatedMicros, unattributedMicros: b.unattributedMicros });
  }
  return Object.freeze({ modelVersion, mm1MultiTouchStatus: 'DEFERRED_OPEN_MM_1', results: Object.freeze(results), totalsByCurrency: Object.freeze(totalsByCurrency) });
}
