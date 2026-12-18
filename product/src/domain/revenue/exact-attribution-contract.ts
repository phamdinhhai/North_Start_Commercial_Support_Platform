export const EXACT_ATTRIBUTION_EVENT_TYPES = new Set([
  'lead', 'conversation', 'touchpoint', 'order', 'payment', 'referral', 'lead_form',
] as const);
export type ExactAttributionEventType =
  | 'lead' | 'conversation' | 'touchpoint' | 'order' | 'payment' | 'referral' | 'lead_form';
export type AttributionEvidenceClass = 'commercial_event' | 'evidence_only';
export type ExactAttributionOrderStatus = 'confirmed' | 'partially_paid' | 'paid' | 'cancelled' | 'refunded' | 'returned';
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
export const EXACT_ATTRIBUTION_MODEL_VERSION = 'exact-namespace-order-ref-v1';

export interface AttributionScopeContext {
  readonly workspaceId: string; readonly accountNamespace: string; readonly connectionId: string; readonly routeId?: string;
}
export interface AttributionEventProvenance { readonly connectionId: string; readonly routeId?: string; }
export interface RawAttributionEvent {
  readonly schemaVersion: '1.0.0'; readonly workspaceId: string; readonly provider?: string; readonly accountNamespace: string;
  readonly connectionId: string; readonly routeId?: string; readonly eventId: string; readonly nativeEventId?: string;
  readonly eventType: ExactAttributionEventType; readonly occurredAt: string; readonly referenceId: string;
  readonly source?: string; readonly orderReference?: string; readonly paymentStatus?: string; readonly currency?: string; readonly amount?: string | bigint;
}
export interface NormalizedAttributionEvent {
  readonly schemaVersion: '1.0.0'; readonly workspaceId: string; readonly provider: string; readonly accountNamespace: string;
  readonly connectionId: string; readonly routeId?: string; readonly provenance: AttributionEventProvenance;
  readonly observedProvenance: readonly AttributionEventProvenance[];
  readonly eventId: string; readonly nativeEventId: string; readonly eventType: ExactAttributionEventType;
  readonly evidenceClass: AttributionEvidenceClass; readonly qualifiesAsLead: boolean; readonly countsAsRealizedRevenue: boolean;
  readonly occurredAt: string; readonly referenceId: string;
  readonly source?: string; readonly orderReference?: string; readonly paymentStatus?: string; readonly currency?: string;
  readonly amountMicros?: bigint; readonly amountDecimal?: string;
}
export interface ExactAttributionPaymentInput {
  readonly paymentId: string; readonly entryKind: 'payment' | 'refund';
  readonly verificationStatus: 'claimed' | 'corroborated' | 'disputed';
  readonly amount: string | bigint; readonly currency: string;
  readonly connectionId?: string; readonly routeId?: string;
}
export interface ExactAttributionOrderInput {
  readonly workspaceId: string; readonly accountNamespace: string; readonly canonicalOrderId: string;
  readonly sourceOrderReference: string; readonly occurredAt: string; readonly currency: string; readonly eligibleNetRevenue: string | bigint;
  readonly orderStatus?: ExactAttributionOrderStatus; readonly refundAmount?: string | bigint;
  readonly payments?: readonly ExactAttributionPaymentInput[]; readonly isAmbiguous?: boolean;
  readonly connectionId?: string; readonly routeId?: string;
}
export interface ExactAttributionTouchpointInput {
  readonly workspaceId: string; readonly provider?: string; readonly accountNamespace: string;
  readonly eventId: string; readonly nativeEventId?: string; readonly orderReference: string;
  readonly occurredAt: string; readonly currency?: string; readonly channel?: string;
  readonly connectionId?: string; readonly routeId?: string; readonly kind?: 'touchpoint' | 'referral' | 'lead_form';
}
export interface EvidenceOnlyTouchpointRecord {
  readonly workspaceId: string; readonly provider: string; readonly accountNamespace: string;
  readonly nativeEventId: string; readonly kind: 'referral' | 'lead_form'; readonly orderReference: string;
  readonly evidenceClass: 'evidence_only'; readonly qualifiesAsLead: false; readonly countsAsRealizedRevenue: false;
  readonly observedProvenance: readonly AttributionEventProvenance[];
}
export type ExactOrderEvidenceKind =
  | 'exact_scoped_order_reference' | 'unmatched' | 'chronologically_ineligible' | 'ambiguous_evidence'
  | 'order_cancelled_or_returned' | 'order_refunded' | 'payment_not_corroborated';
