import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Param, Post, Req } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { IntegrationIntake } from '../application/integration/intake';
import { IntegrationError } from '../ports/integration';
import { isObject } from '../application/integration/config';
import { SOURCE_FIXTURE_DECODER, type SourceFixtureDecoder } from '../ports/source-fixture-decoder';
import type { SourceObservation } from '../ports/source-observation';
import { pancakeMessageMetadata, type PancakeMessageMetadata } from '../ports/pancake-message-sighting';
import {
  PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
  PANCAKE_CHAT_WEBHOOK_ACK_DEADLINE_MS,
  PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE,
  PANCAKE_CHAT_WEBHOOK_EVENTS,
  type NativePancakeChatWebhookAdmissionResult,
  type PancakeChatWebhookAdmissionStore,
  type PancakeChatWebhookAtomicResult,
  type PancakeChatWebhookBinding,
  type PancakeChatWebhookDurableRecord,
  type PancakeChatWebhookEventType,
} from '../ports/pancake-webhook';
export {
  PANCAKE_CHAT_OFFICIAL_SOURCE_IP,
  PANCAKE_CHAT_WEBHOOK_ACK_DEADLINE_MS,
  PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE,
  PANCAKE_CHAT_WEBHOOK_EVENTS,
  type NativePancakeChatWebhookAdmissionResult,
  type PancakeChatWebhookAdmissionStore,
  type PancakeChatWebhookAtomicResult,
  type PancakeChatWebhookBinding,
  type PancakeChatWebhookDurableRecord,
  type PancakeChatWebhookEventType,
} from '../ports/pancake-webhook';

const OFFICIAL_CHAT_EVENT_SET: ReadonlySet<string> = new Set(PANCAKE_CHAT_WEBHOOK_EVENTS);
const MIN_CALLBACK_SECRET_BYTES = 32;

export class InMemoryPancakeChatWebhookAdmissionStore implements PancakeChatWebhookAdmissionStore {
  private readonly bindings = new Map<string, PancakeChatWebhookBinding>();
  private readonly requestIds = new Set<string>();
  private readonly convVersions = new Map<string, number>();
  readonly admissions: PancakeChatWebhookDurableRecord[] = [];

  registerBinding(binding: PancakeChatWebhookBinding): void {
    this.bindings.set(binding.connectionId, binding);
  }
  async getBinding(connectionId: string): Promise<PancakeChatWebhookBinding | null> {
    return this.bindings.get(connectionId) ?? null;
  }
  async hasRequestId(workspaceId: string, connectionId: string, requestId: string): Promise<boolean> {
    return this.requestIds.has(`${workspaceId}:${connectionId}:${requestId}`);
  }
  async getConversationVersion(workspaceId: string, connectionId: string, conversationId: string): Promise<number | null> {
    return this.convVersions.get(`${workspaceId}:${connectionId}:${conversationId}`) ?? null;
  }
  async persistAdmission(record: PancakeChatWebhookDurableRecord): Promise<void> {
    if (record.requestId) this.requestIds.add(`${record.workspaceId}:${record.connectionId}:${record.requestId}`);
    if (record.eventType === 'conversation' && record.conversationId && record.version !== null) {
      const key = `${record.workspaceId}:${record.connectionId}:${record.conversationId}`;
      const prev = this.convVersions.get(key);
      if (prev === undefined || record.version > prev) this.convVersions.set(key, record.version);
    }
    this.admissions.push(record);
  }
}

export function normalizeClientIp(rawIp: string | undefined): string {
  const trimmed = (rawIp ?? '').split(',')[0]?.trim() ?? '';
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/** Only honours X-Forwarded-For when the direct socket peer is an explicitly configured trusted proxy. */
export function resolveTrustedWebhookClientIp(
  remoteSocketIp: string | undefined,
  forwardedForHeader: string | string[] | undefined,
  trustedProxyIps?: readonly string[],
): string {
  const peer = normalizeClientIp(remoteSocketIp);
  if (!trustedProxyIps || trustedProxyIps.length === 0) return peer;
  const trusted = new Set(trustedProxyIps.map((ip) => normalizeClientIp(ip)).filter(Boolean));
  if (!peer || !trusted.has(peer)) return peer;
  const headerStr = Array.isArray(forwardedForHeader) ? forwardedForHeader.join(',') : (forwardedForHeader ?? '');
  const hops = headerStr.split(',').map((h) => normalizeClientIp(h)).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    if (!trusted.has(hops[i]!)) return hops[i]!;
  }
  return peer;
}

