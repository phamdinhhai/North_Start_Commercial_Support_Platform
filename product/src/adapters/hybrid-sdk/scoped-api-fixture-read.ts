import { IntegrationError, apiFixtureTarget, type IntegrationScope } from '../../ports/integration';
import type { HybridFixtureReader } from '../../ports/hybrid-fixture-reader';
import { TikTokMarketingConnector, TikTokReadError } from '../tiktok-marketing/tiktok-marketing-connector';
import { PancakePosOrders, PancakePosReadError } from '../pancake-pos/pancake-pos-orders';
import { GoogleAdsReadConnector } from './google-ads-reader';
import { ZaloOaReadConnector } from './zalo-oa-reader';
import { SdkReadError } from './sdk-connectors';

interface FixtureConnection {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly developerToken?: string;
  readonly reportDate?: string;
}

type ProviderReadScope = IntegrationScope & {
  readonly providerSurface: Exclude<keyof typeof apiFixtureTarget, 'meta-lead-ads'>;
};

const maxPages = 25;
const searchBudgetMs = 7_500;

async function findScopedRow<Row, Cursor>(
  read: (after: Cursor | undefined) => Promise<{ records: readonly Row[]; next: Cursor | null }>,
  match: (row: Row) => boolean,
): Promise<Row> {
  const visited = new Set<Cursor>();
  const deadline = Date.now() + searchBudgetMs;
  let after: Cursor | undefined;
  for (let count = 0; count < maxPages; count++) {
    if (Date.now() >= deadline) break;
    const page = await read(after);
    const row = page.records.find(match);
    if (row) return row;
    if (page.next === null) throw new IntegrationError('PROVIDER_TARGET_NOT_FOUND', 404);
    if (visited.has(page.next)) throw new IntegrationError('PROVIDER_PAGINATION_INVALID', 502);
    visited.add(page.next);
    after = page.next;
  }
  throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
}

export async function readScopedApiFixture(
  scope: ProviderReadScope,
  connection: FixtureConnection,
): ReturnType<HybridFixtureReader['read']> {
  try {
    return await readProvider(scope, connection);
  } catch (error) {
    if (error instanceof TikTokReadError || error instanceof PancakePosReadError || error instanceof SdkReadError) {
      if (error.code === 'RATE_LIMITED') throw new IntegrationError('PROVIDER_RATE_LIMITED', 429);
      if (error.code === 'AUTH_EXPIRED') throw new IntegrationError('PROVIDER_CREDENTIAL_EXPIRED', 403);
      if (error.code === 'FORBIDDEN') throw new IntegrationError('PROVIDER_ACCESS_DENIED', 403);
      if (error.code === 'NOT_FOUND') throw new IntegrationError('PROVIDER_TARGET_NOT_FOUND', 404);
      if (error.code === 'PROVIDER_UNAVAILABLE') throw new IntegrationError('PROVIDER_UNAVAILABLE', 503);
      if (error.code === 'PAGINATION_LIMIT') throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
    }
    throw error;
  }
}

async function readProvider(
  scope: ProviderReadScope,
  connection: FixtureConnection,
): ReturnType<HybridFixtureReader['read']> {
  const targetKey = apiFixtureTarget[scope.providerSurface];
  const fixtureId = scope.target?.[targetKey];
  const providerResourceId = /^fixture-([1-9]\d{0,19})$/u.exec(fixtureId ?? '')?.[1];
  if (!fixtureId || !providerResourceId || !scope.target || Object.keys(scope.target).length !== 1) {
    throw new IntegrationError('FIXTURE_TARGET_REQUIRED', 403);
  }
  const native = { accountId: scope.accountId, [targetKey]: fixtureId };
  const { baseUrl, accessToken } = connection;

  if (scope.providerSurface === 'zalo-oa') {
    if (providerResourceId !== scope.accountId) throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
    const connector = new ZaloOaReadConnector({ baseUrl, accessToken, accountId: scope.accountId });
    const info = await connector.readInfo();
    return { native, facts: {
      providerResourceId: info.accountId,
      ...(info.isVerified === null ? {} : { providerVerified: String(info.isVerified) }),
    } };
  }

  if (scope.providerSurface === 'pancake-pos') {
    const connector = new PancakePosOrders({ baseUrl, apiKey: accessToken, shopId: scope.accountId });
    const order = await connector.get(providerResourceId);
    return { native, facts: { providerResourceId: order.orderId, ...(order.status === undefined ? {} : { status: order.status }) } };
  }

  if (scope.providerSurface === 'google-ads') {
    const connector = new GoogleAdsReadConnector({
      baseUrl, accessToken, customerId: scope.accountId, developerToken: connection.developerToken ?? '',
    });
    const row = await findScopedRow(async (pageToken: string | undefined) => {
      const page = await connector.readPage({ pageToken, campaignId: providerResourceId });
      return { records: page.records, next: page.nextCursor };
    }, record => record.campaignId === providerResourceId);
    return { native, facts: {
      providerResourceId: row.campaignId, currencyCode: row.currencyCode,
      ...(row.impressions === null ? {} : { impressions: row.impressions }),
      ...(row.clicks === null ? {} : { clicks: row.clicks }),
      ...(row.costMicros === null ? {} : { costMicros: row.costMicros }),
    } };
  }

  const reportDate = connection.reportDate;
  if (!reportDate) throw new IntegrationError('PROVIDER_REPORT_DATE_REQUIRED', 503);
  const connector = new TikTokMarketingConnector(baseUrl, accessToken, scope.accountId);
  const row = await findScopedRow(async (queryPage: number | undefined) => {
    const page = await connector.readReportPage({ startDate: reportDate, endDate: reportDate, page: queryPage });
    return { records: page.records, next: page.nextPage };
  }, record => record.campaignId === providerResourceId && record.date === reportDate);
  return { native, facts: {
    providerResourceId: row.campaignId, reportDate, impressions: row.impressions, clicks: row.clicks, spend: row.spend,
  } };
}
