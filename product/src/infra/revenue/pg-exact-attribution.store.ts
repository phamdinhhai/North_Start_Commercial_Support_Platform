import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  computeExactDecimalAttribution,
  EXACT_ATTRIBUTION_MODEL_VERSION,
  ExactAttributionError,
  formatMicrosToDecimal,
  type CurrencyAttributionTotals,
  type ExactAttributionOrderInput,
  type ExactAttributionOrderStatus,
  type ExactAttributionPaymentInput,
  type ExactAttributionSummary,
  type ExactAttributionTouchpointInput,
  type ExactOrderAllocationRow,
} from '../../domain/revenue/exact-attribution-contract';
import type {
  ExactAttributionStorePort,
  ExactCurrencyConservationTotal,
} from '../../ports/revenue-continuity';
import type { PostgresService } from '../postgres/postgres.service';

export interface PersistedExactAttributionRow {
  readonly id: string;
  readonly workspaceId: string;
  readonly orderId: string;
  readonly leadId: string | null;
  readonly modelVersion: string;
  readonly lastQualifyingChannel: string;
  readonly firstTouchChannel: string;
  readonly campaignRef: string | null;
  readonly corroboratedRevenueMinor: bigint;
  readonly currency: string;
  readonly status: 'attributed' | 'unknown';
  readonly unknownReason: string | null;
  readonly revisionSeq: number;
  readonly computedAt: string;
}

export interface PersistExactAttributionInput {
  readonly accountNamespace: string;
  readonly windowDays?: number;
  readonly touchpoints: readonly ExactAttributionTouchpointInput[];
  readonly orders?: readonly ExactAttributionOrderInput[];
}

export interface PersistExactAttributionResult {
  readonly summary: ExactAttributionSummary;
  readonly persistedRows: readonly PersistedExactAttributionRow[];
  readonly totalsByCurrency: Readonly<Record<string, CurrencyAttributionTotals>>;
}

interface DbOrderRow {
  readonly id: string;
  readonly lead_id: string | null;
  readonly external_order_ref: string | null;
  readonly order_status: string;
  readonly gross_amount_minor: string;
  readonly currency: string;
  readonly created_at: Date | string;
}

interface DbPaymentRow {
  readonly id: string;
  readonly order_id: string;
  readonly entry_kind: string;
  readonly verification_status: string;
  readonly amount_minor: string;
  readonly currency: string;
}

interface DbAttrRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly order_id: string;
  readonly lead_id: string | null;
  readonly model_version: string;
  readonly last_qualifying_channel: string;
  readonly first_touch_channel: string;
  readonly campaign_ref: string | null;
  readonly corroborated_revenue_minor: string;
  readonly currency: string;
  readonly status: 'attributed' | 'unknown';
  readonly unknown_reason: string | null;
  readonly revision_seq: number;
  readonly computed_at: Date | string;
}

const ZERO_DECIMAL_CURRENCIES = new Set(['VND', 'JPY', 'KRW', 'IDR', 'CLP', 'PYG', 'UGX']);

function minorScaleForCurrency(currency: string): bigint {
  return ZERO_DECIMAL_CURRENCIES.has(currency.trim().toUpperCase()) ? 1n : 100n;
}

function minorToDecimalString(minor: bigint, currency: string): string {
  const scale = minorScaleForCurrency(currency);
  if (scale === 1n) return minor.toString();
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(2, '0');
  return `${sign}${whole.toString()}.${frac}`;
}

function microsToMinorExact(micros: bigint, currency: string): bigint {
  const divisor = ZERO_DECIMAL_CURRENCIES.has(currency.trim().toUpperCase()) ? 1_000_000n : 10_000n;
  return micros / divisor;
}

function mapOrderStatus(status: string): ExactAttributionOrderStatus {
  const s = status.trim().toLowerCase();
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'refunded') return 'refunded';
  if (s === 'returned') return 'returned';
  if (s === 'paid' || s === 'completed') return 'paid';
  if (s === 'partially_paid') return 'partially_paid';
  return 'confirmed';
}

