import { randomUUID } from 'node:crypto';
import {
  ModelProviderError,
  type ModelBudgetLedger,
  type ModelBudgetReservationInput,
  type ModelBudgetReservationRecord,
  type ModelBudgetReservationStatus,
  type ModelBudgetWorkspaceSummary,
} from '../../ports/model-provider';
import type { PostgresService } from '../postgres/postgres.service';

interface ReservationRow {
  readonly id: string;
  readonly workspace_id: string;
  readonly correlation_id: string;
  readonly status: ModelBudgetReservationStatus;
  readonly reserved_micro_usd: string | number;
  readonly observed_micro_usd: string | number | null;
  readonly usage_date: string | Date;
  readonly lease_expires_at: string | Date;
}

interface AggregateRow {
  readonly settled_micro_usd: string | number;
  readonly active_reserved_micro_usd: string | number;
  readonly ambiguous_micro_usd: string | number;
  readonly active_in_flight_count: string | number;
  readonly settled_calls_count?: string | number;
  readonly settled_prompt_tokens?: string | number;
  readonly settled_completion_tokens?: string | number;
}

function toUsageDate(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

function formatIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function formatDateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/**
 * Durable PostgreSQL AI model budget reservation & settlement ledger (AIA-02 / AIP-02 / GR02-G-02).
 *
 * Uses a workspace-scoped transaction advisory lock so concurrent workers racing the final
 * daily spend cap or in-flight concurrency ceiling serialize cleanly with zero oversubscription.
 */
export class PgModelBudgetLedger implements ModelBudgetLedger {
  constructor(private readonly db: PostgresService) {}

  async reserve(input: ModelBudgetReservationInput): Promise<ModelBudgetReservationRecord> {
    const usageDate = toUsageDate(input.nowIso);
    const leaseExpiresAt = new Date(Date.parse(input.nowIso) + Math.max(1_000, input.leaseTtlMs)).toISOString();

    return this.db.withTransaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
        'ai_model_budget_ledger',
        input.workspaceId,
      ]);

      // Idempotent replay on identical (workspaceId, correlationId)
      const existing = await tx.query<ReservationRow>(
        `SELECT id, workspace_id, correlation_id, status, reserved_micro_usd,
                observed_micro_usd, usage_date, lease_expires_at
           FROM ai_model_budget_reservation
          WHERE workspace_id = $1 AND correlation_id = $2
          LIMIT 1`,
        [input.workspaceId, input.correlationId],
      );
      if (existing.rows[0]) {
        const row = existing.rows[0];
        return Object.freeze({
          reservationId: String(row.id),
          workspaceId: String(row.workspace_id),
          correlationId: String(row.correlation_id),
          status: row.status,
          reservedMicroUsd: Number(row.reserved_micro_usd),
          observedMicroUsd: row.observed_micro_usd === null ? null : Number(row.observed_micro_usd),
          usageDate: formatDateOnly(row.usage_date),
          leaseExpiresAt: formatIso(row.lease_expires_at),
          replayed: true,
        });
      }

      const aggRes = await tx.query<AggregateRow>(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'settled' THEN COALESCE(observed_micro_usd, reserved_micro_usd) ELSE 0 END), 0)::bigint AS settled_micro_usd,
           COALESCE(SUM(CASE WHEN status = 'reserved' AND lease_expires_at > $3::timestamptz THEN reserved_micro_usd ELSE 0 END), 0)::bigint AS active_reserved_micro_usd,
           COALESCE(SUM(CASE WHEN status = 'ambiguous' THEN reserved_micro_usd ELSE 0 END), 0)::bigint AS ambiguous_micro_usd,
           COALESCE(COUNT(*) FILTER (WHERE status = 'reserved' AND lease_expires_at > $3::timestamptz), 0)::int AS active_in_flight_count
         FROM ai_model_budget_reservation
        WHERE workspace_id = $1
          AND usage_date = $2::date`,
        [input.workspaceId, usageDate, input.nowIso],
      );
      const agg = aggRes.rows[0];
      const committedMicroUsd =
        Number(agg.settled_micro_usd) +
        Number(agg.active_reserved_micro_usd) +
        Number(agg.ambiguous_micro_usd);
      const activeInFlight = Number(agg.active_in_flight_count);

      if (activeInFlight >= input.maxConcurrentInFlight) {
        throw new ModelProviderError(
          'BUDGET_EXCEEDED',
          429,
          `Workspace concurrent model request cap reached (${input.maxConcurrentInFlight} in-flight across workers)`,
        );
      }
      if (committedMicroUsd + input.reservedMicroUsd > input.dailyCapMicroUsd) {
        throw new ModelProviderError(
          'BUDGET_EXCEEDED',
          429,
          'Workspace daily durable AI budget cap exceeded (blocked before provider call)',
        );
      }

      const reservationId = randomUUID();
      await tx.query(
        `INSERT INTO ai_model_budget_reservation (
           id, workspace_id, actor_user_id, correlation_id, purpose, provider_id, model_id,
           status, reserved_micro_usd, usage_date, lease_expires_at, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'reserved', $8, $9::date, $10::timestamptz, $11::timestamptz)`,
        [
          reservationId,
          input.workspaceId,
          input.actorUserId,
          input.correlationId,
          input.purpose,
          input.providerId,
          input.modelId,
          input.reservedMicroUsd,
          usageDate,
          leaseExpiresAt,
          input.nowIso,
        ],
      );

      return Object.freeze({
        reservationId,
        workspaceId: input.workspaceId,
        correlationId: input.correlationId,
        status: 'reserved' as const,
        reservedMicroUsd: input.reservedMicroUsd,
        observedMicroUsd: null,
        usageDate,
        leaseExpiresAt,
        replayed: false,
      });
    });
  }

  async settle(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly observedMicroUsd: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly settledAtIso: string;
  }): Promise<void> {
    await this.db.query(
      `UPDATE ai_model_budget_reservation
          SET status = 'settled',
              observed_micro_usd = $3,
              prompt_tokens = $4,
              completion_tokens = $5,
              settled_at = $6::timestamptz
        WHERE workspace_id = $1
          AND correlation_id = $2
          AND status IN ('reserved', 'ambiguous')`,
      [
        input.workspaceId,
        input.correlationId,
        Math.max(0, Math.floor(input.observedMicroUsd)),
        Math.max(0, Math.floor(input.promptTokens)),
        Math.max(0, Math.floor(input.completionTokens)),
        input.settledAtIso,
      ],
    );
  }

  async release(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly reasonCode: string;
    readonly settledAtIso: string;
  }): Promise<void> {
    await this.db.query(
      `UPDATE ai_model_budget_reservation
          SET status = 'released',
              reason_code = $3,
              settled_at = $4::timestamptz
        WHERE workspace_id = $1
          AND correlation_id = $2
          AND status = 'reserved'`,
      [input.workspaceId, input.correlationId, input.reasonCode.slice(0, 128), input.settledAtIso],
    );
  }

  async markAmbiguous(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly reasonCode: string;
    readonly settledAtIso: string;
  }): Promise<void> {
    await this.db.query(
      `UPDATE ai_model_budget_reservation
          SET status = 'ambiguous',
              reason_code = $3,
              settled_at = $4::timestamptz
        WHERE workspace_id = $1
          AND correlation_id = $2
          AND status = 'reserved'`,
      [input.workspaceId, input.correlationId, input.reasonCode.slice(0, 128), input.settledAtIso],
    );
  }

  async getWorkspaceSummary(workspaceId: string, nowIso: string): Promise<ModelBudgetWorkspaceSummary> {
    const usageDate = toUsageDate(nowIso);
    const [res, byUserRes, byPurposeRes] = await Promise.all([
      this.db.query<AggregateRow>(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'settled' THEN COALESCE(observed_micro_usd, reserved_micro_usd) ELSE 0 END), 0)::bigint AS settled_micro_usd,
           COALESCE(SUM(CASE WHEN status = 'reserved' AND lease_expires_at > $3::timestamptz THEN reserved_micro_usd ELSE 0 END), 0)::bigint AS active_reserved_micro_usd,
           COALESCE(SUM(CASE WHEN status = 'ambiguous' THEN reserved_micro_usd ELSE 0 END), 0)::bigint AS ambiguous_micro_usd,
           COALESCE(COUNT(*) FILTER (WHERE status = 'reserved' AND lease_expires_at > $3::timestamptz), 0)::int AS active_in_flight_count,
           COALESCE(COUNT(*) FILTER (WHERE status = 'settled'), 0)::int AS settled_calls_count,
           COALESCE(SUM(CASE WHEN status = 'settled' THEN COALESCE(prompt_tokens, 0) ELSE 0 END), 0)::bigint AS settled_prompt_tokens,
           COALESCE(SUM(CASE WHEN status = 'settled' THEN COALESCE(completion_tokens, 0) ELSE 0 END), 0)::bigint AS settled_completion_tokens
         FROM ai_model_budget_reservation
        WHERE workspace_id = $1
          AND usage_date = $2::date`,
        [workspaceId, usageDate, nowIso],
      ),
      this.db.query<{ key: string; calls: string; micro: string; pt: string; ct: string }>(
        `SELECT actor_user_id AS key, COUNT(*)::int AS calls,
                COALESCE(SUM(COALESCE(observed_micro_usd, reserved_micro_usd)), 0)::bigint AS micro,
                COALESCE(SUM(COALESCE(prompt_tokens, 0)), 0)::bigint AS pt,
                COALESCE(SUM(COALESCE(completion_tokens, 0)), 0)::bigint AS ct
           FROM ai_model_budget_reservation
          WHERE workspace_id = $1 AND usage_date = $2::date AND status = 'settled'
          GROUP BY actor_user_id ORDER BY micro DESC, calls DESC LIMIT 10`,
        [workspaceId, usageDate],
      ).catch(() => ({ rows: [] })),
      this.db.query<{ key: string; calls: string; micro: string; pt: string; ct: string }>(
        `SELECT purpose AS key, COUNT(*)::int AS calls,
                COALESCE(SUM(COALESCE(observed_micro_usd, reserved_micro_usd)), 0)::bigint AS micro,
                COALESCE(SUM(COALESCE(prompt_tokens, 0)), 0)::bigint AS pt,
                COALESCE(SUM(COALESCE(completion_tokens, 0)), 0)::bigint AS ct
           FROM ai_model_budget_reservation
          WHERE workspace_id = $1 AND usage_date = $2::date AND status = 'settled'
          GROUP BY purpose ORDER BY micro DESC, calls DESC LIMIT 10`,
        [workspaceId, usageDate],
      ).catch(() => ({ rows: [] })),
    ]);
    const row = res.rows[0];
    const mapRows = (rows: ReadonlyArray<{ key: string; calls: string; micro: string; pt: string; ct: string }>) =>
      Object.freeze(rows.map((r) => Object.freeze({
        key: String(r.key), settledCallsCount: Number(r.calls), settledMicroUsd: Number(r.micro),
        settledPromptTokens: Number(r.pt), settledCompletionTokens: Number(r.ct),
      })));
    return Object.freeze({
      workspaceId,
      usageDate,
      settledMicroUsd: Number(row.settled_micro_usd),
      activeReservedMicroUsd: Number(row.active_reserved_micro_usd),
      ambiguousMicroUsd: Number(row.ambiguous_micro_usd),
      activeInFlightCount: Number(row.active_in_flight_count),
      settledCallsCount: Number(row.settled_calls_count ?? 0),
      settledPromptTokens: Number(row.settled_prompt_tokens ?? 0),
      settledCompletionTokens: Number(row.settled_completion_tokens ?? 0),
      byUser: mapRows(byUserRes.rows),
      byPurpose: mapRows(byPurposeRes.rows),
    });
  }
}

