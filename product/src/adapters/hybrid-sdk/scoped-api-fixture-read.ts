import { IntegrationError, apiFixtureTarget, isMetaPageMessagingSurface, matchesApiFixtureTarget, zaloOaFixtureOperation, type IntegrationScope } from '../../ports/integration';
import type { HybridFixtureReader } from '../../ports/hybrid-fixture-reader';
import { TikTokMarketingConnector, TikTokReadError } from '../tiktok-marketing/tiktok-marketing-connector';
import { PancakePosOrders, PancakePosReadError } from '../pancake-pos/pancake-pos-orders';
import { GoogleAdsReadConnector } from './google-ads-reader';
import { ZaloOaReadConnector } from './zalo-oa-reader';
import { MetaLeadFormReadConnector, MetaMessengerReadConnector, SdkReadError } from './sdk-connectors';

interface FixtureConnection {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly managedBearer?: boolean;
  readonly developerToken?: string;
  readonly reportDate?: string;
  readonly currency?: string;
  readonly timezone?: string;
}

type ProviderReadScope = IntegrationScope & {
  readonly providerSurface: Exclude<keyof typeof apiFixtureTarget, 'meta-lead-ads'>;
};

const maxPages = 25;
const searchBudgetMs = 7_500;
const messengerHistoryPageLimit = 3;