export interface ExactOrderAllocationRow {
  readonly workspaceId: string; readonly accountNamespace: string; readonly canonicalOrderId: string; readonly touchpointId: string | null;
  readonly channel: string | null;
  readonly allocatedRevenue: string; readonly unattributedRevenue: string; readonly allocatedMicros: bigint; readonly unattributedMicros: bigint;
  readonly grossMicros: bigint; readonly refundOffsetMicros: bigint; readonly cancelledExcludedMicros: bigint;
  readonly currency: string; readonly modelVersion: string; readonly evidence: ExactOrderEvidenceKind;
}
export interface CurrencyAttributionTotals {
  readonly currency: string; readonly eligibleRevenue: string; readonly allocatedRevenue: string; readonly unattributedRevenue: string;
  readonly eligibleMicros: bigint; readonly allocatedMicros: bigint; readonly unattributedMicros: bigint;
  readonly grossRevenue: string; readonly grossMicros: bigint;
  readonly refundOffsetRevenue: string; readonly refundOffsetMicros: bigint;
  readonly cancelledExcludedRevenue: string; readonly cancelledExcludedMicros: bigint;
  readonly conservationVerified: boolean;
}
export interface ExactAttributionSummary {
  readonly modelVersion: string; readonly mm1MultiTouchStatus: 'DEFERRED_OPEN_MM_1';
  readonly results: readonly ExactOrderAllocationRow[]; readonly totalsByCurrency: Readonly<Record<string, CurrencyAttributionTotals>>;
  readonly evidenceOnlyRecords: readonly EvidenceOnlyTouchpointRecord[]; readonly deduplicatedTouchpointCount: number;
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
function resolveProvider(provider: unknown, accountNamespace: string): string {
  if (provider !== undefined) return requireText(provider, 'provider', 64).toLowerCase();
  const colonIdx = accountNamespace.indexOf(':');
  return colonIdx > 0 ? accountNamespace.slice(0, colonIdx).toLowerCase() : 'unknown';
}
function isEvidenceOnlyEventType(eventType: ExactAttributionEventType): boolean {
  return eventType === 'referral' || eventType === 'lead_form';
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

/** Canonical native event identity key — NEVER includes connectionId or routeId (provenance only). */
export function canonicalNativeEventKey(event: {
  readonly workspaceId: string; readonly provider: string; readonly accountNamespace: string; readonly nativeEventId: string;
}): string {
  return `${event.workspaceId}:${event.provider}:${event.accountNamespace}:${event.nativeEventId}`;
}

function mergeProvenance(
  existing: readonly AttributionEventProvenance[],
  incoming: readonly AttributionEventProvenance[],
): readonly AttributionEventProvenance[] {
  const seen = new Set<string>();
  const merged: AttributionEventProvenance[] = [];
  for (const p of [...existing, ...incoming]) {
    const key = `${p.connectionId}|${p.routeId ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(Object.freeze(p.routeId ? { connectionId: p.connectionId, routeId: p.routeId } : { connectionId: p.connectionId }));
    }
  }
  return Object.freeze(merged);
}

/** Validates and normalizes an attribution event strictly within workspace + accountNamespace + connection authorization scope. */
export function normalizeScopedAttributionEvent(event: RawAttributionEvent, context: AttributionScopeContext): NormalizedAttributionEvent {
  if (!event || event.schemaVersion !== '1.0.0') throw new ExactAttributionError('INPUT_INVALID', 400, 'Unsupported attribution event schemaVersion');
  if (
    !context || event.workspaceId !== context.workspaceId || event.accountNamespace !== context.accountNamespace
    || event.connectionId !== context.connectionId || (context.routeId !== undefined && event.routeId !== context.routeId)
  ) {
    throw new ExactAttributionError('SCOPE_MISMATCH', 403, 'Event workspace/accountNamespace/connection scope mismatch');
  }
  const eventType = requireText(event.eventType, 'eventType', 32) as ExactAttributionEventType;
  if (!EXACT_ATTRIBUTION_EVENT_TYPES.has(eventType)) throw new ExactAttributionError('INPUT_INVALID', 400, `Unsupported eventType: ${eventType}`);
  const workspaceId = requireText(event.workspaceId, 'workspaceId');
  const accountNamespace = requireText(event.accountNamespace, 'accountNamespace');
  const provider = resolveProvider(event.provider, accountNamespace);
  const connectionId = requireText(event.connectionId, 'connectionId');
  const routeId = event.routeId !== undefined ? requireText(event.routeId, 'routeId', 128) : undefined;
  const eventId = requireText(event.eventId, 'eventId');
  const nativeEventId = event.nativeEventId !== undefined ? requireText(event.nativeEventId, 'nativeEventId') : eventId;
  const evidenceOnly = isEvidenceOnlyEventType(eventType);
  const amountMicros = event.amount !== undefined ? parseExactDecimalToMicros(event.amount, 'amount') : undefined;
  const provenance: AttributionEventProvenance = Object.freeze(routeId ? { connectionId, routeId } : { connectionId });
  return Object.freeze({
    schemaVersion: '1.0.0', workspaceId, provider, accountNamespace, connectionId, ...(routeId ? { routeId } : {}),
    provenance, observedProvenance: Object.freeze([provenance]), eventId, nativeEventId, eventType,
    evidenceClass: evidenceOnly ? 'evidence_only' : 'commercial_event',
    qualifiesAsLead: false, countsAsRealizedRevenue: false,
    occurredAt: requireIsoTimestamp(event.occurredAt), referenceId: requireText(event.referenceId, 'referenceId'),
    ...(event.source ? { source: requireText(event.source, 'source') } : {}),
    ...(event.orderReference ? { orderReference: requireText(event.orderReference, 'orderReference') } : {}),
    ...(event.paymentStatus ? { paymentStatus: requireText(event.paymentStatus, 'paymentStatus') } : {}),
    ...(event.currency ? { currency: requireCurrency(event.currency) } : {}),
    ...(amountMicros !== undefined ? { amountMicros, amountDecimal: formatMicrosToDecimal(amountMicros) } : {}),
  });
}

function canonicalEventContentFingerprint(e: NormalizedAttributionEvent): string {
  return JSON.stringify({
    schemaVersion: e.schemaVersion, workspaceId: e.workspaceId, provider: e.provider, accountNamespace: e.accountNamespace,
    nativeEventId: e.nativeEventId, eventType: e.eventType, evidenceClass: e.evidenceClass, occurredAt: e.occurredAt,
    referenceId: e.referenceId, source: e.source ?? null, orderReference: e.orderReference ?? null,
    paymentStatus: e.paymentStatus ?? null, currency: e.currency ?? null, amountMicros: e.amountMicros?.toString() ?? null,
  });
}

/**
 * Deduplicates events by canonical native identity `(workspaceId, provider, accountNamespace, nativeEventId)`.
 * Keeps `connectionId` and `routeId` strictly on provenance metadata — same source event observed over
 * multiple connections/routes deduplicates to 1 without conflating different namespaces, and conflicting duplicates fail-closed.
 */
export function dedupeScopedAttributionEvents(events: readonly NormalizedAttributionEvent[]): readonly NormalizedAttributionEvent[] {
  const seen = new Map<string, { readonly event: NormalizedAttributionEvent; readonly fingerprint: string }>();
  for (const event of events) {
    const key = canonicalNativeEventKey(event);
    const fingerprint = canonicalEventContentFingerprint(event);
    const prior = seen.get(key);
    if (prior) {
      if (prior.fingerprint !== fingerprint) {
        throw new ExactAttributionError('CONFLICTING_DUPLICATE_EVENT', 409, `Conflicting duplicate event detected for key ${key}`);
      }
      const mergedEvent: NormalizedAttributionEvent = Object.freeze({
        ...prior.event, observedProvenance: mergeProvenance(prior.event.observedProvenance, event.observedProvenance),
      });
      seen.set(key, { event: mergedEvent, fingerprint });
    } else {
      seen.set(key, { event, fingerprint });
    }
  }
  return Object.freeze([...seen.values()].map((entry) => entry.event));
}

function resolveOrderFinancials(raw: ExactAttributionOrderInput, currency: string): {
  readonly grossMicros: bigint; readonly refundOffsetMicros: bigint; readonly cancelledExcludedMicros: bigint;
  readonly eligibleMicros: bigint; readonly forcedEvidence: ExactOrderEvidenceKind | null;
} {
  const baseGross = parseExactDecimalToMicros(raw.eligibleNetRevenue, 'eligibleNetRevenue');
  const status: ExactAttributionOrderStatus = raw.orderStatus ?? 'confirmed';
  if (status === 'cancelled' || status === 'returned') {
    return { grossMicros: baseGross, refundOffsetMicros: 0n, cancelledExcludedMicros: baseGross, eligibleMicros: 0n, forcedEvidence: 'order_cancelled_or_returned' };
  }
  if (raw.payments !== undefined) {
    const uniquePayments = new Map<string, { readonly entryKind: 'payment' | 'refund'; readonly verificationStatus: string; readonly micros: bigint; readonly currency: string }>();
    for (const p of raw.payments) {
      const pid = requireText(p.paymentId, 'payment.paymentId');
      const pCurr = requireCurrency(p.currency);
      if (pCurr !== currency) throw new ExactAttributionError('CURRENCY_MISMATCH', 400, `Payment ${pid} currency (${pCurr}) mismatches order ${raw.canonicalOrderId} currency (${currency})`);
      const micros = parseExactDecimalToMicros(p.amount, 'payment.amount');
      const key = `${raw.workspaceId}:${raw.canonicalOrderId}:${pid}`;
      const prior = uniquePayments.get(key);
      const next = { entryKind: p.entryKind, verificationStatus: p.verificationStatus, micros, currency: pCurr };
      if (prior && (prior.entryKind !== next.entryKind || prior.verificationStatus !== next.verificationStatus || prior.micros !== next.micros)) {
        throw new ExactAttributionError('CONFLICTING_DUPLICATE_EVENT', 409, `Conflicting duplicate payment detected: ${key}`);
      }
      uniquePayments.set(key, next);
    }
    let paidMicros = 0n; let refundedMicros = 0n;
    for (const p of uniquePayments.values()) {
      if (p.verificationStatus !== 'corroborated') continue;
      if (p.entryKind === 'payment') paidMicros += p.micros;
      else refundedMicros += p.micros;
    }
    const appliedRefund = refundedMicros > paidMicros ? paidMicros : refundedMicros;
    const netEligible = paidMicros - appliedRefund;
    if (status === 'refunded' || (paidMicros > 0n && netEligible === 0n)) {
      return { grossMicros: paidMicros, refundOffsetMicros: appliedRefund, cancelledExcludedMicros: 0n, eligibleMicros: 0n, forcedEvidence: 'order_refunded' };
    }
    if (paidMicros === 0n) {
      return { grossMicros: 0n, refundOffsetMicros: 0n, cancelledExcludedMicros: 0n, eligibleMicros: 0n, forcedEvidence: 'payment_not_corroborated' };
    }
    return { grossMicros: paidMicros, refundOffsetMicros: appliedRefund, cancelledExcludedMicros: 0n, eligibleMicros: netEligible, forcedEvidence: null };
  }
  const refundMicros = raw.refundAmount !== undefined ? parseExactDecimalToMicros(raw.refundAmount, 'refundAmount') : 0n;
  const appliedRefund = status === 'refunded' ? baseGross : (refundMicros > baseGross ? baseGross : refundMicros);
  const netEligible = baseGross - appliedRefund;
  const forcedEvidence: ExactOrderEvidenceKind | null = (status === 'refunded' || (refundMicros > 0n && netEligible === 0n)) ? 'order_refunded' : null;
  return { grossMicros: baseGross, refundOffsetMicros: appliedRefund, cancelledExcludedMicros: 0n, eligibleMicros: netEligible, forcedEvidence };
}

/**
 * Workspace + account-namespace scoped exact-decimal attribution using BigInt micro-units.
 * Deduplicates touchpoints by canonical `(workspaceId, provider, accountNamespace, nativeEventId)`
 * (excluding connectionId/routeId), separates evidence-only referrals/lead-forms, enforces refund/cancellation
 * offsets & payment uniqueness, and verifies exact per-currency BigInt conservation (`allocated + unattributed === eligible`).
 */
export function computeExactDecimalAttribution(input: {
  readonly orders: readonly ExactAttributionOrderInput[]; readonly touchpoints: readonly ExactAttributionTouchpointInput[];
  readonly modelVersion?: string; readonly ambiguityMode?: 'explicit_unattributed' | 'deterministic_id';
}): ExactAttributionSummary {
  const modelVersion = input.modelVersion ?? EXACT_ATTRIBUTION_MODEL_VERSION;
  const ambiguityMode = input.ambiguityMode ?? 'explicit_unattributed';
  // OPEN: MM-1 — see docs/canonical/OPEN_DECISIONS.md (multi-touch attribution weights remain canonically open)
  if (modelVersion !== EXACT_ATTRIBUTION_MODEL_VERSION) {
    throw new ExactAttributionError('OPEN_DECISION_MM1_DEFERRED', 400, `Unsupported attribution model ${modelVersion}; multi-touch weights are deferred under OPEN: MM-1`);
  }
  const uniqueOrders = new Map<string, {
    readonly order: ExactAttributionOrderInput; readonly occurredMs: number;
    readonly fin: ReturnType<typeof resolveOrderFinancials>; readonly fingerprint: string;
  }>();
  for (const raw of input.orders) {
    const ws = requireText(raw.workspaceId, 'workspaceId'); const ns = requireText(raw.accountNamespace, 'accountNamespace');
    const cid = requireText(raw.canonicalOrderId, 'canonicalOrderId'); const ref = requireText(raw.sourceOrderReference, 'sourceOrderReference');
    const occurredAt = requireIsoTimestamp(raw.occurredAt, 'order.occurredAt'); const currency = requireCurrency(raw.currency);
    const fin = resolveOrderFinancials(raw, currency);
    const key = `${ws}:${ns}:${cid}`;
    const fingerprint = JSON.stringify({
      ws, ns, cid, ref, occurredAt, currency, orderStatus: raw.orderStatus ?? 'confirmed', isAmbiguous: Boolean(raw.isAmbiguous),
      gross: fin.grossMicros.toString(), refund: fin.refundOffsetMicros.toString(), cancelled: fin.cancelledExcludedMicros.toString(), eligible: fin.eligibleMicros.toString(),
    });
    const prior = uniqueOrders.get(key);
    if (prior && prior.fingerprint !== fingerprint) {
      throw new ExactAttributionError('CONFLICTING_DUPLICATE_EVENT', 409, `Conflicting duplicate order detected: ${key}`);
    }
    uniqueOrders.set(key, { order: { ...raw, workspaceId: ws, accountNamespace: ns, canonicalOrderId: cid, sourceOrderReference: ref, occurredAt, currency }, occurredMs: Date.parse(occurredAt), fin, fingerprint });
  }
  interface NormTp {
    readonly workspaceId: string; readonly provider: string; readonly accountNamespace: string; readonly eventId: string;
    readonly nativeEventId: string; readonly orderReference: string; readonly occurredMs: number; readonly currency?: string;
    readonly channel: string; readonly kind: 'touchpoint' | 'referral' | 'lead_form'; readonly observedProvenance: readonly AttributionEventProvenance[];
    readonly fingerprint: string;
  }
  const dedupedTouchpoints = new Map<string, NormTp>();
  for (const tp of input.touchpoints) {
    const ws = requireText(tp.workspaceId, 'workspaceId'); const ns = requireText(tp.accountNamespace, 'accountNamespace');
    const provider = resolveProvider(tp.provider, ns); const eventId = requireText(tp.eventId, 'eventId');
    const nativeEventId = tp.nativeEventId !== undefined ? requireText(tp.nativeEventId, 'nativeEventId') : eventId;
    const orderReference = requireText(tp.orderReference, 'orderReference');
    const occurredAt = requireIsoTimestamp(tp.occurredAt, 'touchpoint.occurredAt');
    const currency = tp.currency !== undefined ? requireCurrency(tp.currency) : undefined;
    const kind = tp.kind ?? 'touchpoint';
    const channel = tp.channel ? requireText(tp.channel, 'channel', 64) : provider;
    const prov: AttributionEventProvenance[] = tp.connectionId
      ? [Object.freeze(tp.routeId ? { connectionId: requireText(tp.connectionId, 'connectionId'), routeId: requireText(tp.routeId, 'routeId', 128) } : { connectionId: requireText(tp.connectionId, 'connectionId') })]
      : [];
    const key = canonicalNativeEventKey({ workspaceId: ws, provider, accountNamespace: ns, nativeEventId });
    const fingerprint = JSON.stringify({ ws, provider, ns, nativeEventId, orderReference, occurredAt, currency: currency ?? null, kind, channel });
    const prior = dedupedTouchpoints.get(key);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new ExactAttributionError('CONFLICTING_DUPLICATE_EVENT', 409, `Conflicting duplicate touchpoint detected for key ${key}`);
      dedupedTouchpoints.set(key, { ...prior, observedProvenance: mergeProvenance(prior.observedProvenance, prov) });
    } else {
      dedupedTouchpoints.set(key, { workspaceId: ws, provider, accountNamespace: ns, eventId, nativeEventId, orderReference, occurredMs: Date.parse(occurredAt), currency, channel, kind, observedProvenance: Object.freeze(prov), fingerprint });
    }
  }
  const eligibleTouchpoints: NormTp[] = [];
  const evidenceOnlyRecords: EvidenceOnlyTouchpointRecord[] = [];
  for (const tp of dedupedTouchpoints.values()) {
    if (tp.kind === 'referral' || tp.kind === 'lead_form') {
      evidenceOnlyRecords.push(Object.freeze({
        workspaceId: tp.workspaceId, provider: tp.provider, accountNamespace: tp.accountNamespace, nativeEventId: tp.nativeEventId,
        kind: tp.kind, orderReference: tp.orderReference, evidenceClass: 'evidence_only', qualifiesAsLead: false, countsAsRealizedRevenue: false,
        observedProvenance: tp.observedProvenance,
      }));
    } else {
      eligibleTouchpoints.push(tp);
    }
  }
  const results: ExactOrderAllocationRow[] = [];
  const bucketMap = new Map<string, { gross: bigint; refund: bigint; cancelled: bigint; eligible: bigint; allocated: bigint; unattributed: bigint }>();
  for (const { order, occurredMs, fin } of uniqueOrders.values()) {
    const b = bucketMap.get(order.currency) ?? { gross: 0n, refund: 0n, cancelled: 0n, eligible: 0n, allocated: 0n, unattributed: 0n };
    b.gross += fin.grossMicros; b.refund += fin.refundOffsetMicros; b.cancelled += fin.cancelledExcludedMicros; b.eligible += fin.eligibleMicros;
    if (fin.forcedEvidence) {
      results.push(Object.freeze({
        workspaceId: order.workspaceId, accountNamespace: order.accountNamespace, canonicalOrderId: order.canonicalOrderId, touchpointId: null, channel: null,
        allocatedRevenue: '0', unattributedRevenue: '0', allocatedMicros: 0n, unattributedMicros: 0n,
        grossMicros: fin.grossMicros, refundOffsetMicros: fin.refundOffsetMicros, cancelledExcludedMicros: fin.cancelledExcludedMicros,
        currency: order.currency, modelVersion, evidence: fin.forcedEvidence,
      }));
      bucketMap.set(order.currency, b);
      continue;
    }
    const scopedMatches = eligibleTouchpoints.filter((tp) => tp.workspaceId === order.workspaceId && tp.accountNamespace === order.accountNamespace && tp.orderReference === order.sourceOrderReference);
    for (const tp of scopedMatches) {
      if (tp.currency !== undefined && tp.currency !== order.currency) {
        throw new ExactAttributionError('CURRENCY_MISMATCH', 400, `Touchpoint ${tp.eventId} currency (${tp.currency}) mismatches order ${order.canonicalOrderId} currency (${order.currency})`);
      }
    }
    // OPEN: MM-1 — see docs/canonical/OPEN_DECISIONS.md (deterministic latest-eligible exact reference link only; no multi-touch split)
    const chronoEligible = scopedMatches.filter((tp) => tp.occurredMs <= occurredMs).sort((a, bTp) => bTp.occurredMs - a.occurredMs || a.nativeEventId.localeCompare(bTp.nativeEventId));
    const hasAmbiguousTie = chronoEligible.length >= 2 && chronoEligible[0]!.occurredMs === chronoEligible[1]!.occurredMs && ambiguityMode === 'explicit_unattributed';
    const isAmbiguous = Boolean(order.isAmbiguous) || hasAmbiguousTie;
    const selected = !isAmbiguous ? (chronoEligible[0] ?? null) : null;
    if (selected) {
      b.allocated += fin.eligibleMicros;
      results.push(Object.freeze({
        workspaceId: order.workspaceId, accountNamespace: order.accountNamespace, canonicalOrderId: order.canonicalOrderId,
        touchpointId: selected.nativeEventId, channel: selected.channel,
        allocatedRevenue: formatMicrosToDecimal(fin.eligibleMicros), unattributedRevenue: '0', allocatedMicros: fin.eligibleMicros, unattributedMicros: 0n,
        grossMicros: fin.grossMicros, refundOffsetMicros: fin.refundOffsetMicros, cancelledExcludedMicros: fin.cancelledExcludedMicros,
        currency: order.currency, modelVersion, evidence: 'exact_scoped_order_reference',
      }));
    } else {
      b.unattributed += fin.eligibleMicros;
      const evidence: ExactOrderEvidenceKind = isAmbiguous ? 'ambiguous_evidence' : scopedMatches.length > 0 ? 'chronologically_ineligible' : 'unmatched';
      results.push(Object.freeze({
        workspaceId: order.workspaceId, accountNamespace: order.accountNamespace, canonicalOrderId: order.canonicalOrderId, touchpointId: null, channel: null,
        allocatedRevenue: '0', unattributedRevenue: formatMicrosToDecimal(fin.eligibleMicros), allocatedMicros: 0n, unattributedMicros: fin.eligibleMicros,
        grossMicros: fin.grossMicros, refundOffsetMicros: fin.refundOffsetMicros, cancelledExcludedMicros: fin.cancelledExcludedMicros,
        currency: order.currency, modelVersion, evidence,
      }));
    }
    bucketMap.set(order.currency, b);
  }
  const totalsByCurrency: Record<string, CurrencyAttributionTotals> = {};
  for (const [currency, b] of bucketMap.entries()) {
    totalsByCurrency[currency] = Object.freeze({
      currency, eligibleRevenue: formatMicrosToDecimal(b.eligible), allocatedRevenue: formatMicrosToDecimal(b.allocated),
      unattributedRevenue: formatMicrosToDecimal(b.unattributed), eligibleMicros: b.eligible, allocatedMicros: b.allocated, unattributedMicros: b.unattributed,
      grossRevenue: formatMicrosToDecimal(b.gross), grossMicros: b.gross, refundOffsetRevenue: formatMicrosToDecimal(b.refund), refundOffsetMicros: b.refund,
      cancelledExcludedRevenue: formatMicrosToDecimal(b.cancelled), cancelledExcludedMicros: b.cancelled,
      conservationVerified: (b.allocated + b.unattributed === b.eligible) && (b.gross - b.refund - b.cancelled === b.eligible),
    });
  }
  return Object.freeze({
    modelVersion, mm1MultiTouchStatus: 'DEFERRED_OPEN_MM_1', results: Object.freeze(results),
    totalsByCurrency: Object.freeze(totalsByCurrency), evidenceOnlyRecords: Object.freeze(evidenceOnlyRecords),
    deduplicatedTouchpointCount: dedupedTouchpoints.size,
  });
}

/** Backward-compatible alias for `computeExactDecimalAttribution`. */
export const attributeExactScopedRevenue = computeExactDecimalAttribution;
