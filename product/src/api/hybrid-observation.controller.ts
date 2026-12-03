import {Body,Controller,Get,Header,Headers,HttpCode,HttpException,Inject,Optional,Param,Post} from '@nestjs/common';
import {RouteConfig} from '@nestjs/platform-fastify';
import {IntegrationIntake} from '../application/integration/intake';
import {IntegrationError, type IntegrationScope} from '../ports/integration';
import {HYBRID_FIXTURE_READER, type HybridFixtureReader} from '../ports/hybrid-fixture-reader';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { decodeMessengerFixture } from './messenger-fixture-webhook';
import { isObject } from '../application/integration/config';
import { readZaloFixtureWebhook } from './zalo-oa-fixture-webhook';

function readWebhookCapture(body: unknown) {
  if (!isObject(body) || Object.keys(body).sort().join() !== 'captureId,enrollmentId,payloadBase64,sequence' ||
      typeof body.captureId !== 'string' || typeof body.enrollmentId !== 'string' ||
      typeof body.payloadBase64 !== 'string' || typeof body.sequence !== 'number' ||
      !Number.isSafeInteger(body.sequence) || body.sequence < 1) throw new IntegrationError('INPUT_INVALID', 400);
  const raw = Buffer.from(body.payloadBase64, 'base64');
  if (raw.length === 0 || raw.length > 32 * 1024 || raw.toString('base64') !== body.payloadBase64) throw new IntegrationError('INPUT_INVALID', 400);
  return { input: { enrollmentId: body.enrollmentId, captureId: body.captureId, sequence: body.sequence }, raw };
}

function assertMessengerFixture() {
  if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' ||
      process.env.MESSENGER_WEBHOOK_FIXTURE_ENABLED !== 'true' ||
      /^(prod|production|pilot)$/iu.test((process.env.APP_MODE ?? '').trim())) throw new IntegrationError('HYBRID_DISABLED', 404);
}

function messengerParticipant(scope: IntegrationScope) {
  const raw = process.env.MESSENGER_FIXTURE_PARTICIPANTS_JSON;
  if (!raw || Buffer.byteLength(raw) > 16_384) throw new IntegrationError('AIL_CONFIGURATION', 503);
  let bindings: unknown;
  try { bindings = JSON.parse(raw); } catch { throw new IntegrationError('AIL_CONFIGURATION', 503); }
  if (!Array.isArray(bindings) || bindings.length > 25) throw new IntegrationError('AIL_CONFIGURATION', 503);
  const matching = bindings.filter(row => isObject(row) && row.workspaceId === scope.workspaceId &&
    row.connectionId === scope.connectionId && row.pageId === scope.pageId && row.conversationId === scope.target?.conversationId);
  const participant = matching[0]?.participantId;
  if (matching.length !== 1 || typeof participant !== 'string' || !/^fixture-[\w-]{1,100}$/u.test(participant) ||
      bindings.some(row => isObject(row) && row.workspaceId === scope.workspaceId && row.pageId === scope.pageId &&
        row.participantId === participant && row.conversationId !== scope.target?.conversationId)) {
    throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
  }
  return participant;
}

