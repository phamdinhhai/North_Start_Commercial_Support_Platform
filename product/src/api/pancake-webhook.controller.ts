import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { IntegrationIntake } from '../application/integration/intake';
import { IntegrationError } from '../ports/integration';
import { isObject } from '../application/integration/config';
import { SOURCE_FIXTURE_DECODER, type SourceFixtureDecoder } from '../ports/source-fixture-decoder';
import type { SourceObservation } from '../ports/source-observation';
import { pancakeMessageMetadata, type PancakeMessageMetadata } from '../ports/pancake-message-sighting';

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
  constructor(@Inject(IntegrationIntake) private readonly intake: IntegrationIntake,
    @Inject(SOURCE_FIXTURE_DECODER) private readonly decoder: SourceFixtureDecoder) {}

  @Get('message-reconciliation')
  @Header('Cache-Control', 'no-store')
  async reconcile(@Headers('authorization') authorization: unknown) {
    try {
      assertFixtureEnabled();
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
      if (process.env.PANCAKE_TECHNICAL_HISTORY_ENABLED !== 'true') throw new IntegrationError('HYBRID_DISABLED', 404);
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
