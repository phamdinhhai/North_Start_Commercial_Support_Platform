import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post, Put } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import {
  IntegrationSyncScheduleError,
  RECURRING_SYNC_WORKER_SERVICE,
  type IntegrationSyncScheduleRecord,
} from '../ports/integration-sync-schedule';
import {
  RecurringSyncWorkerService,
  type UpsertSyncScheduleRequest,
  type WorkspaceScheduleListResponse,
} from '../application/integration/recurring-sync-worker.service';

const UPSERT_ALLOWED_KEYS = new Set(['connectorId', 'intervalSeconds', 'intervalMinutes', 'enabled', 'maxBackoffSeconds']);
const PAUSE_ALLOWED_KEYS = new Set(['reason']);

@Controller('integrations')
export class IntegrationSyncScheduleController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(RECURRING_SYNC_WORKER_SERVICE) private readonly schedules: RecurringSyncWorkerService,
  ) {}

  @Get('schedules')
  @Header('Cache-Control', 'no-store')
  async listSchedules(
    @Headers() headers: Record<string, string | undefined>,
  ): Promise<WorkspaceScheduleListResponse> {
    try {
      const ctx = this.requireAdmin(headers);
      return await this.schedules.listWorkspaceSchedules(ctx);
    } catch (error) {
      this.rethrow(error);
    }
  }

  @Get('connections/:connectionId/schedule')
  @Header('Cache-Control', 'no-store')
  async getSchedule(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<IntegrationSyncScheduleRecord> {
    try {
      const ctx = this.requireAdmin(headers);
      return await this.schedules.getSchedule(ctx, connectionId);
    } catch (error) {
      this.rethrow(error);
    }
  }

  @Put('connections/:connectionId/schedule')
  @Header('Cache-Control', 'no-store')
  async upsertSchedule(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<IntegrationSyncScheduleRecord> {
    try {
      const ctx = this.requireAdmin(headers);
      const request = this.parseUpsertBody(body);
      return await this.schedules.upsertSchedule(ctx, connectionId, request);
    } catch (error) {
      this.rethrow(error);
    }
  }

  @Post('connections/:connectionId/schedule/pause')
  @Header('Cache-Control', 'no-store')
  async pauseSchedule(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body?: unknown,
  ): Promise<IntegrationSyncScheduleRecord> {
    try {
      const ctx = this.requireAdmin(headers);
      const reason = this.parsePauseReason(body);
      return await this.schedules.pauseSchedule(ctx, connectionId, reason);
    } catch (error) {
      this.rethrow(error);
    }
  }

  @Post('connections/:connectionId/schedule/resume')
  @Header('Cache-Control', 'no-store')
  async resumeSchedule(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<IntegrationSyncScheduleRecord> {
    try {
      const ctx = this.requireAdmin(headers);
      return await this.schedules.resumeSchedule(ctx, connectionId);
    } catch (error) {
      this.rethrow(error);
    }
  }

  private requireAdmin(headers: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new IntegrationSyncScheduleError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new IntegrationSyncScheduleError('FORBIDDEN', 403);
    return ctx;
  }

  private parseUpsertBody(body: unknown): UpsertSyncScheduleRequest {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!UPSERT_ALLOWED_KEYS.has(key)) {
        throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    if (record.connectorId !== undefined && (typeof record.connectorId !== 'string' || !record.connectorId.trim())) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'connectorId must be a non-empty string');
    }
    if (record.intervalSeconds !== undefined && record.intervalMinutes !== undefined) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'Provide only one interval unit');
    }
    const intervalSeconds = record.intervalSeconds !== undefined ? record.intervalSeconds
      : typeof record.intervalMinutes === 'number' && Number.isSafeInteger(record.intervalMinutes) ? record.intervalMinutes * 60 : undefined;
    if (typeof intervalSeconds !== 'number' || !Number.isSafeInteger(intervalSeconds)) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'intervalSeconds must be an integer');
    }
    if (record.enabled !== undefined && typeof record.enabled !== 'boolean') {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'enabled must be a boolean');
    }
    if (
      record.maxBackoffSeconds !== undefined &&
      (typeof record.maxBackoffSeconds !== 'number' || !Number.isSafeInteger(record.maxBackoffSeconds))
    ) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'maxBackoffSeconds must be an integer');
    }
    return {
      ...(record.connectorId !== undefined ? { connectorId: record.connectorId.trim() } : {}),
      intervalSeconds,
      ...(record.enabled !== undefined ? { enabled: record.enabled } : {}),
      ...(record.maxBackoffSeconds !== undefined ? { maxBackoffSeconds: record.maxBackoffSeconds } : {}),
    };
  }

  private parsePauseReason(body: unknown): string {
    if (body === undefined || body === null) return 'PAUSED_BY_ADMIN';
    if (typeof body !== 'object' || Array.isArray(body)) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!PAUSE_ALLOWED_KEYS.has(key)) {
        throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
      }
    }
    if (record.reason !== undefined && (typeof record.reason !== 'string' || record.reason.trim().length > 256)) {
      throw new IntegrationSyncScheduleError('INPUT_INVALID', 400, 'reason must be a string up to 256 characters');
    }
    return record.reason ? record.reason.trim() || 'PAUSED_BY_ADMIN' : 'PAUSED_BY_ADMIN';
  }

  private rethrow(error: unknown): never {
    if (error instanceof IntegrationSyncScheduleError) {
      throw new HttpException({ code: error.code, message: error.message }, error.status);
    }
    throw new HttpException({ code: 'SCHEDULE_UNAVAILABLE' }, 503);
  }
}