function mapAttrRow(row: DbAttrRow): PersistedExactAttributionRow {
  return Object.freeze({
    id: row.id,
    workspaceId: row.workspace_id,
    orderId: row.order_id,
    leadId: row.lead_id,
    modelVersion: row.model_version,
    lastQualifyingChannel: row.last_qualifying_channel,
    firstTouchChannel: row.first_touch_channel,
    campaignRef: row.campaign_ref,
    corroboratedRevenueMinor: BigInt(row.corroborated_revenue_minor),
    currency: row.currency,
    status: row.status,
    unknownReason: row.unknown_reason,
    revisionSeq: Number(row.revision_seq),
    computedAt: row.computed_at instanceof Date ? row.computed_at.toISOString() : String(row.computed_at),
  });
}

function sanitizeChannel(raw: string | null): string {
  const clean = (raw ?? 'unknown').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 64);
  return clean.length > 0 ? clean : 'unknown';
}

/**
 * §7 / P03 Durable PostgreSQL Exact-Decimal Attribution Store.
 *
 * Reuses the canonical append-only `attribution_record` table (`revision_seq` monotonic,
 * `corroborated_revenue_minor` BIGINT, per-currency isolation, ZERO UPDATE/DELETE).
 *
 * // OPEN: MM-1 — multi-touch / fractional attribution models remain explicitly deferred.
 */
export class PgExactAttributionStore implements ExactAttributionStorePort {
  constructor(private readonly db: PostgresService) {}

  async recomputeForWorkspace(
    actor: AuthContext,
    options: {
      readonly accountNamespace?: string;
      readonly windowDays?: number;
      readonly touchpoints?: readonly Record<string, unknown>[];
    } = {},
  ): Promise<{
    readonly persistedRows: readonly PersistedExactAttributionRow[];
    readonly totalsByCurrency: Readonly<Record<string, ExactCurrencyConservationTotal>>;
  }> {
    const accountNamespace = (options.accountNamespace ?? 'native_crm').trim() || 'native_crm';
    const touchpoints: ExactAttributionTouchpointInput[] = Array.isArray(options.touchpoints)
      ? (options.touchpoints as unknown as ExactAttributionTouchpointInput[])
      : await this.deriveWorkspaceTouchpoints(actor.workspaceId, accountNamespace);
    const result = await this.computeAndPersist(actor, {
      accountNamespace,
      windowDays: options.windowDays,
      touchpoints,
    });
    const totalsByCurrency = await this.readCurrencyConservationTotals(actor.workspaceId);
    return Object.freeze({ persistedRows: result.persistedRows, totalsByCurrency });
  }

  private async deriveWorkspaceTouchpoints(
    workspaceId: string,
    accountNamespace: string,
  ): Promise<ExactAttributionTouchpointInput[]> {
    const res = await this.db.query<{
      order_id: string;
      external_order_ref: string | null;
      lead_id: string;
      conversation_source: string | null;
      lead_created_at: Date | string;
      order_created_at: Date | string;
    }>(
      `SELECT o.id::text AS order_id, o.external_order_ref, l.id::text AS lead_id,
              l.conversation_source, l.created_at AS lead_created_at, o.created_at AS order_created_at
         FROM crm_order o
         JOIN lead l ON l.id = o.lead_id AND l.workspace_id = o.workspace_id
        WHERE o.workspace_id = $1
        ORDER BY o.created_at ASC, o.id ASC`,
      [workspaceId],
    );
    const out: ExactAttributionTouchpointInput[] = [];
    for (const r of res.rows) {
      const ch = sanitizeChannel(r.conversation_source);
      if (ch === 'unknown') continue;
      const leadMs = new Date(r.lead_created_at).getTime();
      const orderMs = new Date(r.order_created_at).getTime();
      const occurredAt = new Date(Math.min(leadMs, orderMs)).toISOString();
      out.push({
        workspaceId,
        provider: ch,
        accountNamespace,
        eventId: `lead-tp:${r.lead_id}:${r.order_id}`,
        nativeEventId: `lead:${r.lead_id}`,
        orderReference: r.external_order_ref ?? r.order_id,
        occurredAt,
        channel: ch,
        kind: 'touchpoint',
      });
    }
    return out;
  }

