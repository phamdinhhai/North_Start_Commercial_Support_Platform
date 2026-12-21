import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Optional,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { CrmOperationsService } from '../application/crm/crm-operations.service';
import { NativeCrmService } from '../application/crm/native-crm.service';
import type { CrmSubStatusCategory } from '../domain/crm/crm.types';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { CRM_OPERATIONS_SERVICE } from '../ports/crm-operations';
import { NATIVE_CRM_SERVICE, NativeCrmError } from '../ports/native-crm';
import { PilotDomainError } from '../ports/pilot-loop.types';

const ALLOWED_CUSTOMER_QUERY_KEYS = new Set(['search', 'limit']);
const ALLOWED_DEAL_QUERY_KEYS = new Set(['pipelineId', 'stageKey', 'leadId', 'branchId', 'subStatusCategory']);
const ALLOWED_SUB_STATUS_CATEGORIES = new Set<CrmSubStatusCategory>(['active', 'delay', 'cancel']);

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

/**
 * Native CRM Core & Education/Training Business Profile HTTP Surface (`/v1/crm/...`).
 *
 * Guardrails:
 * - Workspace & actor come strictly from server-verified AuthContext (I-09).
 * - Lead-scoped RBAC enforced via PilotLoopService + LeadAccessPolicy (404 cross-workspace, 403 unauthorized).
 * - Duplicate phone/email detection is candidate observation only — NEVER auto-merge (I-06, ID-1).
 * - Deal stage transitions never mutate canonical Lead Commercial State (CE-1).
 * - `Cache-Control: no-store` on every response; sanitized machine-readable error envelopes.
 */
