import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Param, Post, Query } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { KnowledgeService } from '../application/knowledge/knowledge.service';
import type {
  KnowledgeApprovalStatus,
  KnowledgeCategory,
  KnowledgeDocumentStatus,
  KnowledgeSourceKind,
} from '../domain/knowledge/knowledge';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { KnowledgeError } from '../ports/knowledge';

const ALLOWED_LIST_KEYS = new Set(['status', 'sourceKind', 'category', 'approvalStatus', 'includeExpired', 'limit']);
const ALLOWED_SEARCH_KEYS = new Set(['q', 'sourceKind', 'limit']);

/**
 * KB-01 Workspace-Scoped Knowledge HTTP Surface.
 *
 * Guardrails:
 * - Disabled by default (ADR-007): returns 404 KNOWLEDGE_DISABLED when flag is off.
 * - Workspace and actor come solely from server-verified `AuthContext` (ADR-006); query/body
 *   allowlists reject forged `workspaceId` or unknown parameters.
 * - `Cache-Control: no-store` on every response; sanitized error codes (never raw DB errors).
 * - Zero paid model/embedding services; zero Customer/Lead/CE-1 mutations.
 */
@Controller('knowledge')
export class KnowledgeController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(KnowledgeService) private readonly service: KnowledgeService,
  ) {}

  private async run<T>(
    headers: Record<string, string | undefined>,
    action: (ctx: AuthContext | null) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      return await action(ctx);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof KnowledgeError) {
        throw new HttpException({ code: error.code }, error.status);
      }
      throw new HttpException({ code: 'KNOWLEDGE_UNAVAILABLE' }, 503);
    }
  }

  private parseBoundedInt(raw: string | undefined, min: number, max: number): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) throw new KnowledgeError('INPUT_INVALID', 400);
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw new KnowledgeError('INPUT_INVALID', 400);
    }
    return parsed;
  }

  @Post('documents')
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 131_072 })
  ingest(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.service.ingestDocument(ctx, body));
  }

  @Get('documents')
  @Header('Cache-Control', 'no-store')
  list(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, unknown>) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_LIST_KEYS.has(key) || typeof value !== 'string') {
          throw new KnowledgeError('INPUT_INVALID', 400);
        }
      }
      const includeExpiredRaw = query.includeExpired as string | undefined;
      if (includeExpiredRaw !== undefined && includeExpiredRaw !== 'true' && includeExpiredRaw !== 'false') {
        throw new KnowledgeError('INPUT_INVALID', 400);
      }
      const limit = this.parseBoundedInt(query.limit as string | undefined, 1, 100);
      return this.service.listDocuments(ctx, {
        ...(query.status ? { status: query.status as KnowledgeDocumentStatus } : {}),
        ...(query.sourceKind ? { sourceKind: query.sourceKind as KnowledgeSourceKind } : {}),
        ...(query.category ? { category: query.category as KnowledgeCategory } : {}),
        ...(query.approvalStatus ? { approvalStatus: query.approvalStatus as KnowledgeApprovalStatus } : {}),
        ...(includeExpiredRaw !== undefined ? { includeExpired: includeExpiredRaw === 'true' } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
    });
  }

  @Get('documents/:id')
  @Header('Cache-Control', 'no-store')
  get(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return this.run(headers, (ctx) => this.service.getDocument(ctx, id));
  }

  @Get('documents/:id/revisions')
  @Header('Cache-Control', 'no-store')
  revisions(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return this.run(headers, (ctx) => this.service.listRevisions(ctx, id));
  }

  @Get('search')
  @Header('Cache-Control', 'no-store')
  search(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, unknown>) {
    return this.run(headers, (ctx) => {
      for (const [key, value] of Object.entries(query)) {
        if (!ALLOWED_SEARCH_KEYS.has(key) || typeof value !== 'string') {
          throw new KnowledgeError('INPUT_INVALID', 400);
        }
      }
      const q = query.q;
      if (typeof q !== 'string') throw new KnowledgeError('INPUT_INVALID', 400);
      const limit = this.parseBoundedInt(query.limit as string | undefined, 1, 50);
      return this.service.search(ctx, {
        query: q,
        ...(query.sourceKind ? { sourceKind: query.sourceKind as KnowledgeSourceKind } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
    });
  }

  @Post('documents/:id/approve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  approve(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.approveDocument(ctx, id, body));
  }

  @Post('documents/:id/tombstone')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8192 })
  tombstone(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.tombstoneDocument(ctx, id, body));
  }

  @Post('retention/purge-expired')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  purgeExpired(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => {
      if (
        body !== undefined &&
        body !== null &&
        (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 0)
      ) {
        throw new KnowledgeError('INPUT_INVALID', 400);
      }
      return this.service.purgeExpiredSynthetic(ctx);
    });
  }
}
