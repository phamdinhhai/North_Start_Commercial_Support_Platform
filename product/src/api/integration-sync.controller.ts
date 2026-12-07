import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import {
  INTEGRATION_SYNC_SERVICE,
  IntegrationSyncError,
  type IntegrationSyncRequest,
  type IntegrationSyncResponse,
} from '../ports/integration-sync';
import { IntegrationSyncService } from '../application/integration/integration-sync.service';

const ALLOWED_KEYS = new Set(['idempotencyKey', 'mode']);

@Controller('integrations/connections')
export class IntegrationSyncController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(INTEGRATION_SYNC_SERVICE) private readonly sync: IntegrationSyncService,
  ) {}

  @Post(':connectionId/sync')
  @Header('Cache-Control', 'no-store')
  async trigger(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<IntegrationSyncResponse> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new IntegrationSyncError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new IntegrationSyncError('FORBIDDEN', 403);

      const request = this.parseBody(body);
      return await this.sync.triggerSync(ctx, connectionId, request);
    } catch (error) {
      if (error instanceof IntegrationSyncError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'SYNC_UNAVAILABLE' }, 503);
    }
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
    return {
      ...(record.idempotencyKey !== undefined ? { idempotencyKey: record.idempotencyKey } : {}),
      ...(record.mode !== undefined ? { mode: record.mode } : {}),
    };
  }
}
