import { Body, Controller, Get, Header, Headers, HttpException, Inject, Param, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import {
  MEDIA_ASSET_STORE,
  type MediaAssetStorePort,
  type MediaDomainKind,
  type MediaStorageModeKind,
} from '../ports/adaptive-runtime-ports';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMediaError(err: unknown): err is { readonly code: string; readonly status: number; readonly message?: string } {
  return Boolean(err) && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string' && typeof (err as { status?: unknown }).status === 'number';
}

/**
 * AG-05 Authenticated Media Asset HTTP Controller.
 * Serves verified media bytes from PostgreSQL with workspace + conversation/lead RBAC,
 * nosniff, private no-store headers, explicit 410 on expired/revoked, and TTL purge endpoint.
 */
@Controller('media')
export class MediaAssetController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(MEDIA_ASSET_STORE) private readonly store: MediaAssetStorePort,
  ) {}

  private resolveAuth(headers: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    return ctx;
  }

  private mapError(err: unknown): never {
    if (err instanceof HttpException) throw err;
    if (isMediaError(err)) throw new HttpException({ code: err.code, message: err.message }, err.status);
    throw new HttpException({ code: 'MEDIA_SERVICE_ERROR' }, 500);
  }

  @Post('ingest')
  @Header('Cache-Control', 'no-store')
  async ingest(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: {
      readonly domain?: MediaDomainKind;
      readonly storageMode?: MediaStorageModeKind;
      readonly provider?: string;
      readonly sourceObjectRef?: string;
      readonly sourceUrl?: string | null;
      readonly mimeType?: string | null;
      readonly contentBase64?: string | null;
      readonly ttlSeconds?: number;
      readonly ownerLeadId?: string | null;
    },
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (ctx.role !== 'admin' && ctx.role !== 'manager') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!body?.domain || !body.storageMode || !body.provider || !body.sourceObjectRef) {
        throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      }
      const contentBytes = typeof body.contentBase64 === 'string' && body.contentBase64.length > 0
        ? Buffer.from(body.contentBase64, 'base64')
        : null;
      const record = await this.store.registerOrFetch(ctx, {
        domain: body.domain,
        storageMode: body.storageMode,
        provider: body.provider,
        sourceObjectRef: body.sourceObjectRef,
        sourceUrl: body.sourceUrl ?? null,
        mimeType: body.mimeType ?? null,
        contentBytes,
        ttlSeconds: body.ttlSeconds,
        ownerLeadId: body.ownerLeadId ?? null,
      });
      return {
        ...record,
        streamUrl: `/v1/media/${record.assetId}/stream`,
      };
    } catch (err) {
      this.mapError(err);
    }
  }

  @Get(':assetId/stream')
  async stream(
    @Headers() headers: Record<string, string | undefined>,
    @Param('assetId') assetId: string,
    @Res() reply: FastifyReply,
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!UUID_RE.test(assetId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const { record, bytes } = await this.store.streamAuthorized(ctx, assetId);
      if (!bytes) {
        reply.code(404).send({ code: 'MEDIA_BYTES_NOT_CACHED', state: record.state });
        return;
      }
      const mime = record.detectedMimeType ?? record.mimeType ?? 'application/octet-stream';
      const isAttachment = mime === 'application/pdf' || mime === 'text/csv' || mime === 'text/plain';
      reply
        .code(200)
        .header('Content-Type', mime)
        .header('Content-Length', String(bytes.byteLength))
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'private, no-store')
        .header('Content-Disposition', isAttachment ? `attachment; filename="${record.assetId}"` : 'inline')
        .send(bytes);
    } catch (err) {
      if (err instanceof HttpException) {
        reply.code(err.getStatus()).send(err.getResponse());
        return;
      }
      if (isMediaError(err)) {
        reply.code(err.status).send({ code: err.code, message: err.message });
        return;
      }
      reply.code(500).send({ code: 'MEDIA_STREAM_ERROR' });
    }
  }

  @Post(':assetId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(@Headers() headers: Record<string, string | undefined>, @Param('assetId') assetId: string) {
    try {
      const ctx = this.resolveAuth(headers);
      if (!UUID_RE.test(assetId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      return await this.store.revoke(ctx, assetId);
    } catch (err) {
      this.mapError(err);
    }
  }

  @Post('purge-expired')
  @Header('Cache-Control', 'no-store')
  async purgeExpired(@Headers() headers: Record<string, string | undefined>) {
    try {
      const ctx = this.resolveAuth(headers);
      if (ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      const purgedCount = await this.store.purgeExpiredTemporaryCache(ctx.workspaceId);
      return { workspaceId: ctx.workspaceId, purgedCount };
    } catch (err) {
      this.mapError(err);
    }
  }
}