export function redactWebhookCallbackPath(pathOrUrl: string): string {
  return pathOrUrl.replace(/(\/chat-webhook\/[^/?#]+\/)([^/?#]+)/gi, '$1[REDACTED]');
}

function assertTimingSafeSecret(provided: unknown, binding: Pick<PancakeChatWebhookBinding, 'callbackPathSecret' | 'callbackSecretHash'>): void {
  if (typeof provided !== 'string' || Buffer.byteLength(provided, 'utf8') < MIN_CALLBACK_SECRET_BYTES) {
    throw new IntegrationError('INVALID_WEBHOOK_SECRET', 401);
  }
  if (typeof binding.callbackSecretHash === 'string' && /^[0-9a-f]{64}$/i.test(binding.callbackSecretHash)) {
    const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
    const expectedDigest = Buffer.from(binding.callbackSecretHash, 'hex');
    if (providedDigest.length !== expectedDigest.length || !timingSafeEqual(providedDigest, expectedDigest)) {
      throw new IntegrationError('INVALID_WEBHOOK_SECRET', 401);
    }
    return;
  }
  const expected = binding.callbackPathSecret;
  if (
    typeof expected !== 'string' ||
    Buffer.byteLength(expected, 'utf8') < MIN_CALLBACK_SECRET_BYTES ||
    Buffer.byteLength(provided, 'utf8') !== Buffer.byteLength(expected, 'utf8') ||
    !timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'))
  ) {
    throw new IntegrationError('INVALID_WEBHOOK_SECRET', 401);
  }
}

function extractChatWebhookString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 200 && !/[\x00-\x1f\x7f]/.test(trimmed) ? trimmed : null;
}

function extractChatWebhookPageId(body: Record<string, unknown>): string | null {
  const data = isObject(body.data) ? body.data : null;
  const conv = data && isObject(data.conversation) ? data.conversation : null;
  const msg = data && isObject(data.message) ? data.message : null;
  return extractChatWebhookString(body.page_id ?? data?.page_id ?? conv?.page_id ?? msg?.page_id);
}

/**
 * Native Pancake Chat webhook admission boundary matching pinned webhook.yaml:
 * - 5 official events: messaging, conversation, post, subscription, connect_status
 * - Timing-safe per-connection callback path secret + optional source IP allowlist (203.171.22.6)
 * - Fail-closed page_id tenant binding
 * - request_id idempotency + monotonic conversation version deduplication (version > lastProcessedVersion)
 * - Durable admission within <5s ACK deadline; never reuses POS HMAC secret contract.
 */
export async function admitNativePancakeChatWebhook(input: {
  readonly store: PancakeChatWebhookAdmissionStore;
  readonly connectionId: string;
  readonly callbackSecret: string;
  readonly sourceIp?: string;
  readonly forwardedFor?: string | string[];
  readonly trustedProxyIps?: readonly string[];
  readonly payload: unknown;
  readonly ackDeadlineMs?: number;
  readonly now?: () => Date;
}): Promise<NativePancakeChatWebhookAdmissionResult> {
  const startedAt = Date.now();
  const deadlineMs = Math.min(PANCAKE_CHAT_WEBHOOK_ACK_DEADLINE_MS, Math.max(50, input.ackDeadlineMs ?? PANCAKE_CHAT_WEBHOOK_ACK_DEADLINE_MS));
  const binding = await input.store.getBinding(input.connectionId);
  if (!binding || binding.status !== 'active') throw new IntegrationError('WEBHOOK_BINDING_NOT_FOUND', 404);
  assertTimingSafeSecret(input.callbackSecret, binding);

  if (binding.enforceSourceIpAllowlist === true) {
    const allowedIps = binding.allowedSourceIps && binding.allowedSourceIps.length > 0
      ? binding.allowedSourceIps
      : [PANCAKE_CHAT_OFFICIAL_SOURCE_IP];
    const effectiveProxyList = binding.trustedProxyIps ?? input.trustedProxyIps;
    const normalizedIp = input.forwardedFor !== undefined
      ? resolveTrustedWebhookClientIp(input.sourceIp, input.forwardedFor, effectiveProxyList)
      : normalizeClientIp(input.sourceIp);
    if (!normalizedIp || !allowedIps.includes(normalizedIp)) {
      throw new IntegrationError('WEBHOOK_SOURCE_IP_DENIED', 403);
    }
  }

  if (!isObject(input.payload)) throw new IntegrationError('INPUT_INVALID', 400);
  const rawEventType = extractChatWebhookString(input.payload.type ?? input.payload.event_type ?? input.payload.event);
  if (!rawEventType || !OFFICIAL_CHAT_EVENT_SET.has(rawEventType)) {
    throw new IntegrationError('UNSUPPORTED_WEBHOOK_EVENT', 400);
  }
  const eventType = rawEventType as PancakeChatWebhookEventType;

  const pageId = extractChatWebhookPageId(input.payload);
  if (!pageId || pageId !== binding.boundPageId) {
    throw new IntegrationError('WEBHOOK_PAGE_BINDING_MISMATCH', 403);
  }

  const data = isObject(input.payload.data) ? input.payload.data : null;
  const conv = data && isObject(data.conversation) ? data.conversation : null;
  const requestId = extractChatWebhookString(input.payload.request_id ?? data?.request_id);
  const conversationId = extractChatWebhookString(
    input.payload.conversation_id ?? (eventType === 'conversation' ? input.payload.id : undefined) ?? data?.conversation_id ?? conv?.id ?? (eventType === 'conversation' ? data?.id : undefined),
  );
  const rawVersion = input.payload.version ?? data?.version ?? conv?.version;
  let version: number | null = null;
  if (eventType === 'conversation') {
    if (typeof rawVersion !== 'number' || !Number.isSafeInteger(rawVersion) || rawVersion < 0) {
      throw new IntegrationError('INVALID_CONVERSATION_VERSION', 400);
    }
    if (!conversationId) throw new IntegrationError('INPUT_INVALID', 400);
    version = rawVersion;
  }

  const runDurableAdmission = async (): Promise<NativePancakeChatWebhookAdmissionResult> => {
    const payloadDigest = createHash('sha256').update(JSON.stringify(input.payload), 'utf8').digest('hex');
    const admissionId = `pk-wh-${createHash('sha256').update(`${binding.workspaceId}\0${binding.connectionId}\0${eventType}\0${requestId ?? payloadDigest}\0${version ?? ''}`, 'utf8').digest('hex').slice(0, 24)}`;
    const receivedAt = (input.now ? input.now() : new Date()).toISOString();
    const durableRecord: PancakeChatWebhookDurableRecord = {
      admissionId, workspaceId: binding.workspaceId, connectionId: binding.connectionId,
      pageId, eventType, requestId, conversationId, version, payloadDigest, receivedAt,
      protectedPayload: Object.freeze({ ...(input.payload as Record<string, unknown>) }),
    };

    if (input.store.admitAtomic) {
      const atomic = await input.store.admitAtomic(durableRecord);
      return {
        accepted: atomic.disposition !== 'stale_version_ignored',
        disposition: atomic.disposition,
        eventType, pageId, requestId, conversationId, version,
        ...(atomic.lastProcessedVersion !== undefined ? { lastProcessedVersion: atomic.lastProcessedVersion } : {}),
        admissionId: atomic.disposition === 'admitted' ? admissionId : null,
        queuedJobId: atomic.queuedJobId ?? null,
        ackWithinMs: Date.now() - startedAt,
        completeness: 'UNKNOWN', verification: 'UNVERIFIED',
      };
    }

    if (requestId && (await input.store.hasRequestId(binding.workspaceId, binding.connectionId, requestId))) {
      return {
        accepted: true, disposition: 'duplicate_request_id', eventType, pageId, requestId,
        conversationId, version, admissionId: null, ackWithinMs: Date.now() - startedAt,
        completeness: 'UNKNOWN', verification: 'UNVERIFIED',
      };
    }

    if (eventType === 'conversation' && conversationId && version !== null) {
      const lastVersion = await input.store.getConversationVersion(binding.workspaceId, binding.connectionId, conversationId);
      if (lastVersion !== null && version <= lastVersion) {
        return {
          accepted: false, disposition: 'stale_version_ignored', eventType, pageId, requestId,
          conversationId, version, lastProcessedVersion: lastVersion, admissionId: null,
          ackWithinMs: Date.now() - startedAt, completeness: 'UNKNOWN', verification: 'UNVERIFIED',
        };
      }
    }

    await input.store.persistAdmission(durableRecord);
    return {
      accepted: true, disposition: 'admitted', eventType, pageId, requestId,
      conversationId, version, admissionId, ackWithinMs: Date.now() - startedAt,
      completeness: 'UNKNOWN', verification: 'UNVERIFIED',
    };
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runDurableAdmission(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new IntegrationError('WEBHOOK_ACK_DEADLINE_EXCEEDED', 503)), deadlineMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const MAX = 32 * 1024;
function assertFixtureEnabled() {
  const mode = (process.env.APP_MODE ?? '').trim().toLowerCase();
  if (process.env.PANCAKE_WEBHOOK_FIXTURE_ENABLED !== 'true' ||
      process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' ||
      (mode !== '' && mode !== 'test')) {
    throw new IntegrationError('HYBRID_DISABLED', 404);
  }
}

function fixtureSecret() {
  assertFixtureEnabled();
  const secret = process.env.PANCAKE_WEBHOOK_FIXTURE_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32 || Buffer.byteLength(secret) > 4096) throw new IntegrationError('AIL_CONFIGURATION', 503);
  return secret;
}

function signature(raw: Buffer, value: unknown, secret: string) {
  const expected = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  if (typeof value !== 'string' || Buffer.byteLength(value) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(value), Buffer.from(expected))) throw new IntegrationError('INVALID_SIGNATURE', 401);
}

/** The legacy decoder receives only its existing fixture shape. */
function splitWebhookMessage(fixture: unknown): { fixture: unknown; metadata: PancakeMessageMetadata } {
  if (!isObject(fixture) || !isObject(fixture.payload) || !isObject(fixture.payload.data) ||
      !isObject(fixture.payload.data.message)) return { fixture, metadata: {} };
  const { data } = fixture.payload;
  const message = fixture.payload.data.message;
  const { has_phone: _phone, phone_info: _phoneInfo, attachments: _attachments, parent_id: _parent,
    from: _sender, original_message: _originalText, ...legacyMessage } = message;
  return {
    fixture: { ...fixture, payload: { ...fixture.payload, data: { ...data, message: legacyMessage } } },
    metadata: message.is_removed === true ? {} : pancakeMessageMetadata(message),
  };
}

@Controller('hybrid/pancake')
export class PancakeWebhookController {
  constructor(
    @Optional() @Inject(IntegrationIntake) private readonly intake?: IntegrationIntake,
    @Optional() @Inject(SOURCE_FIXTURE_DECODER) private readonly decoder?: SourceFixtureDecoder,
    @Optional() @Inject(PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE) private readonly nativeStore?: PancakeChatWebhookAdmissionStore,
  ) {}

  @Post('chat-webhook/:connectionId/:callbackSecret')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 64 * 1024 })
  async receiveNativeChatWebhook(
    @Param('connectionId') connectionId: string,
    @Param('callbackSecret') callbackSecret: string,
    @Req() req: { readonly ip?: string; readonly headers?: Record<string, string | string[] | undefined> },
    @Body() payload: unknown,
  ): Promise<NativePancakeChatWebhookAdmissionResult> {
    try {
      if (!this.nativeStore) throw new IntegrationError('WEBHOOK_ADMISSION_NOT_CONFIGURED', 404);
      const trustedProxyIps = (process.env.WEBHOOK_TRUSTED_PROXY_IPS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const result = await admitNativePancakeChatWebhook({
        store: this.nativeStore,
        connectionId,
        callbackSecret,
        sourceIp: req?.ip,
        forwardedFor: req?.headers?.['x-forwarded-for'],
        trustedProxyIps,
        payload,
      });
      await this.nativeStore.recordDeliveryHealth?.(connectionId, true, new Date().toISOString());
      return result;
    } catch (error) {
      await this.nativeStore?.recordDeliveryHealth?.(connectionId, false, new Date().toISOString()).catch(() => undefined);
      if (error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'INTAKE_UNAVAILABLE' }, 503);
    }
  }

  @Get('message-reconciliation')
  @Header('Cache-Control', 'no-store')
  async reconcile(@Headers('authorization') authorization: unknown) {
    try {
      assertFixtureEnabled();
      if (!this.intake) throw new IntegrationError('HYBRID_DISABLED', 404);
      return await this.intake.reconcilePancakeMessageHistory(authorization);
    } catch (error) {
      if (error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'RECONCILIATION_UNAVAILABLE' }, 503);
    }
  }

  @Get('technical-message-reconciliation')
  @Header('Cache-Control', 'no-store')
  async reconcileTechnical(@Headers('authorization') authorization: unknown) {
    try {
      assertFixtureEnabled();
      if (process.env.PANCAKE_TECHNICAL_HISTORY_ENABLED !== 'true' || !this.intake) throw new IntegrationError('HYBRID_DISABLED', 404);
      return await this.intake.reconcilePancakeMessageHistory(authorization, true);
    } catch (error) {
      if (error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'RECONCILIATION_UNAVAILABLE' }, 503);
    }
  }

  @Post('webhook')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 48 * 1024 })
  async receive(@Headers('authorization') authorization: unknown, @Headers('x-pancake-signature') sig: unknown, @Body() input: unknown) {
    try {
      const secret = fixtureSecret();
      if (!this.intake || !this.decoder) throw new IntegrationError('HYBRID_DISABLED', 404);
      if (!isObject(input) || Object.keys(input).sort().join() !== 'captureId,enrollmentId,payloadBase64,sequence' ||
          typeof input.captureId !== 'string' || typeof input.enrollmentId !== 'string' ||
          !Number.isSafeInteger(input.sequence) || (input.sequence as number) < 1 || typeof input.payloadBase64 !== 'string' ||
          input.payloadBase64.length === 0 || input.payloadBase64.length > Math.ceil(MAX / 3) * 4) throw new IntegrationError('INPUT_INVALID', 400);
      const raw = Buffer.from(input.payloadBase64, 'base64');
      if (raw.length > MAX || raw.toString('base64') !== input.payloadBase64) throw new IntegrationError('INPUT_INVALID', 400);
      signature(raw, sig, secret);
      let event: SourceObservation;
      let metadata: PancakeMessageMetadata;
      try {
        const parsed = splitWebhookMessage(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)));
        event = this.decoder.decode('pancake', parsed.fixture);
        metadata = parsed.metadata;
      }
      catch { throw new IntegrationError('WEBHOOK_REJECTED', 400); }
      const ack = await this.intake.appendPancakeWebhook(authorization, {
        enrollmentId: input.enrollmentId, captureId: input.captureId, sequence: input.sequence as number,
      }, event, metadata);
      return { ...ack, completeness: 'UNKNOWN', verification: 'UNVERIFIED' };
    } catch (error) {
      if (error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'INTAKE_UNAVAILABLE' }, 503);
    }
  }
}