interface MemReservation {
  readonly reservationId: string;
  readonly workspaceId: string;
  readonly correlationId: string;
  status: ModelBudgetReservationStatus;
  readonly reservedMicroUsd: number;
  observedMicroUsd: number | null;
  promptTokens: number;
  completionTokens: number;
  readonly usageDate: string;
  readonly leaseExpiresAt: string;
}

/**
 * In-memory durable-compatible budget ledger for unit tests and DB-less local development.
 */
export class InMemoryModelBudgetLedger implements ModelBudgetLedger {
  private readonly records = new Map<string, MemReservation>();

  private key(workspaceId: string, correlationId: string): string {
    return `${workspaceId}\u0000${correlationId}`;
  }

  async reserve(input: ModelBudgetReservationInput): Promise<ModelBudgetReservationRecord> {
    const k = this.key(input.workspaceId, input.correlationId);
    const existing = this.records.get(k);
    if (existing) {
      return Object.freeze({
        reservationId: existing.reservationId,
        workspaceId: existing.workspaceId,
        correlationId: existing.correlationId,
        status: existing.status,
        reservedMicroUsd: existing.reservedMicroUsd,
        observedMicroUsd: existing.observedMicroUsd,
        usageDate: existing.usageDate,
        leaseExpiresAt: existing.leaseExpiresAt,
        replayed: true,
      });
    }

    const summary = await this.getWorkspaceSummary(input.workspaceId, input.nowIso);
    if (summary.activeInFlightCount >= input.maxConcurrentInFlight) {
      throw new ModelProviderError('BUDGET_EXCEEDED', 429, 'Workspace concurrent model request cap reached');
    }
    const committed = summary.settledMicroUsd + summary.activeReservedMicroUsd + summary.ambiguousMicroUsd;
    if (committed + input.reservedMicroUsd > input.dailyCapMicroUsd) {
      throw new ModelProviderError('BUDGET_EXCEEDED', 429, 'Workspace daily AI budget cap exceeded');
    }

    const usageDate = toUsageDate(input.nowIso);
    const leaseExpiresAt = new Date(Date.parse(input.nowIso) + Math.max(1_000, input.leaseTtlMs)).toISOString();
    const entry: MemReservation = {
      reservationId: randomUUID(),
      workspaceId: input.workspaceId,
      correlationId: input.correlationId,
      status: 'reserved',
      reservedMicroUsd: input.reservedMicroUsd,
      observedMicroUsd: null,
      promptTokens: 0,
      completionTokens: 0,
      usageDate,
      leaseExpiresAt,
    };
    this.records.set(k, entry);
    return Object.freeze({ ...entry, replayed: false });
  }