@Controller('crm')
export class NativeCrmController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(NATIVE_CRM_SERVICE) private readonly crm: NativeCrmService,
    @Optional() @Inject(CRM_OPERATIONS_SERVICE) private readonly ops?: CrmOperationsService,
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

  private parseBoundedInt(raw: string | undefined, min: number, max: number): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) {
      throw new NativeCrmError('INPUT_INVALID', 400, `limit must be an integer between ${min} and ${max}`);
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw new NativeCrmError('INPUT_INVALID', 400, `limit must be an integer between ${min} and ${max}`);
    }
    return parsed;
  }

  // ---------------------------------------------------------------------------
  // 1. Business Profile
  // ---------------------------------------------------------------------------

  @Get('profile')
  @Header('Cache-Control', 'no-store')
  getProfile(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.crm.getProfile(ctx));
  }

  @Post('profile')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  saveProfile(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, async (ctx) => {
      if (this.ops) {
        const governed = await this.ops.saveGovernedProfile(ctx, body);
        return Object.freeze({
          ...governed.profile,
          versionRecord: governed.versionRecord,
          impact: governed.impact,
        });
      }
      return this.crm.saveProfile(ctx, body);
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Product / Course Catalog
  // ---------------------------------------------------------------------------

  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  listCatalog(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, (ctx) => this.crm.listCatalog(ctx));
  }

  @Post('catalog')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  upsertCatalog(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.crm.upsertCatalogItem(ctx, body));
  }

  @Get('catalog/:productId/price-history')
  @Header('Cache-Control', 'no-store')
  priceHistory(@Headers() headers: Record<string, string | undefined>, @Param('productId') productId: string) {
    return this.run(headers, (ctx) => this.crm.listCatalogPriceHistory(ctx, productId));
  }

  @Post('catalog/seed-education')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  seedEducationCatalog(@Headers() headers: Record<string, string | undefined>) {
    const mode = (process.env.DEPLOYMENT_MODE ?? process.env.APP_MODE ?? process.env.NODE_ENV ?? 'local').trim().toLowerCase();
    if (mode === 'production' || mode === 'prod' || process.env.NODE_ENV === 'production') {
      throw new HttpException({ code: 'PRODUCTION_SEED_FORBIDDEN', message: 'Synthetic catalog seeding is disabled in production' }, 403);
    }
    return this.run(headers, (ctx) => this.crm.seedEducationCatalog(ctx));
  }

  // ---------------------------------------------------------------------------
  // 3. Governed Real Lead Intake & CSV Batch Import
  // ---------------------------------------------------------------------------

  @Post('intake')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 65_536 })
  intake(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.crm.intakeLead(ctx, body));
  }

  @Post('import/preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 524_288 })
  previewImport(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.crm.previewCsvImport(ctx, body));
  }

  @Post('import/commit')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 524_288 })
  commitImport(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.crm.commitCsvImport(ctx, body));
  }

  // ---------------------------------------------------------------------------
  // 4. Customer 360 & Reversible Manual Association
  // ---------------------------------------------------------------------------

  @Get('customers')
  @Header('Cache-Control', 'no-store')
  listCustomers(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown>,
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_CUSTOMER_QUERY_KEYS.has(key) || typeof value !== 'string') {
          throw new NativeCrmError('INPUT_INVALID', 400, `Unsupported query parameter: ${key}`);
        }
      }
      const limit = this.parseBoundedInt(query.limit as string | undefined, 1, 200);
      return this.crm.listCustomers(ctx, {
        ...(typeof query.search === 'string' && query.search.trim() ? { search: query.search } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
    });
  }

  @Post('customers')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  createCustomer(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.crm.createCustomer(ctx, body));
  }

  @Get('customers/:customerId')
  @Header('Cache-Control', 'no-store')
  getCustomer(
    @Headers() headers: Record<string, string | undefined>,
    @Param('customerId') customerId: string,
  ) {
    return this.run(headers, (ctx) => this.crm.getCustomer(ctx, customerId));
  }

  @Post('customers/:customerId/link-lead')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  linkLead(
    @Headers() headers: Record<string, string | undefined>,
    @Param('customerId') customerId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.crm.linkCustomerLead(ctx, customerId, body));
  }

  @Post('customers/:customerId/unlink-lead')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  unlinkLead(
    @Headers() headers: Record<string, string | undefined>,
    @Param('customerId') customerId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.crm.unlinkCustomerLead(ctx, customerId, body));
  }

  @Get('leads/:leadId/context')
  @Header('Cache-Control', 'no-store')
  getLeadContext(
    @Headers() headers: Record<string, string | undefined>,
    @Param('leadId') leadId: string,
  ) {
    return this.run(headers, (ctx) => this.crm.getLeadContext(ctx, leadId));
  }

  // ---------------------------------------------------------------------------
  // 5. Deals & Commercial Pipeline
  // ---------------------------------------------------------------------------

  @Get('deals')
  @Header('Cache-Control', 'no-store')
  listDeals(
    @Headers() headers: Record<string, string | undefined>,
    @Query() query: Record<string, unknown>,
  ) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_DEAL_QUERY_KEYS.has(key) || typeof value !== 'string') {
          throw new NativeCrmError('INPUT_INVALID', 400, `Unsupported query parameter: ${key}`);
        }
      }
      let subStatusCategory: CrmSubStatusCategory | undefined;
      if (typeof query.subStatusCategory === 'string' && query.subStatusCategory) {
        if (!ALLOWED_SUB_STATUS_CATEGORIES.has(query.subStatusCategory as CrmSubStatusCategory)) {
          throw new NativeCrmError('INPUT_INVALID', 400, 'subStatusCategory must be active, delay, or cancel');
        }
        subStatusCategory = query.subStatusCategory as CrmSubStatusCategory;
      }
      return this.crm.listDeals(ctx, {
        ...(typeof query.pipelineId === 'string' && query.pipelineId ? { pipelineId: query.pipelineId } : {}),
        ...(typeof query.stageKey === 'string' && query.stageKey ? { stageKey: query.stageKey } : {}),
        ...(typeof query.leadId === 'string' && query.leadId ? { leadId: query.leadId } : {}),
        ...(typeof query.branchId === 'string' && query.branchId ? { branchId: query.branchId } : {}),
        ...(subStatusCategory ? { subStatusCategory } : {}),
      });
    });
  }

  @Post('deals')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  createDeal(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.crm.createDeal(ctx, body));
  }

  @Post('deals/:dealId/stage')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  moveDealStage(
    @Headers() headers: Record<string, string | undefined>,
    @Param('dealId') dealId: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.crm.moveDealStage(ctx, dealId, body));
  }
}
