import type { AuthContext } from '../../ports/auth';
import {
  DurableAgentRuntimeError,
  type AgentActionProposalRecord,
  type AgentRunRecord,
  type AgentStepRecord,
  type DurableAgentId,
  type DurableAgentRuntimeStore,
} from '../../ports/durable-agent-runtime';
import { MANAGER_ROLES, withExecutionSupport } from './durable-agent-runtime.helpers';
import {
  aggregateScopedAdsMetrics,
  deduplicateAdsRowsByGrain,
  type ScopedAdsObservationRow,
  type ScopedAdsSummaryResult,
} from './marketing-scoped-metrics';

export interface MarketingAdsRowSummary {
  readonly provider: string;
  readonly accountId: string;
  readonly entityId: string;
  readonly entityName: string | null;
  readonly currency: string;
  readonly completeness: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly spend: number | null;
  readonly impressions: number | null;
  readonly clicks: number | null;
  readonly leads: number | null;
}

export interface MarketingAdsReaderPort {
  listRecentObservations(workspaceId: string, limit?: number): Promise<readonly MarketingAdsRowSummary[]>;
}

export interface MarketingIntelligenceAgentDeps {
  readonly store: DurableAgentRuntimeStore;
  readonly adsReader: MarketingAdsReaderPort;
  readonly gateway?: { readonly isEmergencyDisabled: (workspaceId: string) => boolean };
  readonly automation?: { readonly isKillSwitchActive?: (workspaceId: string) => Promise<boolean> };
  readonly pauseCheck?: (workspaceId: string, agentId: DurableAgentId) => Promise<boolean>;
  readonly clock?: () => Date;
}

export interface MarketingCurrencyBucket {
  readonly provider: string;
  readonly currency: string;
  readonly campaignsCount: number;
  readonly totalSpend: number | null;
  readonly totalImpressions: number | null;
  readonly totalClicks: number | null;
  readonly weightedCtrPct: number | null;
  readonly incompleteRowsCount: number;
}

export interface MarketingIntelligenceRunResult {
  readonly run: AgentRunRecord;
  readonly steps: readonly AgentStepRecord[];
  readonly summary: string;
  readonly bucketsByProviderCurrency: readonly MarketingCurrencyBucket[];
  readonly proposals: readonly AgentActionProposalRecord[];
  readonly coverage?: ScopedAdsSummaryResult['coverage'];
  readonly hypotheses?: ScopedAdsSummaryResult['hypotheses'];
  readonly generationMode: 'DETERMINISTIC_RULES';
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
  readonly externalPlatformMutated: false;
  readonly causalAttributionClaimed: false;
}

export interface StaleRunsRecoveryResult {
  readonly recoveredRunIds: readonly string[];
  readonly scannedCount: number;
}

const ALL_DURABLE_AGENTS: readonly DurableAgentId[] = Object.freeze([
  'AG-03_MANAGER_OPS_COPILOT',
  'AG-04_CUSTOMER_INTELLIGENCE',
  'AG-05_MARKETING_INTELLIGENCE',
  'AG-06_SALES_FOLLOWUP_AGENT',
  'AG-09_KNOWLEDGE_STEWARD',
]);

function requireManager(actor: AuthContext | null): AuthContext {
  if (!actor || !actor.workspaceId?.trim() || !actor.userId?.trim()) {
    throw new DurableAgentRuntimeError('UNAUTHORIZED', 401, 'Authenticated session required');
  }
  if (actor.isDemo || !MANAGER_ROLES.has(actor.role)) {
    throw new DurableAgentRuntimeError('FORBIDDEN', 403, 'Marketing intelligence agent requires admin or manager role');
  }
  return actor;
}

/**
 * W08-03 / W08-04 Marketing Intelligence & Optimization Agent (`AG-05_MARKETING_INTELLIGENCE`)
 * plus durable interrupted-run recovery across all workforce agents.
 *
 * Guardrails:
 * - Strictly separates metrics by `(provider, currency)` — NEVER sums across currencies (I-08).
 * - NEVER fabricates verified revenue, ROAS, or causal claims from platform ad metrics (ADR-008).
 * - NEVER writes back to Meta/TikTok/Google Ads — emits human-reviewable proposals only (I-03).
 */
export class MarketingIntelligenceAgentService {
  private readonly clock: () => Date;

  constructor(private readonly deps: MarketingIntelligenceAgentDeps) {
    this.clock = deps.clock ?? (() => new Date());
  }

