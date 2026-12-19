import { Body, Controller, Get, Header, Headers, HttpException, Inject, Optional, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import {
  DurableAdaptiveError,
  type DurableAdaptiveRoute,
} from '../ports/adaptive-acquisition';
import {
  ADAPTIVE_ACQUISITION_STORE,
  ADAPTIVE_CONNECTOR_DISPATCHER,
  ADAPTIVE_GOVERNANCE_STORE,
  ADAPTIVE_RECONCILER_STORE,
  ADAPTIVE_RUNTIME_EXTENSIONS,
  type AdaptiveAcquisitionStorePort,
  type AdaptiveConnectorDispatcherPort,
  type AdaptiveConnectorDispatchInput,
  type AdaptiveGovernanceStorePort,
  type AdaptiveRuntimeExtensionsPort,
  type CrossRouteReconcilerPort,
} from '../ports/adaptive-runtime-ports';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * AG-01 / AG-04 / AG-06 Real NestJS Controller for Durable Adaptive Acquisition.
 * Replaces static frontend defaults with real PostgreSQL-backed workspace routes, jobs,
 * fail-closed grants, kill switch, and durable repair proposals with independent approval & synthetic dispatch.
 */
@Controller('integrations/adaptive')
export class AdaptiveAcquisitionController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(ADAPTIVE_ACQUISITION_STORE) private readonly acquisition: AdaptiveAcquisitionStorePort,
    @Inject(ADAPTIVE_GOVERNANCE_STORE) private readonly governance: AdaptiveGovernanceStorePort,
    @Inject(ADAPTIVE_RECONCILER_STORE) private readonly reconciler: CrossRouteReconcilerPort,
    @Inject(ADAPTIVE_CONNECTOR_DISPATCHER) private readonly dispatcher: AdaptiveConnectorDispatcherPort,
    @Optional() @Inject(ADAPTIVE_RUNTIME_EXTENSIONS) private readonly extensions?: AdaptiveRuntimeExtensionsPort,
  ) {}

  private resolveAuth(headers: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    return ctx;
  }

  private mapError(err: unknown): never {
    if (err instanceof HttpException) throw err;
    if (err instanceof DurableAdaptiveError) throw new HttpException({ code: err.code, message: err.message }, err.status);
    throw new HttpException({ code: 'ADAPTIVE_ACQUISITION_ERROR' }, 500);
  }

  @Get('routes')
  @Header('Cache-Control', 'no-store')
  async overview(@Headers() headers: Record<string, string | undefined>) {
    try {
      const ctx = this.resolveAuth(headers);
      const [routes, jobs, proposals, canonicalRecords] = await Promise.all([
        this.acquisition.listRoutes(ctx),
        this.acquisition.listJobs(ctx, 30),
        this.governance.listRepairProposals(ctx),
        this.reconciler.listCanonical ? this.reconciler.listCanonical(ctx) : Promise.resolve([]),
      ]);
      const visibleConflictsByProvider: Record<string, number> = {};
      let visibleConflictsCount = 0;
      for (const rec of canonicalRecords) {
        if (rec.hasVisibleConflict) {
          visibleConflictsCount += 1;
          const k = `${rec.provider}|${rec.objectType}`;
          visibleConflictsByProvider[k] = (visibleConflictsByProvider[k] ?? 0) + 1;
        }
      }
      return {
        workspaceId: ctx.workspaceId,
        routes,
        jobs,
        proposals,
        visibleConflictsCount,
        visibleConflictsByProvider,
        completeness: 'UNKNOWN',
      };
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('routes')
  @Header('Cache-Control', 'no-store')
  async upsertRoute(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: Omit<DurableAdaptiveRoute, 'workspaceId'>,
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      return await this.acquisition.upsertRoute(ctx, body);
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('proposals')
  @Header('Cache-Control', 'no-store')
  async createProposal(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: {
      readonly routeId: string;
      readonly provider: string;
      readonly objectType: string;
      readonly requestedScope?: Readonly<Record<string, unknown>>;
      readonly evidenceSummary: string;
      readonly riskLevel?: 'low' | 'medium' | 'high';
    },
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!body?.routeId || !body.provider || !body.objectType || !body.evidenceSummary) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      return await this.governance.createRepairProposal(ctx, {
        routeId: body.routeId,
        provider: body.provider,
        objectType: body.objectType,
        requestedScope: body.requestedScope ?? {},
        evidenceSummary: body.evidenceSummary,
        riskLevel: body.riskLevel ?? 'low',
      });
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('proposals/:proposalId/approve')
  @Header('Cache-Control', 'no-store')
  async approveProposal(
    @Headers() headers: Record<string, string | undefined>,
    @Param('proposalId') proposalId: string,
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!UUID_RE.test(proposalId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      return await this.governance.approveRepairProposal(ctx, proposalId);
    } catch (err) {
      this.mapError(err);
    }
  }

  /** Executes an approved proposal ONLY on the authorized offline synthetic engine (NEVER auto-calls live!). */
  @Post('proposals/:proposalId/dispatch-synthetic')
  @Header('Cache-Control', 'no-store')
  async dispatchSyntheticProposal(
    @Headers() headers: Record<string, string | undefined>,
    @Param('proposalId') proposalId: string,
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!UUID_RE.test(proposalId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const proposals = await this.governance.listRepairProposals(ctx);
      const proposal = proposals.find((p) => p.proposalId === proposalId);
      if (!proposal || proposal.status !== 'approved') {
        throw new HttpException({ code: 'PROPOSAL_NOT_APPROVED' }, 409);
      }
      const { job } = await this.acquisition.enqueueJob(ctx, {
        routeId: proposal.routeId,
        mode: 'reconciliation',
        requiredScopes: [],
        executionMode: 'offline_fixture',
        requestedBy: 'human_operator',
        partitionStart: typeof proposal.requestedScope.partitionStart === 'string' ? proposal.requestedScope.partitionStart : null,
        partitionEnd: typeof proposal.requestedScope.partitionEnd === 'string' ? proposal.requestedScope.partitionEnd : null,
        idempotencySalt: `proposal:${proposal.proposalId}`,
      });
      const leased = await this.acquisition.claimLease(ctx, job.jobId, 'composed-synthetic-worker', {
        executionMode: 'offline_fixture',
        requiredScopes: [],
      });
      const nowIso = new Date().toISOString();
      const routes = await this.acquisition.listRoutes(ctx);
      const route = routes.find((r) => r.routeId === proposal.routeId);
      const reconciled = await this.reconciler.ingest(ctx, {
        routeId: proposal.routeId,
        routeFamily: route?.routeFamily ?? 'official_rest_sdk_mcp',
        authorityPrecedence: route?.authorityPrecedence ?? 100,
        provider: (route?.provider ?? 'pancake'),
        accountOrResource: route?.accountOrResource ?? proposal.routeId,
        objectType: (route?.objectType ?? 'conversation_message'),
        nativeKey: `synthetic-control-plane:${proposal.proposalId}`,
        partitionDay: nowIso.slice(0, 10),
        occurredAt: nowIso,
        sourceVersion: '1',
        lifecycleAction: 'upsert',
        fields: {
          syntheticControlPlaneOnly: true,
          operationalCoverageMutated: false,
          proposalId: proposal.proposalId,
          executionMode: 'offline_fixture',
        },
      });
      const completedJob = await this.acquisition.advanceCheckpoint(ctx, {
        jobId: leased.jobId,
        workerId: 'composed-synthetic-worker',
        fencingToken: leased.fencingToken,
        cursor: `synthetic-control-plane:${reconciled.receiptId}`,
        nextStatus: 'completed',
        executionReceipt: {
          receiptId: reconciled.receiptId,
          canonicalKey: reconciled.record.canonicalKey,
          syntheticControlPlaneOnly: true,
          operationalCoverageMutated: false,
          recordsAcquired: 0,
          recordsPersisted: 1,
        },
      });
      const updatedProposal = await this.governance.markProposalDispatched(ctx, proposal.proposalId, completedJob.jobId, {
        receiptId: reconciled.receiptId,
        canonicalKey: reconciled.record.canonicalKey,
        conflictsCount: reconciled.record.conflicts.length,
        executionMode: 'offline_fixture',
        syntheticControlPlaneOnly: true,
        operationalCoverageMutated: false,
      });
      return {
        proposal: updatedProposal,
        job: completedJob,
        reconciled: reconciled.record,
        syntheticControlPlaneOnly: true,
        operationalCoverageMutated: false,
        gapStatus: 'REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS' as const,
        dataGapResolved: false,
      };
    } catch (err) {
      this.mapError(err);
    }
  }

  /**
   * W01-08 Verifies whether a dispatched repair proposal's missing records have actually arrived
   * and reconciled in durable storage (`DATA_GAP_RESOLVED`) vs remaining pending (`REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS`).
   */
  @Post('proposals/:proposalId/verify-gap-resolution')
  @Header('Cache-Control', 'no-store')
  async verifyGapResolution(
    @Headers() headers: Record<string, string | undefined>,
    @Param('proposalId') proposalId: string,
    @Body() body: { readonly expectedCanonicalKeys?: readonly string[] },
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!UUID_RE.test(proposalId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const proposals = await this.governance.listRepairProposals(ctx);
      const proposal = proposals.find((p) => p.proposalId === proposalId);
      if (!proposal) throw new HttpException({ code: 'PROPOSAL_NOT_FOUND' }, 404);
      if (proposal.status !== 'dispatched' && proposal.status !== 'completed') {
        throw new HttpException({ code: 'PROPOSAL_NOT_DISPATCHED' }, 409);
      }
      const expectedKeys = [...new Set(
        (Array.isArray(body?.expectedCanonicalKeys) ? body.expectedCanonicalKeys : [])
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          .map((k) => k.trim()),
      )];
      const routes = await this.acquisition.listRoutes(ctx);
      const route = routes.find((r) => r.routeId === proposal.routeId);
      const requiredPrefix = route
        ? `${proposal.provider}|${proposal.objectType}|${route.accountOrResource}|`
        : `${proposal.provider}|${proposal.objectType}|`;
      if (expectedKeys.some((k) => !k.startsWith(requiredPrefix))) {
        throw new HttpException({ code: 'KEY_SCOPE_MISMATCH', message: `All expected keys must match proposal scope prefix ${requiredPrefix}` }, 400);
      }
      if (expectedKeys.length === 0 || !this.reconciler.getRecord) {
        return {
          proposalId,
          gapStatus: 'REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS' as const,
          dataGapResolved: false,
          verifiedCount: 0,
          missingKeys: expectedKeys,
        };
      }
      const missingKeys: string[] = [];
      let verifiedCount = 0;
      for (const key of expectedKeys) {
        const rec = await this.reconciler.getRecord(ctx, key);
        if (rec && rec.resolvedFields.syntheticControlPlaneOnly !== true) {
          verifiedCount += 1;
        } else {
          missingKeys.push(key);
        }
      }
      const resolved = missingKeys.length === 0 && verifiedCount === expectedKeys.length;
      if (resolved && proposal.dispatchedJobId) {
        await this.governance.markProposalDispatched(
          ctx,
          proposal.proposalId,
          proposal.dispatchedJobId,
          { ...(proposal.reconciliationSummary ?? {}), gapStatus: 'DATA_GAP_RESOLVED', verifiedCount, verifiedKeys: expectedKeys },
          'completed',
        );
      }
      return {
        proposalId,
        gapStatus: resolved ? ('DATA_GAP_RESOLVED' as const) : ('REPAIR_PROPOSAL_COMPLETED_AWAITING_MISSING_RECORDS' as const),
        dataGapResolved: resolved,
        verifiedCount,
        missingKeys,
      };
    } catch (err) {
      this.mapError(err);
    }
  }

  /** W02-17 Real HTTP server-side Pancake `current_count` calibration (<=3 metered GETs). */
  @Post('pancake/calibrate')
  @Header('Cache-Control', 'no-store')
  async calibratePancake(@Headers() headers: Record<string, string | undefined>, @Body() body: Record<string, unknown>) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!this.extensions) throw new HttpException({ code: 'EXTENSIONS_UNAVAILABLE' }, 503);
      return await this.extensions.runPancakeCalibration(ctx, body ?? {});
    } catch (err) { this.mapError(err); }
  }

  /** W02-08/10/11/12 Real HTTP resumable Pancake extended stream execution with PG16 checkpoints. */
  @Post('pancake/extended-stream')
  @Header('Cache-Control', 'no-store')
  async runPancakeExtended(@Headers() headers: Record<string, string | undefined>, @Body() body: Record<string, unknown>) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!this.extensions) throw new HttpException({ code: 'EXTENSIONS_UNAVAILABLE' }, 503);
      return await this.extensions.runPancakeExtendedStream(ctx, body ?? {});
    } catch (err) { this.mapError(err); }
  }

  /** W03-08/W04-07/W04-08 Real HTTP resumable Meta/TikTok async reports & lead tasks + canonical Ads store projection. */
  @Post('ads/async-report')
  @Header('Cache-Control', 'no-store')
  async runAdsAsync(@Headers() headers: Record<string, string | undefined>, @Body() body: Record<string, unknown>) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!this.extensions) throw new HttpException({ code: 'EXTENSIONS_UNAVAILABLE' }, 503);
      return await this.extensions.runAdsAsyncReport(ctx, body ?? {});
    } catch (err) { this.mapError(err); }
  }

  /** W01-09/W03-09/W04-09 Real HTTP PG16-backed Native CSV Export Reconciliation. */
  @Post('ads/reconcile-csv')
  @Header('Cache-Control', 'no-store')
  async reconcileCsv(@Headers() headers: Record<string, string | undefined>, @Body() body: Record<string, unknown>) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!this.extensions) throw new HttpException({ code: 'EXTENSIONS_UNAVAILABLE' }, 503);
      return await this.extensions.reconcileNativeAdsCsv(ctx, body ?? {});
    } catch (err) { this.mapError(err); }
  }

  /** B.2 Real Connector-Protocol Dispatch through PancakeDurableHistoryService / Ads HTTP boundary + Per-Request Grant Metering. */
  @Post('dispatch-connector')
  @Header('Cache-Control', 'no-store')
  async dispatchConnector(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: AdaptiveConnectorDispatchInput,
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!body?.routeId || !body.connectionId || !body.baseUrl || !body.workerId || !body.executionMode) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      return await this.dispatcher.dispatchConnectorJob(ctx, body);
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('kill-switch')
  @Header('Cache-Control', 'no-store')
  async toggleKillSwitch(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: { readonly provider: string; readonly killed: boolean; readonly reason?: string },
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!body?.provider || typeof body.killed !== 'boolean') throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      await this.governance.setKillSwitch(ctx, body.provider, body.killed, body.reason ?? 'Operator toggle');
      return { workspaceId: ctx.workspaceId, provider: body.provider, killed: body.killed };
    } catch (err) {
      this.mapError(err);
    }
  }
}
