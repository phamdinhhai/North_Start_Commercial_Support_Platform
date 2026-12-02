import { Body, Controller, Header, Headers, HttpCode, HttpException, Inject, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { isId, isObject, loadConfig } from '../application/integration/config';
import { IntegrationIntake } from '../application/integration/intake';
import { verify } from '../application/integration/token';
import { IntegrationError } from '../ports/integration';
import { FixtureReadBudget } from '../ports/fixture-read-budget';
import { META_LEAD_ADS_FIXTURE_FACTORY, MetaLeadAdsReadError, type MetaLeadAdsFixtureFactory } from '../ports/meta-lead-ads-fixture';
import { resolveMetaLeadAdsFixture } from './meta-lead-ads-fixture.config';

const maxWebhookBytes = 32 * 1024;
const maxBase64 = Math.ceil(maxWebhookBytes / 3) * 4;

function parseBody(input: unknown): { enrollmentId: string; captureId: string; sequence: number; raw: Buffer } {
  if (!isObject(input) || Object.keys(input).sort().join() !== 'captureId,enrollmentId,payloadBase64,sequence' ||
    !isId(input.enrollmentId) || !isId(input.captureId) || typeof input.sequence !== 'number' ||
    !Number.isSafeInteger(input.sequence) || input.sequence < 1 || typeof input.payloadBase64 !== 'string' ||
    input.payloadBase64.length === 0 || input.payloadBase64.length > maxBase64) {
    throw new IntegrationError('INPUT_INVALID', 400);
  }
  const raw = Buffer.from(input.payloadBase64, 'base64');
  if (raw.length > maxWebhookBytes || raw.toString('base64') !== input.payloadBase64) {
    throw new IntegrationError('INPUT_INVALID', 400);
  }
  return { enrollmentId: input.enrollmentId, captureId: input.captureId, sequence: input.sequence, raw };
}

function httpError(error: unknown): HttpException {
  if (error instanceof IntegrationError) return new HttpException({ code: error.code }, error.status);
  if (error instanceof MetaLeadAdsReadError) {
    if (error.code === 'INVALID_SIGNATURE') return new HttpException({ code: error.code }, 401);
    if (error.code === 'INVALID_WEBHOOK') return new HttpException({ code: error.code }, 400);
    if (error.code === 'SCOPE_MISMATCH') return new HttpException({ code: error.code }, 403);
    if (error.code === 'RATE_LIMITED') return new HttpException({ code: 'PROVIDER_RATE_LIMITED' }, 429);
    if (error.code === 'FORBIDDEN' || error.code === 'AUTH_EXPIRED') {
      return new HttpException({ code: 'PROVIDER_ACCESS_DENIED' }, 403);
    }
    if (error.code === 'INVALID_CONFIG' || error.code === 'PROVIDER_UNAVAILABLE') {
      return new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }
  return new HttpException({ code: 'PROVIDER_READ_FAILED' }, 502);
}

/** Local fixture ingress for one signed Lead Ads event and the associated SDK read. */
@Controller('hybrid/meta-lead-ads')
export class MetaLeadAdsFixtureController {
  private readonly budget = new FixtureReadBudget();
  constructor(
    @Inject(IntegrationIntake) private readonly intake: IntegrationIntake,
    @Inject(META_LEAD_ADS_FIXTURE_FACTORY) private readonly factory: MetaLeadAdsFixtureFactory,
  ) {}

  @Post('fixture')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 48 * 1024 })
  async read(
    @Headers('authorization') authorization: unknown,
    @Headers('x-hub-signature-256') signature: unknown,
    @Body() input: unknown,
  ) {
    try {
      const env = process.env;
      if (env.HYBRID_FIXTURE_ENABLED !== 'true') throw new IntegrationError('HYBRID_DISABLED', 404);
      const claim = verify(authorization, loadConfig(env));
      const { scope } = claim;
      const { raw, ...receiptInput } = parseBody(input);
      if (receiptInput.enrollmentId !== claim.id) throw new IntegrationError('ENROLLMENT_MISMATCH', 401);
      const target = scope.target;
      const leadAlias = target?.leadId;
      const leadId = /^fixture-([1-9]\d{0,19})$/u.exec(leadAlias ?? '')?.[1];
      if (scope.providerSurface !== 'meta-lead-ads' || !target || Object.keys(target).join() !== 'leadId' ||
        !leadAlias || !leadId) throw new IntegrationError('SCOPE_MISMATCH', 403);

      const fixture = resolveMetaLeadAdsFixture(env.META_LEAD_ADS_FIXTURES_JSON, scope);
      const connector = this.factory(fixture);
      // Verify even when the durable intake classifies a capture as a replay.
      const readLead = connector.prepareSingleLead(raw, signature, leadId);
      const ack = await this.intake.appendHybridProvider(authorization, receiptInput, {
        read: async (currentScope, beforeDispatch) => {
          if (JSON.stringify(currentScope) !== JSON.stringify(scope)) {
            throw new IntegrationError('SCOPE_MISMATCH', 403);
          }
          await beforeDispatch?.();
          this.budget.consume(scope);
          const lead = await readLead();
          return {
            native: { accountId: scope.accountId, leadId: leadAlias },
            facts: { providerResourceId: lead.leadId, formId: lead.formId, createdAt: lead.createdAt },
          };
        },
      }, fixture.formId);
      return { ...ack, completeness: 'UNKNOWN' };
    } catch (error) {
      throw httpError(error);
    }
  }
}