  async computeAndPersist(
    actor: AuthContext,
    input: PersistExactAttributionInput,
  ): Promise<PersistExactAttributionResult> {
    if (!actor?.workspaceId || !actor.userId) {
      throw new ExactAttributionError('INPUT_INVALID', 401, 'Authenticated workspace context required');
    }
    const windowDays = Math.min(Math.max(1, Math.trunc(input.windowDays ?? 30)), 365);

    const { orderInputs, leadByOrderId } = await this.loadWorkspaceOrders(actor.workspaceId, input);
    const summary = computeExactDecimalAttribution({
      orders: orderInputs,
      touchpoints: input.touchpoints,
    });

    const persistedRows = await this.db.withTransaction(async (tx) => {
      const written: PersistedExactAttributionRow[] = [];
      for (const row of summary.results) {
        const persisted = await this.appendAttributionRevision(
          tx, actor.workspaceId, row, leadByOrderId.get(row.canonicalOrderId) ?? null, windowDays,
        );
        written.push(persisted);
      }
      return written;
    });

    return Object.freeze({
      summary,
      persistedRows: Object.freeze(persistedRows),
      totalsByCurrency: summary.totalsByCurrency,
    });
  }

  async listLatestByWorkspace(
    workspaceId: string,
    modelVersion = EXACT_ATTRIBUTION_MODEL_VERSION,
  ): Promise<readonly PersistedExactAttributionRow[]> {
    const res = await this.db.query<DbAttrRow>(
      `SELECT DISTINCT ON (order_id) *
         FROM attribution_record
        WHERE workspace_id = $1 AND model_version = $2
        ORDER BY order_id, (revision_seq IS NULL) ASC, revision_seq DESC NULLS LAST, computed_at DESC, id DESC`,
      [workspaceId, modelVersion],
    );
    return Object.freeze(res.rows.map(mapAttrRow));
  }

  async readCurrencyConservationTotals(
    workspaceId: string,
    modelVersion = EXACT_ATTRIBUTION_MODEL_VERSION,
  ): Promise<Readonly<Record<string, { readonly attributedMinor: bigint; readonly unattributedMinor: bigint; readonly totalMinor: bigint; readonly attributedDecimal: string; readonly unattributedDecimal: string }>>> {
    const latest = await this.listLatestByWorkspace(workspaceId, modelVersion);
    const acc: Record<string, { attributedMinor: bigint; unattributedMinor: bigint }> = {};
    for (const row of latest) {
      const bucket = acc[row.currency] ?? (acc[row.currency] = { attributedMinor: 0n, unattributedMinor: 0n });
      if (row.status === 'attributed') bucket.attributedMinor += row.corroboratedRevenueMinor;
      else bucket.unattributedMinor += row.corroboratedRevenueMinor;
    }
    const out: Record<string, { readonly attributedMinor: bigint; readonly unattributedMinor: bigint; readonly totalMinor: bigint; readonly attributedDecimal: string; readonly unattributedDecimal: string }> = {};
    for (const [cur, v] of Object.entries(acc)) {
      const scaleToMicros = ZERO_DECIMAL_CURRENCIES.has(cur) ? 1_000_000n : 10_000n;
      out[cur] = Object.freeze({
        attributedMinor: v.attributedMinor,
        unattributedMinor: v.unattributedMinor,
        totalMinor: v.attributedMinor + v.unattributedMinor,
        attributedDecimal: formatMicrosToDecimal(v.attributedMinor * scaleToMicros),
        unattributedDecimal: formatMicrosToDecimal(v.unattributedMinor * scaleToMicros),
      });
    }
    return Object.freeze(out);
  }

