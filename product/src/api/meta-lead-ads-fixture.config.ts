import { IntegrationError, type IntegrationScope } from '../ports/integration';
import { isId, isObject } from '../application/integration/config';
import type { MetaLeadAdsScope } from '../ports/meta-lead-ads-fixture';

const configurationError = () => new IntegrationError('META_LEAD_ADS_FIXTURE_CONFIG_INVALID', 503);
const unavailable = () => new IntegrationError('META_LEAD_ADS_FIXTURE_UNAVAILABLE', 503);
const keys = 'accessToken,accountId,appSecret,baseUrl,connectionId,expiresAt,formId,pageId,workspaceId';
const maxConfigBytes = 16 * 1024;
const providerId = /^[1-9]\d{0,19}$/u;
const token = /^meta-fixture-[A-Za-z0-9_-]{1,96}$/u;
const secret = /^meta-lead-webhook-fixture-[A-Za-z0-9_-]{24,96}$/u;

interface FixtureConfig extends Omit<MetaLeadAdsScope, 'appSecret'> {
  readonly workspaceId: string;
  readonly accountId: string;
  readonly connectionId: string;
  readonly appSecret: string;
  readonly expiresAt: string;
}

function configuredScope(value: unknown): FixtureConfig {
  if (!isObject(value)) throw configurationError();
  const { workspaceId, connectionId, accountId, pageId, formId, expiresAt, baseUrl, accessToken, appSecret,
    syntheticContactFields } = value;
  const expectedKeys = [...keys.split(','), ...(syntheticContactFields === true ? ['syntheticContactFields'] : [])].sort().join();
  if (Object.keys(value).sort().join() !== expectedKeys || !isId(workspaceId) || !isId(connectionId) ||
    typeof accountId !== 'string' || !providerId.test(accountId) ||
    typeof pageId !== 'string' || !providerId.test(pageId) ||
    typeof formId !== 'string' || !providerId.test(formId) ||
    typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt)) ||
    typeof baseUrl !== 'string' || typeof accessToken !== 'string' || !token.test(accessToken) ||
    typeof appSecret !== 'string' || !secret.test(appSecret)) {
    throw configurationError();
  }
  return { workspaceId, connectionId, accountId, pageId, formId, expiresAt, baseUrl, accessToken, appSecret,
    ...(syntheticContactFields === true ? { syntheticContactFields } : {}) };
}

/** Server-side fixture credentials remain outside the signed client envelope. */
export function resolveMetaLeadAdsFixture(raw: string | undefined, scope: IntegrationScope): MetaLeadAdsScope {
  if (!raw) throw unavailable();
  if (Buffer.byteLength(raw) > maxConfigBytes) throw configurationError();
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw) as unknown;
  } catch {
    throw configurationError();
  }
  if (!Array.isArray(decoded) || decoded.length > 25) throw configurationError();
  const configs = decoded.map(configuredScope);
  const bindings = configs.filter(record => record.workspaceId === scope.workspaceId &&
    record.connectionId === scope.connectionId && record.accountId === scope.accountId &&
    record.pageId === scope.pageId);
  if (bindings.length > 1) throw configurationError();
  const entry = bindings[0];
  if (!entry || Date.parse(entry.expiresAt) <= Date.now()) throw unavailable();
  if (entry.syntheticContactFields && (scope.providerSurface !== 'meta-lead-ads' ||
    process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' ||
    /^(prod|production|pilot)$/iu.test((process.env.APP_MODE ?? '').trim()))) throw configurationError();
  return {
    baseUrl: entry.baseUrl, accessToken: entry.accessToken, pageId: entry.pageId, formId: entry.formId,
    appSecret: Buffer.from(entry.appSecret, 'utf8'),
    ...(entry.syntheticContactFields ? { syntheticContactFields: entry.syntheticContactFields } : {}),
  };
}