  async settle(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly observedMicroUsd: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly settledAtIso: string;
  }): Promise<void> {
    const entry = this.records.get(this.key(input.workspaceId, input.correlationId));
    if (entry && (entry.status === 'reserved' || entry.status === 'ambiguous')) {
      entry.status = 'settled';
      entry.observedMicroUsd = Math.max(0, Math.floor(input.observedMicroUsd));
      entry.promptTokens = Math.max(0, Math.floor(input.promptTokens));
      entry.completionTokens = Math.max(0, Math.floor(input.completionTokens));
    }
  }

  async release(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly reasonCode: string;
    readonly settledAtIso: string;
  }): Promise<void> {
    const entry = this.records.get(this.key(input.workspaceId, input.correlationId));
    if (entry && entry.status === 'reserved') {
      entry.status = 'released';
    }
  }

  async markAmbiguous(input: {
    readonly workspaceId: string;
    readonly correlationId: string;
    readonly reasonCode: string;
    readonly settledAtIso: string;
  }): Promise<void> {
    const entry = this.records.get(this.key(input.workspaceId, input.correlationId));
    if (entry && entry.status === 'reserved') {
      entry.status = 'ambiguous';
    }
  }

  async getWorkspaceSummary(workspaceId: string, nowIso: string): Promise<ModelBudgetWorkspaceSummary> {
    const usageDate = toUsageDate(nowIso);
    const nowMs = Date.parse(nowIso);
    let settledMicroUsd = 0;
    let activeReservedMicroUsd = 0;
    let ambiguousMicroUsd = 0;
    let activeInFlightCount = 0;
    let settledCallsCount = 0;
    let settledPromptTokens = 0;
    let settledCompletionTokens = 0;

    for (const rec of this.records.values()) {
      if (rec.workspaceId !== workspaceId || rec.usageDate !== usageDate) continue;
      if (rec.status === 'settled') {
        settledMicroUsd += rec.observedMicroUsd ?? rec.reservedMicroUsd;
        settledCallsCount += 1;
        settledPromptTokens += rec.promptTokens;
        settledCompletionTokens += rec.completionTokens;
      } else if (rec.status === 'ambiguous') {
        ambiguousMicroUsd += rec.reservedMicroUsd;
      } else if (rec.status === 'reserved' && Date.parse(rec.leaseExpiresAt) > nowMs) {
        activeReservedMicroUsd += rec.reservedMicroUsd;
        activeInFlightCount += 1;
      }
    }

    return Object.freeze({
      workspaceId,
      usageDate,
      settledMicroUsd,
      activeReservedMicroUsd,
      ambiguousMicroUsd,
      activeInFlightCount,
      settledCallsCount,
      settledPromptTokens,
      settledCompletionTokens,
    });
  }
}