async function findScopedRow<Row, Cursor>(
  read: (after: Cursor | undefined) => Promise<{ records: readonly Row[]; next: Cursor | null }>,
  match: (row: Row) => boolean,
  beforeDispatch: () => Promise<void>,
): Promise<Row> {
  const visited = new Set<Cursor>();
  const deadline = Date.now() + searchBudgetMs;
  let after: Cursor | undefined;
  for (let count = 0; count < maxPages; count++) {
    await beforeDispatch();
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

async function readMessengerHistory(connector: MetaMessengerReadConnector, conversationId: string,
  beforeDispatch: () => Promise<void>) {
  const visited = new Set<string>();
  const messages = new Set<string>();
  const deadline = Date.now() + searchBudgetMs;
  let next: string | null = null;
  let pagesInspected = 0;
  do {
    await beforeDispatch();
    if (Date.now() >= deadline) {
      if (pagesInspected === 0) throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
      break;
    }
    const page = await connector.readMessageIds(conversationId, next ?? undefined);
    pagesInspected++;
    for (const id of page.records) messages.add(id);
    next = page.next;
    if (next === null) break;
    if (visited.has(next)) throw new IntegrationError('PROVIDER_PAGINATION_INVALID', 502);
    visited.add(next);
  } while (pagesInspected < messengerHistoryPageLimit);
  return { messageCount:messages.size, pagesInspected, morePages:String(next !== null),
    messages:Object.fromEntries([...messages].map(id => [id,'observed'])) };
}

export async function readScopedApiFixture(
  scope: ProviderReadScope,
  connection: FixtureConnection,
  beforeDispatch: () => Promise<void>,
): ReturnType<HybridFixtureReader['read']> {
  try {
    return await readProvider(scope, connection, beforeDispatch);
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
  beforeDispatch: () => Promise<void>,
): ReturnType<HybridFixtureReader['read']> {
  const targetKey = apiFixtureTarget[scope.providerSurface];
  const fixtureId = scope.target?.[targetKey];
  if (isMetaPageMessagingSurface(scope.providerSurface)) {
    if (scope.accountId !== scope.pageId || !scope.target || !matchesApiFixtureTarget(scope.providerSurface, scope.target)) {
      throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
    }
    const connector = new MetaMessengerReadConnector(connection.baseUrl, connection.accessToken, scope.pageId, connection.managedBearer);
    const conversationId = await findScopedRow((after: string | undefined) => connector.readConversations(after),
      id => id === scope.target!.conversationId.slice('fixture-'.length), beforeDispatch);
    const native = { accountId: scope.accountId, conversationId: scope.target.conversationId };
    if (scope.providerSurface === 'meta-page-conversations') return { native };
    return { native, facts:await readMessengerHistory(connector, conversationId, beforeDispatch) };
  }
  const providerResourceId = /^fixture-([1-9]\d{0,19})$/u.exec(fixtureId ?? '')?.[1];
  const adGroups = scope.providerSurface === 'google-ads-ad-groups';
  if (!fixtureId || !providerResourceId || !scope.target || !matchesApiFixtureTarget(scope.providerSurface, scope.target)) {
    throw new IntegrationError('FIXTURE_TARGET_REQUIRED', 403);
  }
  const native = { accountId: scope.accountId, [targetKey]: fixtureId };
  const { baseUrl, accessToken } = connection;

  if (scope.providerSurface === 'meta-lead-forms') {
    if (scope.pageId !== scope.accountId) throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
    const connector = new MetaLeadFormReadConnector(baseUrl, accessToken, scope.pageId);
    const formId = await findScopedRow((after: string | undefined) => connector.readPage(after),
      id => id === providerResourceId, beforeDispatch);
    return { native, facts: { providerResourceId: formId } };
  }

  if (scope.providerSurface === 'zalo-oa') {
    if (providerResourceId !== scope.accountId) throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
    const connector = new ZaloOaReadConnector({ baseUrl, accessToken, accountId: scope.accountId });
    await beforeDispatch();
    const operation = zaloOaFixtureOperation(scope.target);
    if (!operation) throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
    if (operation.kind === 'profile') {
      await connector.readProfile(operation.userId);
      return { native: { ...native, profileRef: scope.target.profileRef }, facts: { operation: 'PROFILE_OBSERVED' } };
    }
    if (operation.kind === 'followers') {
      const page = await connector.readFollowerPage(operation.offset, operation.count);
      return { native: { ...native, followerPage: scope.target.followerPage }, facts: {
        operation: 'FOLLOWER_PAGE', offset: operation.offset, requested: operation.count, observed: page.observedCount,
      } };
    }
    const info = await connector.readInfo();
    return { native, facts: {
      providerResourceId: info.accountId,
      ...(info.isVerified === null ? {} : { providerVerified: String(info.isVerified) }),
    } };
  }

  if (scope.providerSurface === 'pancake-pos' || scope.providerSurface === 'pancake-pos-orders') {
    const connector = new PancakePosOrders({ baseUrl, apiKey: accessToken, shopId: scope.accountId });
    if (scope.providerSurface === 'pancake-pos-orders') {
      if (providerResourceId !== scope.accountId) throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
      await beforeDispatch();
      const page = await connector.list({ pageNumber: 1, pageSize: 10 });
      return { native, facts: {
        pageNumber: page.pageNumber, ordersObserved: page.orders.length,
        morePages: String(page.pageNumber < page.totalPages),
        orders: Object.fromEntries(page.orders.map(order => [order.orderId,
          { status: order.status === undefined ? 'UNKNOWN' : String(order.status) }])),
      } };
    }
    await beforeDispatch();
    const order = await connector.get(providerResourceId);
    return { native, facts: { providerResourceId: order.orderId, ...(order.status === undefined ? {} : { status: order.status }) } };
  }

  if (scope.providerSurface === 'pancake-pos-product-variations') {
    if (providerResourceId !== scope.accountId) throw new IntegrationError('TARGET_SCOPE_MISMATCH', 403);
    const connector = new PancakePosOrders({ baseUrl, apiKey: accessToken, shopId: scope.accountId });
    await beforeDispatch();
    const page = await connector.listProductVariations({ pageNumber: 1, pageSize: 10 });
    return { native, facts: {
      pageNumber: page.pageNumber, variationsObserved: page.variations.length,
      morePages: String(page.pageNumber < page.totalPages),
      variations: Object.fromEntries(page.variations.map(item => [item.id, {
        productId: item.productId, hidden: String(item.hidden), locked: String(item.locked),
      }])),
    } };
  }

  if (scope.providerSurface === 'google-ads' || adGroups) {
    const connector = new GoogleAdsReadConnector({
      baseUrl, accessToken, customerId: scope.accountId, developerToken: connection.developerToken ?? '',
    });
    if (adGroups) {
      const campaign = /^fixture-([1-9]\d{0,19})$/u.exec(scope.target.campaignId)?.[1];
      if (!campaign) throw new IntegrationError('FIXTURE_TARGET_REQUIRED', 403);
      const row = await findScopedRow(async (pageToken: string | undefined) => {
        const page = await connector.readAdGroupPage({ pageToken, campaignId: campaign });
        return { records: page.records, next: page.nextCursor };
      }, record => record.adGroupId === providerResourceId, beforeDispatch);
      return { native: { ...native, campaignId: scope.target.campaignId }, facts: {
        providerResourceId: row.adGroupId, providerCampaignId: row.campaignId, currencyCode: row.currencyCode,
        ...(row.status === null ? {} : { status: row.status }),
        ...(row.impressions === null ? {} : { impressions: row.impressions }),
        ...(row.clicks === null ? {} : { clicks: row.clicks }),
        ...(row.costMicros === null ? {} : { costMicros: row.costMicros }),
      } };
    }
    const row = await findScopedRow(async (pageToken: string | undefined) => {
      const page = await connector.readPage({ pageToken, campaignId: providerResourceId });
      return { records: page.records, next: page.nextCursor };
    }, record => record.campaignId === providerResourceId, beforeDispatch);
    return { native, facts: {
      providerResourceId: row.campaignId, currencyCode: row.currencyCode,
      ...(row.impressions === null ? {} : { impressions: row.impressions }),
      ...(row.clicks === null ? {} : { clicks: row.clicks }),
      ...(row.costMicros === null ? {} : { costMicros: row.costMicros }),
    } };
  }

  const connector = new TikTokMarketingConnector(baseUrl, accessToken, scope.accountId);
  if (scope.providerSurface === 'tiktok-campaigns') {
    const campaign = await findScopedRow(async (pageNumber: number | undefined) => {
      const page = await connector.readCampaignPage({ page: pageNumber, campaignId: providerResourceId });
      return { records: page.records, next: page.nextPage };
    }, record => record.campaignId === providerResourceId, beforeDispatch);
    return { native, facts: { providerResourceId: campaign.campaignId } };
  }
  if (scope.providerSurface === 'tiktok-ad-groups' || scope.providerSurface === 'tiktok-ads') {
    const { campaignId, adGroupId } = scope.target;
    const providerCampaignId = campaignId.slice('fixture-'.length);
    const providerAdGroupId = adGroupId.slice('fixture-'.length);
    if (scope.providerSurface === 'tiktok-ad-groups') {
      const group = await findScopedRow(async (pageNumber: number | undefined) => {
        const page = await connector.readAdGroupPage({ page: pageNumber, campaignId: providerCampaignId, adGroupId: providerAdGroupId });
        return { records: page.records, next: page.nextPage };
      }, record => record.adGroupId === providerResourceId, beforeDispatch);
      return { native: { ...native, campaignId }, facts: { providerResourceId: group.adGroupId, providerCampaignId: group.campaignId } };
    }
    const ad = await findScopedRow(async (pageNumber: number | undefined) => {
      const page = await connector.readAdPage({
        page: pageNumber, campaignId: providerCampaignId, adGroupId: providerAdGroupId, adId: providerResourceId,
      });
      return { records: page.records, next: page.nextPage };
    }, record => record.adId === providerResourceId, beforeDispatch);
    return { native: { ...native, campaignId, adGroupId }, facts: {
      providerResourceId: ad.adId, providerCampaignId: ad.campaignId, providerAdGroupId: ad.adGroupId,
    } };
  }
  const reportDate = connection.reportDate;
  if (!reportDate) throw new IntegrationError('PROVIDER_REPORT_DATE_REQUIRED', 503);
  let context: Awaited<ReturnType<TikTokMarketingConnector['readReportingContext']>> | undefined;
  if (connection.currency !== undefined || connection.timezone !== undefined) {
    if (!connection.currency || !connection.timezone) throw new IntegrationError('PROVIDER_REPORT_CONTEXT_REQUIRED', 503);
    await beforeDispatch();
    context = await connector.readReportingContext();
    if (context.currency !== connection.currency || context.timezone !== connection.timezone) {
      throw new IntegrationError('PROVIDER_REPORT_CONTEXT_MISMATCH', 502);
    }
  }
  const row = await findScopedRow(async (queryPage: number | undefined) => {
    const page = await connector.readReportPage({ startDate: reportDate, endDate: reportDate, page: queryPage });
    return { records: page.records, next: page.nextPage };
  }, record => record.campaignId === providerResourceId && record.date === reportDate, beforeDispatch);
  return { native, facts: {
    providerResourceId: row.campaignId, reportDate, impressions: row.impressions, clicks: row.clicks, spend: row.spend,
    ...(context ? { ...context, reportingFacts: {
      period: 'ADVERTISER_LOCAL_DAY', impressionsUnit: 'COUNT', clicksUnit: 'COUNT', spendUnit: 'CURRENCY_MAJOR_DECIMAL',
      apiProduct: 'TIKTOK_MARKETING_BASIC_REPORT_V1_3', completeness: 'UNKNOWN',
    } } : {}),
  } };
}
