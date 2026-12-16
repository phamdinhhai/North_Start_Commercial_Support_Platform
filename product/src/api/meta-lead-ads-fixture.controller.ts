import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Param, Post } from '@nestjs/common';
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
const maxRecoveryWindowMs = 7 * 24 * 60 * 60 * 1000;
const BLOCKED_FIXTURE_DEPLOYMENT_MODES = new Set(['pilot', 'staging', 'stage', 'production', 'prod']);

/** Fail closed whenever fixture ingress is disabled or deployed in pilot/staging/production. */
export function assertHybridFixtureAllowed(env: NodeJS.ProcessEnv = process.env): void {
  const deploymentMode = (env.DEPLOYMENT_MODE ?? '').trim().toLowerCase();
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  if (
    env.HYBRID_FIXTURE_ENABLED !== 'true' ||
    nodeEnv === 'production' ||
    BLOCKED_FIXTURE_DEPLOYMENT_MODES.has(deploymentMode)
  ) {
    throw new IntegrationError('HYBRID_DISABLED', 404);
  }
}

function recoveryTime(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)) {
    throw new IntegrationError('INPUT_INVALID', 400);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) throw new IntegrationError('INPUT_INVALID', 400);
  return ms;
}

function leadBinding(authorization: unknown) {
  const env = process.env;
  assertHybridFixtureAllowed(env);
  const claim = verify(authorization, loadConfig(env));
  const { scope } = claim;
  const target = scope.target;
  const leadAlias = target?.leadId;
  const leadId = /^fixture-([1-9]\d{0,19})$/u.exec(leadAlias ?? '')?.[1];
  if (scope.providerSurface !== 'meta-lead-ads' || !target || Object.keys(target).join() !== 'leadId' ||
      !leadAlias || !leadId) throw new IntegrationError('SCOPE_MISMATCH', 403);
  return { claim, scope, leadAlias, leadId, fixture: resolveMetaLeadAdsFixture(env.META_LEAD_ADS_FIXTURES_JSON, scope) };
}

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

  @Get('fixture/observations/:leadId')
  @Header('Cache-Control', 'no-store')
  async qualification(@Headers('authorization') authorization: unknown, @Param('leadId') leadId: string) {
    try {
      const env = process.env;
      assertHybridFixtureAllowed(env);
      const { scope } = verify(authorization, loadConfig(env));
      const formId = /^fixture-([1-9]\d{0,19})$/u.exec(scope.target?.formId ?? '')?.[1];
      if (scope.providerSurface !== 'meta-lead-forms' || !formId || !/^[1-9]\d{0,19}$/u.test(leadId) ||
          resolveMetaLeadAdsFixture(env.META_LEAD_ADS_FIXTURES_JSON, scope).formId !== formId) {
        throw new IntegrationError('SCOPE_MISMATCH', 403);
      }
      return await this.intake.readMetaLeadQualification(authorization, formId, leadId);
    } catch (error) { throw httpError(error); }
  }

  @Get('fixture/observations')
  @Header('Cache-Control', 'no-store')
  async qualificationList(@Headers('authorization') authorization: unknown) {
    try {
      const env = process.env;
      assertHybridFixtureAllowed(env);
      const { scope } = verify(authorization, loadConfig(env));
      const formId = /^fixture-([1-9]\d{0,19})$/u.exec(scope.target?.formId ?? '')?.[1];
      if (scope.providerSurface !== 'meta-lead-forms' || !formId ||
          resolveMetaLeadAdsFixture(env.META_LEAD_ADS_FIXTURES_JSON, scope).formId !== formId) {
        throw new IntegrationError('SCOPE_MISMATCH', 403);
      }
      return await this.intake.listMetaLeadQualifications(authorization, formId);
    } catch (error) { throw httpError(error); }
  }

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
      const { claim, scope, fixture, leadAlias, leadId } = leadBinding(authorization);
      const { raw, ...receiptInput } = parseBody(input);
      if (receiptInput.enrollmentId !== claim.id) throw new IntegrationError('ENROLLMENT_MISMATCH', 401);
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
            facts: { providerResourceId: lead.leadId, formId: lead.formId, createdAt: lead.createdAt, deliverySource: 'SIGNED_WEBHOOK',
              ...(lead.submittedContactFields ? { submittedContactFields: lead.submittedContactFields } : {}),
              ...(fixture.syntheticContactFields && lead.syntheticEmailFixture
                ? { syntheticEmailFixture: lead.syntheticEmailFixture } : {}) },
          };
        },
      }, fixture.formId);
      return { ...ack, completeness: 'UNKNOWN' };
    } catch (error) {
      throw httpError(error);
    }
  }

  @Post('fixture/recover')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  async recover(@Headers('authorization') authorization: unknown, @Body() input: unknown) {
    try {
      const { claim, scope, fixture, leadAlias, leadId } = leadBinding(authorization);
      if (!isObject(input) || Object.keys(input).sort().join() !== 'captureId,enrollmentId,sequence,since,until' ||
          !isId(input.captureId) || !Number.isSafeInteger(input.sequence) || Number(input.sequence) < 1) {
        throw new IntegrationError('INPUT_INVALID', 400);
      }
      if (input.enrollmentId !== claim.id) throw new IntegrationError('ENROLLMENT_MISMATCH', 401);
      const since = recoveryTime(input.since);
      const until = recoveryTime(input.until);
      if (until <= since || until - since > maxRecoveryWindowMs) throw new IntegrationError('INPUT_INVALID', 400);
      const { enrollmentId, captureId, sequence } = input;
      const connector = this.factory(fixture);
      const ack = await this.intake.appendHybridProvider(authorization, { enrollmentId, captureId, sequence }, {
        read: async (currentScope, beforeDispatch) => {
          if (JSON.stringify(currentScope) !== JSON.stringify(scope)) throw new IntegrationError('SCOPE_MISMATCH', 403);
          const check = async () => {
            await beforeDispatch?.();
            const current = resolveMetaLeadAdsFixture(process.env.META_LEAD_ADS_FIXTURES_JSON, scope);
            if (current.baseUrl !== fixture.baseUrl || current.accessToken !== fixture.accessToken || current.formId !== fixture.formId) {
              throw new IntegrationError('PROVIDER_ACCESS_DENIED', 403);
            }
          };
          this.budget.consume(scope);
          const lead = await connector.recoverSingleLead(leadId, since, until, check);
          await check();
          // A bounded miss never establishes absence from provider history.
          if (!lead) throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
          return {
            native: { accountId: scope.accountId, leadId: leadAlias },
            facts: { providerResourceId: lead.leadId, formId: lead.formId, createdAt: lead.createdAt, deliverySource: 'KNOWN_LEAD_RECOVERY' },
          };
        },
      }, fixture.formId);
      return { ...ack, completeness: 'UNKNOWN' };
    } catch (error) {
      throw httpError(error);
    }
  }

  @Post('fixture/discover')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 4096 })
  async discover(@Headers('authorization') authorization: unknown, @Body() input: unknown) {
    try {
      const env = process.env;
      assertHybridFixtureAllowed(env);
      const claim = verify(authorization, loadConfig(env));
      const { scope } = claim;
      const formAlias = scope.target?.formId;
      const formId = /^fixture-([1-9]\d{0,19})$/u.exec(formAlias ?? '')?.[1];
      if (scope.providerSurface !== 'meta-lead-forms' || !formAlias || !formId || scope.accountId !== scope.pageId ||
          Object.keys(scope.target!).join() !== 'formId') throw new IntegrationError('SCOPE_MISMATCH', 403);
      if (!isObject(input) || Object.keys(input).sort().join() !== 'captureId,enrollmentId,sequence,since,until' ||
          !isId(input.captureId) || !Number.isSafeInteger(input.sequence) || Number(input.sequence) < 1) {
        throw new IntegrationError('INPUT_INVALID', 400);
      }
      if (input.enrollmentId !== claim.id) throw new IntegrationError('ENROLLMENT_MISMATCH', 401);
      const since = recoveryTime(input.since);
      const until = recoveryTime(input.until);
      if (until <= since || until - since > maxRecoveryWindowMs) throw new IntegrationError('INPUT_INVALID', 400);
      const fixture = resolveMetaLeadAdsFixture(env.META_LEAD_ADS_FIXTURES_JSON, scope);
      if (fixture.formId !== formId) throw new IntegrationError('SCOPE_MISMATCH', 403);
      const { enrollmentId, captureId, sequence } = input;
      const ack = await this.intake.appendHybridProvider(authorization, { enrollmentId, captureId, sequence }, {
        read: async (currentScope, beforeDispatch) => {
          if (JSON.stringify(currentScope) !== JSON.stringify(scope)) throw new IntegrationError('SCOPE_MISMATCH', 403);
          const check = async () => {
            await beforeDispatch?.();
            const current = resolveMetaLeadAdsFixture(env.META_LEAD_ADS_FIXTURES_JSON, scope);
            if (current.baseUrl !== fixture.baseUrl || current.accessToken !== fixture.accessToken || current.formId !== fixture.formId) {
              throw new IntegrationError('PROVIDER_ACCESS_DENIED', 403);
            }
          };
          this.budget.consume(scope);
          const found = await this.factory(fixture).discoverFormLeads(since, until, check);
          await check();
          return {
            native: { accountId: scope.accountId, formId: formAlias },
            facts: {
              formId, since: String(input.since), until: String(input.until),
              pageScan: found.exhausted ? 'EDGE_EXHAUSTED' : 'PAGE_LIMIT_REACHED',
              leads: Object.fromEntries(found.leads.map(lead => [lead.leadId, lead.createdAt])),
            },
          };
        },
      }, undefined, `meta-lead-discovery:${since}:${until}`);
      return { ...ack, completeness: 'UNKNOWN' };
    } catch (error) {
      throw httpError(error);
    }
  }
}
