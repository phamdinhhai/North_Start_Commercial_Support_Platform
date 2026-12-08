import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { CrmOperationsService } from '../application/crm/crm-operations.service';
import { NativeCrmService } from '../application/crm/native-crm.service';
import type { CrmSmartViewEntityKind } from '../domain/crm/crm.types';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { CRM_OPERATIONS_SERVICE } from '../ports/crm-operations';
import { NATIVE_CRM_SERVICE, NativeCrmError } from '../ports/native-crm';
import { PilotDomainError } from '../ports/pilot-loop.types';

const ALLOWED_SMART_VIEW_QUERY_KEYS = new Set(['entityKind']);
const ALLOWED_SMART_VIEW_ENTITY_KINDS = new Set<CrmSmartViewEntityKind>(['lead', 'deal']);
const ALLOWED_FUNNEL_REPORT_QUERY_KEYS = new Set([
  'pipelineId',
  'branchId',
  'windowStart',
  'windowEnd',
  'windowStartIso',
  'windowEndIso',
  'from',
  'to',
  'format',
]);

export interface HeaderSetter {
  header(name: string, value: string): unknown;
}

function toHttpException(err: unknown): HttpException {
  if (err instanceof HttpException) return err;
  if (err instanceof NativeCrmError) {
    const body = {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    };
    return new HttpException(body, err.status);
  }
  if (err instanceof PilotDomainError) {
    const body = {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    };
    return new HttpException(body, err.status);
  }
  return new HttpException(
    { code: 'INTERNAL', message: 'internal server error' },
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

function validateStrictStringQuery(
  query: Record<string, unknown> | undefined,
  allowedKeys: ReadonlySet<string>,
): Record<string, string | undefined> {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    return {};
  }
  const clean: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(query)) {
    if (!allowedKeys.has(key) || typeof value !== 'string') {
      throw new NativeCrmError('INPUT_INVALID', 400, `Unsupported query parameter: ${key}`);
    }
    clean[key] = value;
  }
  return clean;
}

/**
 * Wave 7 CRM Operations, Governance, Smart Views, Bulk Actions & Funnel Reports HTTP Surface (`/v1/crm/...`).
 *
 * Guardrails:
 * - Workspace & actor come strictly from server-verified AuthContext (I-09).
 * - Every response sets `Cache-Control: no-store`.
 * - Query keys are strictly allowlisted; domain errors map to sanitized machine-readable JSON envelopes.
 * - CSV funnel report exports neutralize spreadsheet formula injection (=, +, -, @, \t, \r).
 */
@Controller('crm')
export class CrmOperationsController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(CRM_OPERATIONS_SERVICE) private readonly ops: CrmOperationsService,
    @Inject(NATIVE_CRM_SERVICE) private readonly crm: NativeCrmService,
  ) {}

  private async run<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext | null) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      return await action(ctx);
    } catch (err) {
      throw toHttpException(err);
    }
  }

  // ---------------------------------------------------------------------------
  // 1. Starter Kits & Versioned Profile Governance
  // ---------------------------------------------------------------------------

  @Get('starter-kits')
  @Header('Cache-Control', 'no-store')
  listStarterKits(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.ops.listStarterKits(ctx));
  }

  @Post('starter-kits/apply')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  applyStarterKit(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.ops.applyStarterKit(ctx, body));
  }

  @Post('profile/preview-impact')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  previewProfileImpact(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.ops.previewProfileImpact(ctx, body));
  }

  @Get('profile/versions')
  @Header('Cache-Control', 'no-store')
  listProfileVersions(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.ops.listProfileVersions(ctx));
  }

  // ---------------------------------------------------------------------------
  // 2. Optional Branches / Campuses
  // ---------------------------------------------------------------------------

  @Get('branches')
  @Header('Cache-Control', 'no-store')
  listBranches(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.ops.listBranches(ctx));
  }

  @Post('branches')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  upsertBranch(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.ops.upsertBranch(ctx, body));
  }

  // ---------------------------------------------------------------------------
  // 3. Deal Stage History (Append-Only Audit Trail)
  // ---------------------------------------------------------------------------

  @Get('deals/:dealId/history')
  @Header('Cache-Control', 'no-store')
  listDealHistory(
    @Headers() headers: Record<string, string | undefined>,
    @Param('dealId') dealId: string,
  ) {
    return this.run(headers, (ctx) => this.crm.listDealStageHistory(ctx, dealId));
  }

  // ---------------------------------------------------------------------------
  // 4. Layer 5 Personal & Workspace Smart Views
  // ---------------------------------------------------------------------------

  @Get('smart-views')
  @Header('Cache-Control', 'no-store')
  listSmartViews(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown> = {},
  ) {
    return this.run(headers, (ctx) => {
      const clean = validateStrictStringQuery(query, ALLOWED_SMART_VIEW_QUERY_KEYS);
      let entityKind: CrmSmartViewEntityKind | undefined;
      if (clean.entityKind !== undefined && clean.entityKind !== '') {
        if (!ALLOWED_SMART_VIEW_ENTITY_KINDS.has(clean.entityKind as CrmSmartViewEntityKind)) {
          throw new NativeCrmError('INPUT_INVALID', 400, 'entityKind must be lead or deal');
        }
        entityKind = clean.entityKind as CrmSmartViewEntityKind;
      }
      return this.ops.listSmartViews(ctx, entityKind ? { entityKind } : {});
    });
  }

  @Post('smart-views')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  createSmartView(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.ops.createSmartView(ctx, body));
  }

  @Delete('smart-views/:viewId')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  deleteSmartView(
    @Headers() headers: Record<string, string | undefined>,
    @Param('viewId') viewId: string,
  ) {
    return this.run(headers, (ctx) => this.ops.deleteSmartView(ctx, viewId));
  }

  // ---------------------------------------------------------------------------
  // 5. Governed Bulk Operations
  // ---------------------------------------------------------------------------

  @Post('bulk/stage-move')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  bulkMoveDealStage(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.ops.bulkMoveDealStage(ctx, body));
  }

  @Post('bulk/distribution-proposals')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  bulkProposeDistribution(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.ops.bulkProposeDistribution(ctx, body));
  }

  // ---------------------------------------------------------------------------
  // 6. Four-Perspective Commercial Funnel Reports (JSON + Sanitized CSV)
  // ---------------------------------------------------------------------------

  @Get('reports/funnel')
  @Header('Cache-Control', 'no-store')
  getFunnelReport(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown> = {},
    @Res({ passthrough: true }) reply?: HeaderSetter,
  ) {
    return this.run(headers, async (ctx) => {
      reply?.header('Cache-Control', 'no-store');
      const clean = validateStrictStringQuery(query, ALLOWED_FUNNEL_REPORT_QUERY_KEYS);
      const result = await this.ops.getCommercialFunnelReports(ctx, clean);
      if (result.format === 'csv') {
        reply?.header('Content-Type', 'text/csv; charset=utf-8');
        reply?.header('Content-Disposition', 'attachment; filename="north-start-funnel-report.csv"');
        return result.csv ?? '';
      }
      return result.report;
    });
  }

  // ---------------------------------------------------------------------------
  // 7. Repeat-Purchase / Renewal Episode
  // ---------------------------------------------------------------------------

  @Post('customers/:customerId/repeat-episode')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  createRepeatEpisode(
    @Headers() headers: Record<string, string | undefined>,
    @Param('customerId') customerId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.ops.createRepeatPurchaseEpisode(ctx, customerId, body));
  }
}