  private async assertNotKillSwitched(workspaceId: string): Promise<void> {
    if (this.deps.gateway?.isEmergencyDisabled(workspaceId)) {
      throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'Workspace AI emergency pause is active');
    }
    if (this.deps.automation?.isKillSwitchActive && (await this.deps.automation.isKillSwitchActive(workspaceId))) {
      throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'Workspace automation kill-switch is active');
    }
    if (this.deps.pauseCheck && (await this.deps.pauseCheck(workspaceId, 'AG-05_MARKETING_INTELLIGENCE'))) {
      throw new DurableAgentRuntimeError('KILL_SWITCH_ACTIVE', 409, 'AG-05 Marketing Intelligence agent is currently paused');
    }
  }

  async runMarketingIntelligence(
    actor: AuthContext | null,
    options?: { readonly limit?: number; readonly triggerKey?: string; readonly idempotencyKey?: string; readonly provider?: string },
  ): Promise<MarketingIntelligenceRunResult> {
    const ctx = requireManager(actor);
    await this.assertNotKillSwitched(ctx.workspaceId);
    const limit = Math.max(1, Math.min(5000, Math.floor(options?.limit ?? 500)));
    const triggerKey = typeof options?.triggerKey === 'string' ? options.triggerKey.trim().slice(0, 160) : '';
    const idempotencyKey = typeof options?.idempotencyKey === 'string' ? options.idempotencyKey.trim().slice(0, 160) : '';
    const providerRaw = typeof options?.provider === 'string' ? options.provider.trim().toLowerCase() : '';
    const providerFilter = ['meta-ads', 'tiktok-ads', 'google-ads'].includes(providerRaw) ? providerRaw : undefined;

    const run = await this.deps.store.createRun({
      workspaceId: ctx.workspaceId,
      agentId: 'AG-05_MARKETING_INTELLIGENCE',
      agentVersion: '1.0',
      triggerKind: idempotencyKey ? 'scheduled_preview' : 'manual',
      generationMode: 'DETERMINISTIC_RULES',
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      inputSummary: { limit, ...(triggerKey ? { triggerKey } : {}), ...(idempotencyKey ? { idempotencyKey } : {}), ...(providerFilter ? { provider: providerFilter } : {}) },
      budgetTokensMax: 0,
      timeoutMs: 15_000,
    });

    const steps: AgentStepRecord[] = [];
    const startedMs = this.clock().getTime();
    try {
      const allRows = await this.deps.adsReader.listRecentObservations(ctx.workspaceId, limit);
      const rows = providerFilter ? allRows.filter((r) => r.provider === providerFilter) : allRows;
      steps.push(await this.deps.store.appendStep({
        workspaceId: ctx.workspaceId,
        runId: run.id,
        stepIndex: 1,
        stepKind: 'tool_call',
        toolId: 'ads.read_campaign_summary',
        status: 'completed',
        provenanceJson: { observationsLoaded: rows.length, ...(providerFilter ? { provider: providerFilter } : {}), authoritative: true },
        durationMs: Math.max(0, this.clock().getTime() - startedMs),
      }));

      // GR-M01 (QA P2-1): Deduplicate daily-vs-rolling overlap, enforce matched-validity pairs,
      // and separate observed facts from diagnostic hypotheses with explicit coverage disclosure.
      const scopedRows: ScopedAdsObservationRow[] = rows.map((r) => ({ ...r, dataOrigin: 'live' }));
      const scopedSummary = aggregateScopedAdsMetrics(scopedRows, {
        totalAvailableRows: rows.length,
        truncated: rows.length >= limit,
      });
      const deduped = deduplicateAdsRowsByGrain(scopedRows);
      const bucketMap = new Map<string, {
        provider: string; currency: string; entities: Set<string>;
        spend: number; hasSpend: boolean; impressions: number; hasImpressions: boolean; clicks: number; hasClicks: boolean;
        matchedCtrImp: number; matchedCtrClk: number; incomplete: number;
      }>();
      const anomalyRows: MarketingAdsRowSummary[] = [];

      for (const row of deduped.effectiveRows) {
        const cur = (row.currency || 'UNKNOWN').toUpperCase();
        const key = `${row.provider}:${cur}`;
        const acc = bucketMap.get(key) ?? {
          provider: row.provider, currency: cur, entities: new Set<string>(),
          spend: 0, hasSpend: false, impressions: 0, hasImpressions: false, clicks: 0, hasClicks: false,
          matchedCtrImp: 0, matchedCtrClk: 0, incomplete: 0,
        };
        acc.entities.add(row.entityId);
        if (typeof row.spend === 'number' && Number.isFinite(row.spend)) { acc.spend += row.spend; acc.hasSpend = true; }
        if (typeof row.impressions === 'number' && Number.isFinite(row.impressions)) { acc.impressions += row.impressions; acc.hasImpressions = true; }
        if (typeof row.clicks === 'number' && Number.isFinite(row.clicks)) { acc.clicks += row.clicks; acc.hasClicks = true; }
        if (typeof row.impressions === 'number' && Number.isFinite(row.impressions) && row.impressions > 0 && typeof row.clicks === 'number' && Number.isFinite(row.clicks)) {
          acc.matchedCtrImp += row.impressions;
          acc.matchedCtrClk += row.clicks;
        }
        if (row.completeness !== 'complete') acc.incomplete += 1;
        bucketMap.set(key, acc);

        const ctrPct = row.impressions && row.impressions >= 1_000 && row.clicks !== null
          ? (row.clicks / row.impressions) * 100
          : null;
        if ((ctrPct !== null && ctrPct < 0.8) || (row.spend !== null && row.spend > 0 && row.clicks === 0) || row.completeness !== 'complete') {
          anomalyRows.push(row);
        }
      }

      const buckets: MarketingCurrencyBucket[] = [...bucketMap.values()]
        .sort((a, b) => a.provider.localeCompare(b.provider) || a.currency.localeCompare(b.currency))
        .map((b) => Object.freeze({
          provider: b.provider,
          currency: b.currency,
          campaignsCount: b.entities.size,
          totalSpend: b.hasSpend ? Number(b.spend.toFixed(4)) : null,
          totalImpressions: b.hasImpressions ? b.impressions : null,
          totalClicks: b.hasClicks ? b.clicks : null,
          weightedCtrPct: b.matchedCtrImp > 0 ? Number(((b.matchedCtrClk / b.matchedCtrImp) * 100).toFixed(4)) : null,
          incompleteRowsCount: b.incomplete,
        }));

      const proposals: AgentActionProposalRecord[] = [];
      for (const row of anomalyRows.slice(0, 5)) {
        const reasonKind = row.completeness !== 'complete' ? 'INCOMPLETE_DATA_RECONCILIATION' : 'CTR_FATIGUE_OR_ZERO_CLICK_REVIEW';
        const label = row.entityName?.trim() || row.entityId;
        const upserted = await this.deps.store.upsertProposal({
          workspaceId: ctx.workspaceId,
          runId: run.id,
          agentId: 'AG-05_MARKETING_INTELLIGENCE',
          templateId: 'AG-05',
          proposalKind: 'handoff_review',
          targetEntityType: 'workspace',
          targetEntityId: `${row.provider}:${row.accountId}:${row.entityId}`.slice(0, 128),
          title: `[AG-05] Rà soát hiệu suất ${row.provider} — ${label}`.slice(0, 240),
          rationale: `Phát hiện tín hiệu ${reasonKind} trong kỳ ${row.periodStart}..${row.periodEnd} (${row.currency}, completeness=${row.completeness}). Đề xuất rà soát thủ công — không tự thay đổi ngân sách hay trạng thái quảng cáo.`,
          payloadJson: {
            provider: row.provider, accountId: row.accountId, entityId: row.entityId,
            currency: row.currency, completeness: row.completeness, reasonKind,
            spend: row.spend, impressions: row.impressions, clicks: row.clicks,
            externalPlatformMutated: false, causalAttributionClaimed: false,
          },
          idempotencyKey: `ag05:${row.provider}:${row.entityId}:${row.periodEnd}:${reasonKind}`.slice(0, 160),
          createdBy: ctx.userId,
        });
        proposals.push(withExecutionSupport(upserted.proposal));
      }

      if (proposals.length > 0) {
        steps.push(await this.deps.store.appendStep({
          workspaceId: ctx.workspaceId,
          runId: run.id,
          stepIndex: steps.length + 1,
          stepKind: 'proposal_emit',
          toolId: 'ads.propose_optimization',
          status: 'completed',
          provenanceJson: { proposalsEmitted: proposals.length, externalPlatformMutated: false },
          durationMs: 0,
        }));
      }

      const summary = buckets.length === 0
        ? 'Chưa có dữ liệu quảng cáo hợp lệ trong không gian làm việc (UNKNOWN).'
        : `Phân tích ${rows.length} dòng báo cáo quảng cáo (phạm vi: ${scopedSummary.coverage.mode}, loại trùng lặp: ${scopedSummary.coverage.deduplicatedOverlapRows}) trên ${buckets.length} nhóm (nền tảng × tiền tệ), ghi nhận ${scopedSummary.hypotheses.length} giả thuyết chẩn đoán và phát hành ${proposals.length} đề xuất rà soát thủ công (không tự ghi nền tảng ngoài, không suy diễn doanh thu).`;

      const completed = await this.deps.store.completeRun({
        workspaceId: ctx.workspaceId,
        runId: run.id,
        status: 'completed',
        outputJson: {
          summary,
          buckets,
          coverage: scopedSummary.coverage,
          hypothesesCount: scopedSummary.hypotheses.length,
          proposalIds: proposals.map((p) => p.id),
          externalPlatformMutated: false,
          causalAttributionClaimed: false,
        },
        toolsInvoked: ['ads.read_campaign_summary'],
        stepCount: steps.length,
        errorCode: null,
      });

      return Object.freeze({
        run: completed,
        steps: Object.freeze(steps),
        summary,
        bucketsByProviderCurrency: Object.freeze(buckets),
        proposals: Object.freeze(proposals),
        coverage: scopedSummary.coverage,
        hypotheses: scopedSummary.hypotheses,
        generationMode: 'DETERMINISTIC_RULES' as const,
        autoSendForbidden: true as const,
        commercialStateMutated: false as const,
        externalPlatformMutated: false as const,
        causalAttributionClaimed: false as const,
      });
    } catch (error) {
      const code = error instanceof DurableAgentRuntimeError ? error.code : 'AG05_RUN_FAILED';
      await this.deps.store.completeRun({
        workspaceId: ctx.workspaceId,
        runId: run.id,
        status: 'failed',
        outputJson: null,
        toolsInvoked: ['ads.read_campaign_summary'],
        stepCount: steps.length,
        errorCode: code,
      });
      throw error;
    }
  }

  /** W08-04: Recovers stale/interrupted durable agent runs stuck in `queued`/`running` after restart. */
  async recoverInterruptedAgentRuns(
    actor: AuthContext | null,
    options?: { readonly staleAfterMs?: number },
  ): Promise<StaleRunsRecoveryResult> {
    const ctx = requireManager(actor);
    const staleAfterMs = Math.max(0, Math.floor(options?.staleAfterMs ?? 60_000));
    const cutoffMs = this.clock().getTime() - staleAfterMs;
    const recoveredRunIds: string[] = [];
    let scannedCount = 0;

    for (const agentId of ALL_DURABLE_AGENTS) {
      const runs = await this.deps.store.listRuns(ctx.workspaceId, { agentId, limit: 100 });
      for (const run of runs) {
        scannedCount += 1;
        if (run.status !== 'running' && run.status !== 'queued') continue;
        const startedMs = Date.parse(run.startedAt);
        if (staleAfterMs > 0 && Number.isFinite(startedMs) && startedMs > cutoffMs) continue;
        const detail = await this.deps.store.getRun(ctx.workspaceId, run.id);
        const nextStepIndex = (detail?.steps.length ?? 0) + 1;
        await this.deps.store.appendStep({
          workspaceId: ctx.workspaceId,
          runId: run.id,
          stepIndex: nextStepIndex,
          stepKind: 'fallback',
          toolId: 'agent_runtime.recover_interrupted',
          status: 'failed',
          provenanceJson: { reason: 'INTERRUPTED_RUN_RECOVERED', recoveredBy: ctx.userId, staleAfterMs },
          durationMs: 0,
        });
        await this.deps.store.completeRun({
          workspaceId: ctx.workspaceId,
          runId: run.id,
          status: 'failed',
          outputJson: { recoveredBy: ctx.userId, reason: 'INTERRUPTED_RUN_RECOVERED' },
          toolsInvoked: run.toolsInvoked,
          stepCount: nextStepIndex,
          errorCode: 'INTERRUPTED_RUN_RECOVERED',
        });
        recoveredRunIds.push(run.id);
      }
    }
    return Object.freeze({ recoveredRunIds: Object.freeze(recoveredRunIds), scannedCount });
  }
}
