import { Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Param, Post, Query, Req, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CoreBrainService } from '../application/assist/core-brain.service';
import { MultimodalVisionService } from '../application/assist/multimodal-vision.service';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { DurableAgentRuntimeError } from '../ports/durable-agent-runtime';
import { ModelProviderError } from '../ports/model-provider';
import {
  DURABLE_MEMORY_STORE,
  type DurableMemoryFactKind,
  type DurableMemoryStorePort,
  type DurableMemoryTier,
} from '../ports/wave-b-product-read';

const VALID_TIERS = new Set<DurableMemoryTier>(['working', 'conversational', 'episodic', 'semantic', 'procedural', 'user_org']);
const VALID_FACT_KINDS = new Set<DurableMemoryFactKind>(['verified_fact', 'model_hypothesis', 'operator_preference']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

@Controller('ai-center')
export class AiMemoryAndStreamController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(DURABLE_MEMORY_STORE) private readonly memory?: DurableMemoryStorePort | null,
    @Optional() @Inject(CoreBrainService) private readonly coreBrain?: CoreBrainService,
    @Optional() @Inject(MultimodalVisionService) private readonly vision?: MultimodalVisionService,
  ) {}

  private requireAuthed(headers: Record<string, string | undefined>, roles?: readonly AuthContext['role'][]): AuthContext {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    if (roles && !roles.includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    return ctx;
  }

  @Get('memory')
  @Header('Cache-Control', 'no-store')
  async listMemory(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, string | undefined>) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    if (!this.memory) throw new HttpException({ code: 'MEMORY_UNAVAILABLE' }, 503);
    const tier = query.tier as DurableMemoryTier | undefined;
    if (tier && !VALID_TIERS.has(tier)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const items = await this.memory.list(ctx, {
      ...(tier ? { tier } : {}),
      ...(query.scopeKind ? { scopeKind: query.scopeKind } : {}),
      ...(query.scopeId ? { scopeId: query.scopeId } : {}),
      includeRevoked: query.includeRevoked === 'true',
    });
    return { items };
  }

  @Post('memory')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  async upsertMemory(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    if (!this.memory) throw new HttpException({ code: 'MEMORY_UNAVAILABLE' }, 503);
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const tier = obj.tier as DurableMemoryTier;
    const factKind = (obj.factKind ?? 'operator_preference') as DurableMemoryFactKind;
    const scopeKind = typeof obj.scopeKind === 'string' && obj.scopeKind.trim() ? obj.scopeKind.trim().slice(0, 64) : 'workspace';
    const scopeId = typeof obj.scopeId === 'string' && obj.scopeId.trim() ? obj.scopeId.trim().slice(0, 128) : ctx.workspaceId;
    const memoryKey = typeof obj.memoryKey === 'string' ? obj.memoryKey.trim().slice(0, 128) : '';
    const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 2000) : '';
    if (!VALID_TIERS.has(tier) || !VALID_FACT_KINDS.has(factKind) || !memoryKey || !content) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    // I-09: Only admin/manager may write workspace-wide memory entries
    if (ctx.role !== 'admin' && ctx.role !== 'manager' && scopeKind === 'workspace') {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }
    return this.memory.upsert(ctx, {
      tier, scopeKind, scopeId, memoryKey, factKind, content,
      provenance: obj.provenance && typeof obj.provenance === 'object' ? (obj.provenance as Record<string, unknown>) : { source: 'operator_ui' },
      expiresAt: typeof obj.expiresAt === 'string' ? obj.expiresAt : null,
    });
  }

  @Delete('memory/:memoryId')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async revokeMemory(@Headers() headers: Record<string, string | undefined>, @Param('memoryId') memoryId: string) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    if (!this.memory) throw new HttpException({ code: 'MEMORY_UNAVAILABLE' }, 503);
    if (!UUID_RE.test(memoryId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    const revoked = await this.memory.revoke(ctx, memoryId);
    if (!revoked) throw new HttpException({ code: 'NOT_FOUND' }, 404);
    return { entry: revoked };
  }

  @Post('copilot/stream')
  @RouteConfig({ bodyLimit: 16_384 })
  async streamCopilot(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    if (!this.coreBrain) throw new HttpException({ code: 'CORE_BRAIN_UNAVAILABLE' }, 503);
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
    if (prompt.length < 2 || prompt.length > 600) throw new HttpException({ code: 'INPUT_INVALID' }, 400);

    const abortController = new AbortController();
    req.raw.once('close', () => {
      if (!reply.raw.writableEnded) abortController.abort();
    });

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    const emit = (event: string, data: unknown) => {
      if (!reply.raw.writableEnded) {
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };
    const rawMode = typeof obj.intelligenceMode === 'string' ? obj.intelligenceMode.trim().toLowerCase() : undefined;
    const intelligenceMode = rawMode === 'fast' || rawMode === 'balanced' || rawMode === 'deep' || rawMode === 'research' ? rawMode : undefined;
    emit('stage', { stage: 'planning', draftOnly: true, intelligenceMode: intelligenceMode ?? 'balanced' });
    try {
      const result = await this.coreBrain.ask(ctx, {
        question: prompt,
        ...(intelligenceMode ? { intelligenceMode } : {}),
        ...(typeof obj.maxSteps === 'number' ? { maxToolSteps: Math.min(Math.max(1, obj.maxSteps), 6) } : {}),
        signal: abortController.signal,
        onProgress: (ev) => emit('stage', ev),
      });
      emit('result', result);
      emit('done', {
        runId: result.runId,
        executionMode: result.executionMode,
        verified: result.numericVerification.verified,
      });
    } catch (err: unknown) {
      const code = abortController.signal.aborted
        ? 'CANCELLED'
        : err instanceof DurableAgentRuntimeError || err instanceof ModelProviderError
          ? err.code
          : 'CORE_BRAIN_ERROR';
      emit('error', { code });
    } finally {
      if (!reply.raw.writableEnded) reply.raw.end();
    }
  }

  @Post('vision/analyze-asset')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8_192 })
  async analyzeVisionAsset(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    if (!this.vision) throw new HttpException({ code: 'VISION_UNAVAILABLE' }, 503);
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    try {
      return await this.vision.analyzeAuthorizedAsset(ctx, {
        assetId: typeof obj.assetId === 'string' ? obj.assetId.trim() : '',
        ...(typeof obj.question === 'string' ? { question: obj.question } : {}),
      });
    } catch (err) {
      if (err instanceof DurableAgentRuntimeError || err instanceof ModelProviderError) {
        throw new HttpException({ code: err.code }, err.status);
      }
      if (err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number' && typeof (err as { code?: unknown }).code === 'string') {
        throw new HttpException({ code: String((err as { code: string }).code) }, Number((err as { status: number }).status));
      }
      throw new HttpException({ code: 'VISION_ANALYSIS_FAILED' }, 503);
    }
  }
}
