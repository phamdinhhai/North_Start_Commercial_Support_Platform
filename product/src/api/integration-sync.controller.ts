import { Body, Controller, Get, Header, Headers, HttpException, Inject, Optional, Param, Post, Query } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { CONNECTED_DATA_QUALITY_READER, type ConnectedDataQualityReaderPort } from '../ports/connected-data-quality';
import {
  INTEGRATION_SYNC_SERVICE,
  IntegrationSyncError,
  MAX_SYNC_WINDOW_DAYS,
  MIN_SYNC_WINDOW_DAYS,
  type IntegrationHistoryMode,
  type IntegrationSyncJobListResponse,
  type IntegrationSyncJobRecord,
  type IntegrationSyncRequest,
  type IntegrationSyncResponse,
} from '../ports/integration-sync';
import { IntegrationSyncService } from '../application/integration/integration-sync.service';

const ALLOWED_KEYS = new Set([
  'idempotencyKey', 'mode', 'syncWindowDays', 'historyMode', 'sinceDate', 'untilDate', 'selectedDatasets', 'continuationCursor', 'resumeFromCheckpoint',
]);

@Controller('integrations')
export class IntegrationSyncController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(INTEGRATION_SYNC_SERVICE) private readonly sync: IntegrationSyncService,
    @Optional() @Inject(CONNECTED_DATA_QUALITY_READER) private readonly dataQuality?: ConnectedDataQualityReaderPort | null,
  ) {}

  @Get('data-quality')
  @Header('Cache-Control', 'no-store')
  async getDataQuality(@Headers() headers: Record<string, string | undefined>) {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx || !ctx.workspaceId || !ctx.userId) throw new IntegrationSyncError('UNAUTHORIZED', 401);
      if (ctx.isDemo) throw new IntegrationSyncError('FORBIDDEN', 403);
      if (!this.dataQuality) {
        return { workspaceId: ctx.workspaceId, generatedAt: new Date().toISOString(), overall: { status: 'UNKNOWN', warnings: [] }, ads: { status: 'UNKNOWN', warnings: [] }, messaging: { status: 'UNKNOWN', warnings: [] }, totals: { activeConnections: 0, partialConnections: 0, reauthRequiredConnections: 0 } };
      }
      return await this.dataQuality.queryWorkspace(ctx.workspaceId);
    } catch (error) {
      this.rethrow(error);
    }
  }

  @Post('connections/:connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async trigger(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<IntegrationSyncResponse> {
    try {
      const ctx = this.requireAdmin(headers);
      const request = this.parseBody(body);
      return await this.sync.triggerSync(ctx, connectionId, request);
    } catch (error) {
      this.rethrow(error);
    }
  }

  @Get('connections/:connectionId/jobs')
  @Header('Cache-Control', 'no-store')
  async listJobs(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Query('limit') limitRaw?: string,
  ): Promise<IntegrationSyncJobListResponse> {
    try {
      const ctx = this.requireAdmin(headers);
      const limit = this.parseLimit(limitRaw);
      return await this.sync.listJobs(ctx, connectionId, limit);
    } catch (error) {
      this.rethrow(error);
    }
  }

  @Get('sync-jobs/:jobId')
  @Header('Cache-Control', 'no-store')
  async getJob(
    @Headers() headers: Record<string, string | undefined>,
    @Param('jobId') jobId: string,
  ): Promise<IntegrationSyncJobRecord> {
    try {
      const ctx = this.requireAdmin(headers);
      return await this.sync.getJob(ctx, jobId);
    } catch (error) {
      this.rethrow(error);
    }
  }

  private requireAdmin(headers: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new IntegrationSyncError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new IntegrationSyncError('FORBIDDEN', 403);
    return ctx;
  }

  private parseLimit(raw: string | undefined): number {
    if (raw === undefined || raw === '') return 20;
    if (!/^\d+$/.test(raw)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'limit must be an integer between 1 and 100');
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'limit must be an integer between 1 and 100');
    }
    return parsed;
  }

  private parseBody(body: unknown): IntegrationSyncRequest {
    if (body === undefined || body === null) return {};
    if (typeof body !== 'object' || Array.isArray(body)) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!ALLOWED_KEYS.has(key)) {
        throw new IntegrationSyncError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    if (record.idempotencyKey !== undefined && typeof record.idempotencyKey !== 'string') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'idempotencyKey must be a string');
    }
    if (record.mode !== undefined && record.mode !== 'initial' && record.mode !== 'manual') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'mode must be initial or manual');
    }
    if (
      record.syncWindowDays !== undefined &&
      (typeof record.syncWindowDays !== 'number'
        || !Number.isSafeInteger(record.syncWindowDays)
        || record.syncWindowDays < MIN_SYNC_WINDOW_DAYS
        || record.syncWindowDays > MAX_SYNC_WINDOW_DAYS)
    ) {
      throw new IntegrationSyncError(
        'INPUT_INVALID',
        400,
        `syncWindowDays must be an integer between ${MIN_SYNC_WINDOW_DAYS} and ${MAX_SYNC_WINDOW_DAYS}`,
      );
    }
    if (record.historyMode !== undefined && typeof record.historyMode !== 'string') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'historyMode must be a string');
    }
    if (record.sinceDate !== undefined && typeof record.sinceDate !== 'string') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'sinceDate must be a YYYY-MM-DD string');
    }
    if (record.untilDate !== undefined && typeof record.untilDate !== 'string') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'untilDate must be a YYYY-MM-DD string');
    }
    if (record.selectedDatasets !== undefined && (!Array.isArray(record.selectedDatasets) || record.selectedDatasets.some((d) => typeof d !== 'string'))) {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'selectedDatasets must be an array of strings');
    }
    if (record.continuationCursor !== undefined && record.continuationCursor !== null && typeof record.continuationCursor !== 'string') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'continuationCursor must be a string');
    }
    if (record.resumeFromCheckpoint !== undefined && typeof record.resumeFromCheckpoint !== 'boolean') {
      throw new IntegrationSyncError('INPUT_INVALID', 400, 'resumeFromCheckpoint must be a boolean');
    }
    return {
      ...(record.idempotencyKey !== undefined ? { idempotencyKey: record.idempotencyKey } : {}),
      ...(record.mode !== undefined ? { mode: record.mode } : {}),
      ...(record.syncWindowDays !== undefined ? { syncWindowDays: record.syncWindowDays } : {}),
      ...(record.historyMode !== undefined ? { historyMode: record.historyMode as IntegrationHistoryMode } : {}),
      ...(record.sinceDate !== undefined ? { sinceDate: record.sinceDate } : {}),
      ...(record.untilDate !== undefined ? { untilDate: record.untilDate } : {}),
      ...(record.selectedDatasets !== undefined ? { selectedDatasets: record.selectedDatasets as readonly string[] } : {}),
      ...(record.continuationCursor !== undefined ? { continuationCursor: record.continuationCursor } : {}),
      ...(record.resumeFromCheckpoint !== undefined ? { resumeFromCheckpoint: record.resumeFromCheckpoint } : {}),
    };
  }

  private rethrow(error: unknown): never {
    if (error instanceof IntegrationSyncError) {
      throw new HttpException({ code: error.code, message: error.message }, error.status);
    }
    throw new HttpException({ code: 'SYNC_UNAVAILABLE' }, 503);
  }
}