  private async loadWorkspaceOrders(
    workspaceId: string,
    input: PersistExactAttributionInput,
  ): Promise<{ readonly orderInputs: readonly ExactAttributionOrderInput[]; readonly leadByOrderId: ReadonlyMap<string, string | null> }> {
    const orderRows = (await this.db.query<DbOrderRow>(
      `SELECT id::text AS id, lead_id::text AS lead_id, external_order_ref, order_status, gross_amount_minor::text AS gross_amount_minor, currency, created_at
         FROM crm_order
        WHERE workspace_id = $1
        ORDER BY created_at ASC, id ASC`,
      [workspaceId],
    )).rows;
    const leadByOrderId = new Map<string, string | null>();
    for (const r of orderRows) leadByOrderId.set(r.id, r.lead_id);
    if (input.orders && input.orders.length > 0) {
      return { orderInputs: input.orders, leadByOrderId };
    }

    const orderIds = orderRows.map((r) => r.id);
    const paymentRows = orderIds.length > 0
      ? (await this.db.query<DbPaymentRow>(
        `SELECT id::text AS id, order_id::text AS order_id, entry_kind, verification_status, amount_minor::text AS amount_minor, currency
           FROM crm_payment_evidence
          WHERE workspace_id = $1 AND order_id = ANY($2::uuid[])
          ORDER BY created_at ASC, id ASC`,
        [workspaceId, orderIds],
      )).rows
      : [];
    const paymentsByOrder = new Map<string, ExactAttributionPaymentInput[]>();
    for (const p of paymentRows) {
      const list = paymentsByOrder.get(p.order_id) ?? [];
      list.push({
        paymentId: p.id,
        entryKind: p.entry_kind === 'refund' ? 'refund' : 'payment',
        verificationStatus: p.verification_status === 'corroborated' ? 'corroborated'
          : p.verification_status === 'disputed' ? 'disputed' : 'claimed',
        amount: minorToDecimalString(BigInt(p.amount_minor), p.currency),
        currency: p.currency,
      });
      paymentsByOrder.set(p.order_id, list);
    }

    const orderInputs: ExactAttributionOrderInput[] = orderRows.map((o) => ({
      workspaceId,
      accountNamespace: input.accountNamespace,
      canonicalOrderId: o.id,
      sourceOrderReference: o.external_order_ref ?? o.id,
      occurredAt: o.created_at instanceof Date ? o.created_at.toISOString() : new Date(String(o.created_at)).toISOString(),
      currency: o.currency,
      eligibleNetRevenue: minorToDecimalString(BigInt(o.gross_amount_minor), o.currency),
      orderStatus: mapOrderStatus(o.order_status),
      payments: paymentsByOrder.get(o.id) ?? [],
    }));
    return { orderInputs, leadByOrderId };
  }

  private async appendAttributionRevision(
    tx: { query: PostgresService['query'] },
    workspaceId: string,
    row: ExactOrderAllocationRow,
    leadId: string | null,
    windowDays: number,
  ): Promise<PersistedExactAttributionRow> {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`exact-attr:${workspaceId}:${row.canonicalOrderId}`]);
    const latest = (await tx.query<{ revision_seq: number | null }>(
      `SELECT MAX(revision_seq)::int AS revision_seq
         FROM attribution_record
        WHERE workspace_id = $1 AND order_id = $2::uuid AND model_version = $3`,
      [workspaceId, row.canonicalOrderId, row.modelVersion],
    )).rows[0];
    const nextRev = (latest?.revision_seq ?? 0) + 1;
    const isAttributed = row.evidence === 'exact_scoped_order_reference';
    const channel = sanitizeChannel(row.channel);
    const revenueMicros = isAttributed ? row.allocatedMicros : row.unattributedMicros;
    const revenueMinor = microsToMinorExact(revenueMicros, row.currency);
    const unknownReason = isAttributed ? null : row.evidence.slice(0, 128);
    const inserted = (await tx.query<DbAttrRow>(
      `INSERT INTO attribution_record (
         id, workspace_id, order_id, lead_id, model_version,
         last_qualifying_channel, first_touch_channel, campaign_ref,
         window_days, corroborated_revenue_minor, currency, status, unknown_reason, revision_seq
       ) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10::bigint, $11, $12, $13, $14)
       RETURNING *`,
      [
        randomUUID(), workspaceId, row.canonicalOrderId, leadId, row.modelVersion,
        channel, channel, row.touchpointId ? row.touchpointId.slice(0, 256) : null,
        windowDays, revenueMinor.toString(), row.currency,
        isAttributed ? 'attributed' : 'unknown', unknownReason, nextRev,
      ],
    )).rows[0]!;
    return mapAttrRow(inserted);
  }
}
