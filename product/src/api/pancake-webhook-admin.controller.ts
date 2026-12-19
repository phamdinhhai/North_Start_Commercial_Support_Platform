import { Body, Controller, Get, Header, Headers, HttpException, Inject, Optional, Param, Post } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
  PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE,
  PANCAKE_CHAT_WEBHOOK_EVENTS,
  PANCAKE_CHAT_WEBHOOK_SINGLE_SLOT_DISCLOSURE,
  type PancakeChatWebhookAdmissionStore,
  type PancakeChatWebhookEventType,
} from '../ports/pancake-webhook';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { SourceIntegrationError } from '../ports/source-observation';

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const ALLOWED_EVENTS = new Set<string>(PANCAKE_CHAT_WEBHOOK_EVENTS);
const MIN_SECRET_LENGTH = 32;

/**
 * Admin management API for durable Pancake Chat webhook bindings (`pancake_webhook_binding`).
 * Persists only SHA-256 secret hashes, enforces Pancake official source IP allowlist (`203.171.22.6`),
 * and discloses Pancake's 1-webhook-slot-per-page constraint.
 */
@Controller('integrations/pancake/webhooks')
export class PancakeWebhookAdminController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE) private readonly store?: PancakeChatWebhookAdmissionStore,
    @Optional() @Inject(SourceIntegrationService) private readonly source?: SourceIntegrationService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async listBindings(@Headers() headers: Record<string, string | undefined>) {
    const actor = this.requireAdmin(headers);
    if (!this.store?.listWorkspaceBindings) {
      throw new HttpException({ code: 'WEBHOOK_STORE_UNAVAILABLE' }, 503);
    }
    const items = await this.store.listWorkspaceBindings(actor.workspaceId);
    return {
      workspaceId: actor.workspaceId,
      items,
      officialSourceIp: PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
      singleSlotDisclosure: PANCAKE_CHAT_WEBHOOK_SINGLE_SLOT_DISCLOSURE,
    };
  }

  @Post(':connectionId/register')
  @Header('Cache-Control', 'no-store')
  async registerBinding(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ) {
    const actor = this.requireAdmin(headers);
    this.requireUuid(connectionId);
    if (!this.store?.upsertDurableBinding) {
      throw new HttpException({ code: 'WEBHOOK_STORE_UNAVAILABLE' }, 503);
    }
    const rec = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    let pageId = typeof rec.pageId === 'string' && rec.pageId.trim() ? rec.pageId.trim() : '';
    if (this.source) {
      try {
        const conn = await this.source.connection(actor, connectionId);
        if (conn.provider !== 'pancake') {
          throw new HttpException({ code: 'INPUT_INVALID', message: 'Webhook registration requires a Pancake connection' }, 400);
        }
        if (conn.status !== 'active') {
          throw new HttpException({ code: 'CONNECTION_REVOKED', message: 'Connection is not active' }, 409);
        }
        pageId = conn.pageId;
      } catch (err) {
        if (err instanceof HttpException) throw err;
        if (err instanceof SourceIntegrationError) throw new HttpException({ code: err.code }, err.status);
        throw new HttpException({ code: 'CONNECTION_NOT_FOUND' }, 404);
      }
    }
    if (!pageId) {
      throw new HttpException({ code: 'INPUT_INVALID', message: 'pageId could not be resolved for connectionId' }, 400);
    }

    const providedSecret = typeof rec.callbackPathSecret === 'string' ? rec.callbackPathSecret.trim() : '';
    if (providedSecret && Buffer.byteLength(providedSecret, 'utf8') < MIN_SECRET_LENGTH) {
      throw new HttpException({ code: 'INPUT_INVALID', message: `callbackPathSecret must be at least ${MIN_SECRET_LENGTH} bytes` }, 400);
    }
    const callbackPathSecret = providedSecret || randomBytes(32).toString('hex');
    const allowedSourceIps = Array.isArray(rec.allowedSourceIps)
      ? rec.allowedSourceIps.filter((ip): ip is string => typeof ip === 'string' && ip.trim().length > 0).map((ip) => ip.trim())
      : [PANCAKE_CHAT_OFFICIAL_SOURCE_IP];
    const subscribedEvents = Array.isArray(rec.subscribedEvents)
      ? rec.subscribedEvents.filter((ev): ev is PancakeChatWebhookEventType => typeof ev === 'string' && ALLOWED_EVENTS.has(ev))
      : [...PANCAKE_CHAT_WEBHOOK_EVENTS];

    const summary = await this.store.upsertDurableBinding({
      workspaceId: actor.workspaceId,
      connectionId,
      pageId,
      callbackPathSecret,
      allowedSourceIps: allowedSourceIps.length > 0 ? allowedSourceIps : [PANCAKE_CHAT_OFFICIAL_SOURCE_IP],
      subscribedEvents: subscribedEvents.length > 0 ? subscribedEvents : [...PANCAKE_CHAT_WEBHOOK_EVENTS],
      status: 'active',
      createdBy: actor.userId,
    });

    return {
      binding: summary,
      callbackPath: `/v1/hybrid/pancake/chat-webhook/${encodeURIComponent(connectionId)}/${callbackPathSecret}`,
      callbackPathSecret,
      allowedSourceIps: summary.allowedSourceIps,
      subscribedEvents: summary.subscribedEvents,
      singleSlotDisclosure: PANCAKE_CHAT_WEBHOOK_SINGLE_SLOT_DISCLOSURE,
    };
  }

  @Post(':connectionId/pause')
  @Header('Cache-Control', 'no-store')
  async pauseBinding(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string) {
    const actor = this.requireAdmin(headers);
    this.requireUuid(connectionId);
    if (!this.store?.updateBindingStatus) throw new HttpException({ code: 'WEBHOOK_STORE_UNAVAILABLE' }, 503);
    if (this.store.listWorkspaceBindings) {
      const existing = (await this.store.listWorkspaceBindings(actor.workspaceId)).find((b) => b.connectionId === connectionId);
      if (!existing) throw new HttpException({ code: 'WEBHOOK_BINDING_NOT_FOUND' }, 404);
      if (existing.status === 'revoked') {
        throw new HttpException({ code: 'WEBHOOK_REVOKED_REQUIRES_REGISTER', message: 'Revoked webhook bindings cannot be paused or resumed; register a new secret' }, 409);
      }
    }
    const updated = await this.store.updateBindingStatus(actor.workspaceId, connectionId, 'paused');
    if (!updated) throw new HttpException({ code: 'WEBHOOK_BINDING_NOT_FOUND' }, 404);
    return { binding: updated, singleSlotDisclosure: PANCAKE_CHAT_WEBHOOK_SINGLE_SLOT_DISCLOSURE };
  }

  @Post(':connectionId/resume')
  @Header('Cache-Control', 'no-store')
  async resumeBinding(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string) {
    const actor = this.requireAdmin(headers);
    this.requireUuid(connectionId);
    if (!this.store?.updateBindingStatus || !this.store?.listWorkspaceBindings) {
      throw new HttpException({ code: 'WEBHOOK_STORE_UNAVAILABLE' }, 503);
    }
    const existing = (await this.store.listWorkspaceBindings(actor.workspaceId)).find((b) => b.connectionId === connectionId);
    if (!existing) throw new HttpException({ code: 'WEBHOOK_BINDING_NOT_FOUND' }, 404);
    if (existing.status === 'revoked') {
      throw new HttpException({ code: 'WEBHOOK_REVOKED_REQUIRES_REGISTER', message: 'Revoked webhook bindings require fresh registration with a new secret' }, 409);
    }
    const updated = await this.store.updateBindingStatus(actor.workspaceId, connectionId, 'active');
    if (!updated) throw new HttpException({ code: 'WEBHOOK_BINDING_NOT_FOUND' }, 404);
    return { binding: updated, singleSlotDisclosure: PANCAKE_CHAT_WEBHOOK_SINGLE_SLOT_DISCLOSURE };
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revokeBinding(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string) {
    const actor = this.requireAdmin(headers);
    this.requireUuid(connectionId);
    if (!this.store?.updateBindingStatus) throw new HttpException({ code: 'WEBHOOK_STORE_UNAVAILABLE' }, 503);
    const updated = await this.store.updateBindingStatus(actor.workspaceId, connectionId, 'revoked');
    if (!updated) throw new HttpException({ code: 'WEBHOOK_BINDING_NOT_FOUND' }, 404);
    return { binding: updated, singleSlotDisclosure: PANCAKE_CHAT_WEBHOOK_SINGLE_SLOT_DISCLOSURE };
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotateBinding(@Headers() headers: Record<string, string | undefined>, @Param('connectionId') connectionId: string, @Body() body: unknown) {
    return this.registerBinding(headers, connectionId, body);
  }

  private requireAdmin(headers: Record<string, string | undefined>): AuthContext {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new HttpException({ code: 'FORBIDDEN' }, 403);
    return ctx;
  }

  private requireUuid(value: string): void {
    if (!UUID_RE.test(value)) throw new HttpException({ code: 'INPUT_INVALID', message: 'connectionId must be a valid UUID' }, 400);
  }
}
