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

function parseSingleByteRange(rangeHeader: string, totalSize: number): { readonly start: number; readonly end: number } | 'unsatisfiable' | null {
  const m = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!m) return null;
  const [, rawStart, rawEnd] = m;
  if (!rawStart && !rawEnd) return 'unsatisfiable';
  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return 'unsatisfiable';
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Math.min(totalSize - 1, Number(rawEnd)) : totalSize - 1;
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= totalSize || end < start) {
    return 'unsatisfiable';
  }
  return { start, end };
}

/**
 * B.4 Authenticated Media Asset HTTP Controller.
 * Serves verified media bytes from PostgreSQL with server-side canonical entity RBAC,
 * HTTP Range 206 Partial Content for audio/video seek, nosniff, private no-store headers,
 * pinned-IP provider retrieval, upstream refresh, explicit 410 on expired/revoked, and TTL purge.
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
      const mode = (process.env.DEPLOYMENT_MODE ?? process.env.APP_MODE ?? process.env.NODE_ENV ?? 'local').trim().toLowerCase();
      const allowLoopbackForSynthetic = (mode === 'local' || mode === 'test') && process.env.NODE_ENV !== 'production'
        && process.env.NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK === 'true';
      // O-MEDIA governance gate: block unapproved live binary fetch during ingest unless explicitly authorized
      const liveMediaAuthorized = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH === 'true';
      if (!contentBytes && body.sourceUrl && body.storageMode !== 'reference_only' && !liveMediaAuthorized && !allowLoopbackForSynthetic) {
        throw new HttpException({ code: 'MEDIA_LIVE_FETCH_HOLD', message: 'Tải tệp nhị phân trực tiếp đang bị khóa dưới cổng quản trị O-MEDIA HOLD.' }, 403);
      }
      const record = await this.store.registerOrFetch(ctx, {
        domain: body.domain,
        storageMode: body.storageMode,
        provider: body.provider,
        sourceObjectRef: body.sourceObjectRef,
        sourceUrl: body.sourceUrl ?? null,
        mimeType: body.mimeType ?? null,
        contentBytes,
        allowLoopbackForSynthetic,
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
      const mode = (process.env.DEPLOYMENT_MODE ?? process.env.APP_MODE ?? process.env.NODE_ENV ?? 'local').trim().toLowerCase();
      const allowLoopbackForSynthetic = (mode === 'local' || mode === 'test') && process.env.NODE_ENV !== 'production'
        && process.env.NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK === 'true';
      // O-MEDIA governance gate: live external binary lazy-fetch requires explicit server authorization
      const lazyFetchReference = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH === 'true';
      const { record, bytes } = await this.store.streamAuthorized(ctx, assetId, {
        lazyFetchReference,
        allowLoopbackForSynthetic,
      });
      if (!bytes) {
        reply.code(404).send({ code: 'MEDIA_BYTES_NOT_CACHED', state: record.state });
        return;
      }
      const mime = record.detectedMimeType ?? record.mimeType ?? 'application/octet-stream';
      const isAttachment = mime === 'application/pdf' || mime === 'text/csv' || mime === 'text/plain';
      const total = bytes.byteLength;
      const rangeHeader = headers.range ?? headers.Range;

      if (rangeHeader) {
        const parsed = parseSingleByteRange(rangeHeader, total);
        if (parsed === 'unsatisfiable') {
          reply
            .code(416)
            .header('Content-Range', `bytes */${total}`)
            .header('Accept-Ranges', 'bytes')
            .send({ code: 'RANGE_NOT_SATISFIABLE' });
          return;
        }
        if (parsed) {
          const slice = bytes.subarray(parsed.start, parsed.end + 1);
          reply
            .code(206)
            .header('Content-Type', mime)
            .header('Content-Length', String(slice.byteLength))
            .header('Content-Range', `bytes ${parsed.start}-${parsed.end}/${total}`)
            .header('Accept-Ranges', 'bytes')
            .header('X-Content-Type-Options', 'nosniff')
            .header('Cache-Control', 'private, no-store')
            .header('Content-Disposition', isAttachment ? `attachment; filename="${record.assetId}"` : 'inline')
            .send(slice);
          return;
        }
      }

      const cacheControl = record.domain === 'avatar' ? 'private, max-age=3600' : 'private, no-store';
      reply
        .code(200)
        .header('Content-Type', mime)
        .header('Content-Length', String(total))
        .header('Accept-Ranges', 'bytes')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', cacheControl)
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

  @Post(':assetId/refresh')
  @Header('Cache-Control', 'no-store')
  async refresh(
    @Headers() headers: Record<string, string | undefined>,
    @Param('assetId') assetId: string,
    @Body() body: { readonly freshUrl?: string; readonly ttlSeconds?: number },
  ) {
    try {
      const ctx = this.resolveAuth(headers);
      if (ctx.role !== 'admin' && ctx.role !== 'manager') throw new HttpException({ code: 'FORBIDDEN' }, 403);
      if (!UUID_RE.test(assetId) || !body?.freshUrl) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
      const mode = (process.env.DEPLOYMENT_MODE ?? process.env.APP_MODE ?? process.env.NODE_ENV ?? 'local').trim().toLowerCase();
      const allowLoopbackForSynthetic = (mode === 'local' || mode === 'test') && process.env.NODE_ENV !== 'production'
        && process.env.NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK === 'true';
      const liveMediaAuthorized = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH === 'true';
      if (!liveMediaAuthorized && !allowLoopbackForSynthetic) {
        throw new HttpException({ code: 'MEDIA_LIVE_FETCH_HOLD', message: 'Làm mới tệp nhị phân từ nguồn ngoài đang bị khóa dưới cổng O-MEDIA HOLD.' }, 403);
      }
      return await this.store.refreshFromUpstream(ctx, assetId, async () => body.freshUrl!, {
        allowLoopbackForSynthetic,
        ttlSeconds: body.ttlSeconds,
      });
    } catch (err) {
      this.mapError(err);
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