/** Minimized fixture observations reuse signed enrollment and the existing durable receipt path. */
@Controller('hybrid')
export class HybridObservationController {
  constructor(@Inject(IntegrationIntake) private readonly intake:IntegrationIntake,@Optional() @Inject(HYBRID_FIXTURE_READER) private readonly reader?:HybridFixtureReader) {}
  @RouteConfig({bodyLimit:8192}) @Post('observations')
  async append(@Headers('authorization') auth:unknown,@Body() body:unknown) {
    try {const ack=await this.intake.appendHybrid(auth,body);return {...ack,completeness:'UNKNOWN'};}
    catch(error){if(error instanceof IntegrationError)throw new HttpException({code:error.code},error.status);throw new HttpException({code:'INTAKE_UNAVAILABLE'},503);}
  }
  @RouteConfig({bodyLimit:48 * 1024}) @HttpCode(201) @Header('Cache-Control', 'no-store') @Post('messenger/webhook')
  async messengerWebhook(@Headers('authorization') auth: unknown, @Headers('x-hub-signature-256') signature: unknown,
      @Body() body: unknown) {
    try {
      assertMessengerFixture();
      const { input, raw } = readWebhookCapture(body);
      const secret = process.env.MESSENGER_WEBHOOK_FIXTURE_SECRET;
      if (!secret || Buffer.byteLength(secret) < 32 || Buffer.byteLength(secret) > 4096) throw new IntegrationError('AIL_CONFIGURATION', 503);
      const expected = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
      if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/u.test(signature) ||
          !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new IntegrationError('INVALID_SIGNATURE', 401);
      let providerEvent: unknown;
      try { providerEvent = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
      catch { throw new IntegrationError('WEBHOOK_REJECTED', 400); }
      return { ...await this.intake.appendMessengerWebhook(auth, input,
        scope => decodeMessengerFixture(providerEvent, { pageId: scope.pageId, participantId: messengerParticipant(scope) })), completeness: 'UNKNOWN' };
    } catch(error) {
      if(error instanceof IntegrationError) throw new HttpException({code:error.code},error.status);
      throw new HttpException({code:'INTAKE_UNAVAILABLE'},503);
    }
  }
  @RouteConfig({bodyLimit:48 * 1024}) @HttpCode(201) @Header('Cache-Control', 'no-store') @Post('zalo-oa/webhook')
  async zaloOaWebhook(@Headers('authorization') auth: unknown, @Headers('x-zevent-signature') signature: unknown,
      @Body() body: unknown) {
    try {
      if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' ||
          process.env.ZALO_OA_WEBHOOK_FIXTURE_ENABLED !== 'true' ||
          /^(prod|production|pilot)$/iu.test((process.env.APP_MODE ?? '').trim())) throw new IntegrationError('HYBRID_DISABLED', 404);
      const { input, raw } = readWebhookCapture(body);
      const decode = readZaloFixtureWebhook(raw, signature, process.env);
      return { ...await this.intake.appendZaloOaWebhook(auth, input, decode), completeness: 'UNKNOWN' };
    } catch(error) {
      if(error instanceof IntegrationError) throw new HttpException({code:error.code},error.status);
      throw new HttpException({code:'INTAKE_UNAVAILABLE'},503);
    }
  }
  @Header('Cache-Control', 'no-store') @Get('messenger/reconciliation')
  async messengerReconciliation(@Headers('authorization') auth: unknown) {
    try {
      assertMessengerFixture();
      return await this.intake.reconcileMessenger(auth);
    } catch(error) {
      if(error instanceof IntegrationError) throw new HttpException({code:error.code},error.status);
      throw new HttpException({code:'RECONCILIATION_UNAVAILABLE'},503);
    }
  }
  @RouteConfig({bodyLimit:4096}) @HttpCode(201) @Header('Cache-Control', 'no-store') @Post('provider-read')
  async providerRead(@Headers('authorization') auth:unknown,@Body() body:unknown) {
    try {if(!this.reader)throw new IntegrationError('HYBRID_READ_UNAVAILABLE',503);return {...await this.intake.appendHybridProvider(auth,body,this.reader),completeness:'UNKNOWN'};}
    catch(error){if(error instanceof IntegrationError)throw new HttpException({code:error.code},error.status);throw new HttpException({code:'PROVIDER_READ_FAILED'},502);}
  }
  @Header('Cache-Control', 'no-store') @Get('messenger/messages/:messageId')
  async messengerMessageContext(@Headers('authorization') auth: unknown, @Param('messageId') messageId: string) {
    try {
      assertMessengerFixture();
      return await this.intake.messengerMessageContext(auth, messageId);
    } catch (error) {
      if (error instanceof IntegrationError) throw new HttpException({code:error.code},error.status);
      throw new HttpException({code:'RECONCILIATION_UNAVAILABLE'},503);
    }
  }
  @RouteConfig({bodyLimit:4096}) @HttpCode(201) @Header('Cache-Control', 'no-store') @Post('pancake-pos/order-context')
  async posOrderContext(@Headers('authorization') auth: unknown, @Body() body: unknown) {
    try {
      if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' ||
          process.env.PANCAKE_POS_CONTEXT_FIXTURE_ENABLED !== 'true' ||
          /^(prod|production|pilot)$/iu.test((process.env.APP_MODE ?? '').trim())) throw new IntegrationError('HYBRID_DISABLED', 404);
      if (!this.reader) throw new IntegrationError('HYBRID_READ_UNAVAILABLE', 503);
      return await this.intake.readPosOrderContext(auth, body, this.reader);
    } catch (error) {
      if (error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'PROVIDER_READ_FAILED' }, 502);
    }
  }
  @RouteConfig({bodyLimit:4096}) @HttpCode(201) @Header('Cache-Control', 'no-store') @Post('pancake/technical-history')
  async pancakeTechnicalHistory(@Headers('authorization') auth: unknown, @Body() body: unknown) {
    try {
      if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' ||
          process.env.PANCAKE_TECHNICAL_HISTORY_ENABLED !== 'true' ||
          /^(prod|production|pilot)$/iu.test((process.env.APP_MODE ?? '').trim())) throw new IntegrationError('HYBRID_DISABLED', 404);
      if (!this.reader) throw new IntegrationError('HYBRID_READ_UNAVAILABLE', 503);
      return { ...await this.intake.acquirePancakeTechnicalHistory(auth, body, this.reader), completeness: 'UNKNOWN' };
    } catch (error) {
      if (error instanceof IntegrationError) throw new HttpException({ code: error.code }, error.status);
      throw new HttpException({ code: 'PROVIDER_READ_FAILED' }, 502);
    }
  }
  @Header('Cache-Control', 'no-store') @Get('reconciliation')
  async reconciliation(@Headers('authorization') auth:unknown) {
    try{return await this.intake.reconcileHybrid(auth);}
    catch(error){if(error instanceof IntegrationError)throw new HttpException({code:error.code},error.status);throw new HttpException({code:'RECONCILIATION_UNAVAILABLE'},503);}
  }
}
