import {IntegrationError, isApiFixtureSurface, matchesApiFixtureTarget, type IntegrationScope} from '../../ports/integration';
import type {CheckHybridEnrollment, HybridFixtureReadContext, HybridFixtureReader, ManagedFixtureCredential} from '../../ports/hybrid-fixture-reader';
import type {AuthContext} from '../../ports/auth';
import {FixtureReadBudget} from '../../ports/fixture-read-budget';
import {HubSpotReadConnector, MetaAdsReadConnector} from './sdk-connectors';
import {GoogleAdsReadConnector} from './google-ads-reader';
import {TikTokMarketingConnector, TikTokReadError} from '../tiktok-marketing/tiktok-marketing-connector';
import {withBoundedFixtureRelay} from './bounded-fixture-relay';
import {readScopedApiFixture} from './scoped-api-fixture-read';
import {pancakeHistoryFacts} from '../../ports/pancake-message-sighting';

interface Config {
 workspaceId:string; connectionId:string; accountId:string; baseUrl:string;
 accessToken:string; expiresAt:string; currency?:string; timezone?:string; revoked?:boolean;
 developerToken?:string; reportDate?:string;
 pancakePageHistory?: { readonly currentCount?: number };
}
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,256}$/u.test(v);
const object=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
function validPageHistoryProbe(value: unknown): boolean {
 const probe = object(value);
 if (!probe || Object.keys(probe).some(key => key !== 'currentCount')) return false;
 const count = probe.currentCount;
 return count === undefined || (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0);
}
function fixtureLabels(label: unknown) {
 if (label === undefined) return undefined;
 if (typeof label !== 'string' || !/^fixture-[A-Za-z0-9_-]{1,64}$/u.test(label)) throw new Error('FABRICATED_FACT_REQUIRED');
 return { label, lifecycle: 'present' } as const;
}
function fixtureFacts(label: unknown) {
 const facts = fixtureLabels(label);
 return facts === undefined ? {} : { facts };
}
function loopback(base:string) {
 const url=new URL(base);
 if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/'||url.username||url.password||url.search||url.hash)throw new Error('LOCAL_PROVIDER_BASE_REQUIRED');
}
const prefixes: Record<IntegrationScope['providerSurface'], string> = {
 'hubspot-crm': 'hs', 'meta-ads': 'meta', 'pancake-conversations': 'pancake',
 'pancake-pos': 'pancake-pos', 'tiktok-marketing': 'tiktok', 'google-ads': 'google', 'zalo-oa': 'zalo',
 'meta-page-conversations': 'meta', 'meta-page-message-history': 'meta',
 'meta-lead-ads': 'meta', 'meta-lead-forms': 'meta',
 'tiktok-campaigns': 'tiktok', 'tiktok-ad-groups': 'tiktok', 'tiktok-ads': 'tiktok',
 'google-ads-ad-groups': 'google', 'pancake-pos-orders': 'pancake-pos', 'pancake-pos-product-variations': 'pancake-pos',
};

/** Server-owned fixture config; never accepts provider endpoints or credentials from a client. */
export class ConfiguredHybridFixtureReader implements HybridFixtureReader {
 private readonly configs:Config[];
 constructor(raw:string|undefined=process.env.HYBRID_API_FIXTURES_JSON, private readonly managed?: ManagedFixtureCredential,
  private readonly budget = new FixtureReadBudget()) {
  let parsed:unknown;
  try{parsed=raw?JSON.parse(raw):[];}catch{throw new Error('HYBRID_FIXTURE_CONFIG_INVALID');}
  if((raw?.length??0)>32768||!Array.isArray(parsed)||parsed.length>25)throw new Error('HYBRID_FIXTURE_CONFIG_INVALID');
  const seen=new Set<string>();
  this.configs=parsed.map(value=>{
   const v=object(value);
   if(!v||!id(v.workspaceId)||!id(v.connectionId)||!id(v.accountId)||typeof v.baseUrl!=='string'||typeof v.accessToken!=='string'||!/^(pancake|meta|hs|pancake-pos|tiktok|google|zalo)-fixture(?:-[A-Za-z0-9_-]+)?$/u.test(v.accessToken)||typeof v.expiresAt!=='string'||!Number.isFinite(Date.parse(v.expiresAt)))throw new Error('HYBRID_FIXTURE_CONFIG_INVALID');
   if ((v.developerToken !== undefined && (typeof v.developerToken !== 'string' ||
       !/^google-dev-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u.test(v.developerToken))) ||
       (v.reportDate !== undefined && (typeof v.reportDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(v.reportDate)))) {
    throw new Error('HYBRID_FIXTURE_CONFIG_INVALID');
   }
   if (v.pancakePageHistory !== undefined && (!v.accessToken.startsWith('pancake-fixture') ||
       !validPageHistoryProbe(v.pancakePageHistory))) throw new Error('HYBRID_FIXTURE_CONFIG_INVALID');
   if (v.accessToken.startsWith('tiktok-fixture') && ((v.currency !== undefined && (typeof v.currency !== 'string' || !/^[A-Z]{3}$/u.test(v.currency))) ||
       (v.timezone !== undefined && (typeof v.timezone !== 'string' || !/^[A-Za-z0-9_+\-/]{1,64}$/u.test(v.timezone))) ||
       (v.currency === undefined) !== (v.timezone === undefined))) {
    throw new Error('HYBRID_FIXTURE_CONFIG_INVALID');
   }
   loopback(v.baseUrl);
   const key=JSON.stringify([v.workspaceId,v.connectionId]);
   if(seen.has(key))throw new Error('DUPLICATE_CREDENTIAL_SCOPE');
   if (this.managed?.owns({ workspaceId: v.workspaceId, connectionId: v.connectionId })) {
    throw new Error('DUPLICATE_CREDENTIAL_SCOPE');
   }
   seen.add(key);return {...v} as unknown as Config;
  });
 }
 revoke(workspaceId:string,connectionId:string) {
  const c=this.configs.find(v=>v.workspaceId===workspaceId&&v.connectionId===connectionId);
  if(c)c.revoked=true;
 }
 private credential(scope:IntegrationScope) {
  const c=this.configs.find(v=>v.workspaceId===scope.workspaceId&&v.connectionId===scope.connectionId);
  if(!c||c.revoked||c.accountId!==scope.accountId||Date.parse(c.expiresAt)<=Date.now())throw new IntegrationError('CREDENTIAL_UNAVAILABLE',403);
  if(!scope.target||!Object.keys(scope.target).length||Object.values(scope.target).some(v=>!v.startsWith('fixture-')||!id(v)))throw new Error('FIXTURE_TARGET_REQUIRED');
  if(!c.accessToken.startsWith(`${prefixes[scope.providerSurface]}-fixture`))throw new Error('CREDENTIAL_CLASS_MISMATCH');
  return c;
 }
 supports(scope: IntegrationScope): boolean {
  if (this.managed?.owns(scope)) return this.managed.supports(scope);
  const target = scope.target;
  const surface = scope.providerSurface;
  if ((!isApiFixtureSurface(surface) && surface !== 'meta-ads') || surface === 'meta-lead-ads' || !target) return false;
  try {
   const config = this.credential(scope);
   if (surface === 'meta-ads') return Object.keys(target).join() === 'campaignId' && Boolean(config.currency && config.timezone);
   if (surface === 'zalo-oa') return target.oaId === `fixture-${scope.accountId}`;
   if (surface === 'pancake-pos-orders' || surface === 'pancake-pos-product-variations') return target.shopId === `fixture-${scope.accountId}`;
   return surface !== 'tiktok-marketing' || Boolean(config.reportDate) &&
       (config.currency === undefined) === (config.timezone === undefined);
  } catch {
   return false;
  }
 }
 async credentialStatus(ctx: AuthContext, scope: IntegrationScope) {
  if (this.managed?.supports(scope)) return this.managed.status(ctx, scope);
  return undefined;
 }
 read(scope:IntegrationScope, beforeDispatch?: CheckHybridEnrollment, context?: HybridFixtureReadContext):ReturnType<HybridFixtureReader['read']> {
  return this.readFixture(scope, beforeDispatch, false, context);
 }
 readPancakeTechnicalHistory(scope:IntegrationScope, beforeDispatch?: CheckHybridEnrollment) {
  if (scope.providerSurface !== 'pancake-conversations') throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
  return this.readFixture(scope, beforeDispatch, true);
 }
 private async readFixture(scope:IntegrationScope, beforeDispatch: CheckHybridEnrollment | undefined, technicalHistory: boolean, context?: HybridFixtureReadContext):ReturnType<HybridFixtureReader['read']> {
  if (scope.providerSurface === 'meta-lead-ads') throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
  if (this.managed?.owns(scope)) {
   this.budget.consume(scope);
   const baseUrl = this.managed.endpoint(scope);
   if (!baseUrl) throw new IntegrationError('CREDENTIAL_SCOPE_MISMATCH', 403);
   const managed = this.managed;
   const credential = await managed.resolve(scope, beforeDispatch);
   const credentialFence = { credentialId: credential.credentialId, version: credential.version };
   const recheck = () => managed.verify(scope, credentialFence, beforeDispatch);
   if (scope.providerSurface === 'meta-page-message-history') {
    const result = await readScopedApiFixture({ ...scope, providerSurface: scope.providerSurface },
      { baseUrl, accessToken: credential.secret, managedBearer: true }, recheck);
    return { ...result, credentialFence };
   }
   if (scope.providerSurface === 'meta-lead-forms') throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
   if (scope.providerSurface === 'meta-ads') {
    const target = scope.target;
    const campaignId = target?.campaignId;
    if (scope.accountId !== scope.pageId || !/^act_[1-9]\d{0,19}$/u.test(scope.accountId) ||
        !target || Object.keys(target).join() !== 'campaignId' ||
        !campaignId || !/^fixture-[1-9]\d{0,19}$/u.test(campaignId)) {
      throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
    }
    const currency = context?.currency;
    const timezone = context?.accountTimezone;
    const periodStart = context?.periodStart;
    const periodEnd = context?.periodEnd;
    if (!currency || !timezone || !periodStart || !periodEnd) {
      throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
    }
    const connector = new MetaAdsReadConnector(baseUrl, credential.secret, scope.accountId, currency, timezone, true);
    const bareCampaignId = campaignId.replace(/^fixture-/u, '');
    let after: string | undefined;
    const cursors = new Set<string>();
    const deadline = Date.now() + 7_500;
    for (let pageNumber = 0; pageNumber < 25; pageNumber++) {
      await recheck();
      if (Date.now() >= deadline) throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
      const page = await connector.readPage(periodStart, periodEnd, after);
      const row = page.records.find(v => v.campaignId === campaignId || v.campaignId === bareCampaignId);
      if (row) return {
        native: { accountId: row.accountId, campaignId: row.campaignId! },
        facts: {
          ...(typeof row.campaignName === 'string' ? { campaignName: row.campaignName } : {}),
          dateStart: row.dateStart,
          dateStop: row.dateStop,
          impressions: row.impressions,
          spend: row.spendDecimal,
          currency: row.currency,
          timezone: row.timezone,
          reportingFacts: { ...row.reportingFacts },
          completeness: page.completeness,
        },
        credentialFence,
      };
      if (page.nextCursor === null) throw new Error('META_SCOPE_MISMATCH');
      if (cursors.has(page.nextCursor)) throw new Error('META_PAGINATION_INVALID');
      cursors.add(page.nextCursor);
      after = page.nextCursor;
    }
    throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
   }
   if (scope.providerSurface === 'google-ads' || scope.providerSurface === 'google-ads-ad-groups') {
    const target = scope.target;
    if (scope.accountId !== scope.pageId || !/^\d{10}$/u.test(scope.accountId) ||
        !target || !matchesApiFixtureTarget(scope.providerSurface, target) ||
        credential.provider !== 'google-ads' || credential.accountId !== scope.accountId ||
        credential.workspaceId !== scope.workspaceId || credential.connectionId !== scope.connectionId) {
      throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
    }
    const campaignId = target.campaignId.slice('fixture-'.length);
    const adGroupId = scope.providerSurface === 'google-ads-ad-groups'
      ? target.adGroupId.slice('fixture-'.length)
      : undefined;
    const { periodStart, periodEnd, accountTimezone } = context ?? {};
    if (context && (adGroupId !== undefined || !periodStart || !periodEnd || !accountTimezone)) {
      throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
    }
    const connector = new GoogleAdsReadConnector({ baseUrl, accessToken: credential.secret, customerId: scope.accountId });
    await recheck();
    if (periodStart && periodEnd && accountTimezone) {
      const page = await connector.readCampaignPeriodPage({ campaignId, periodStart, periodEnd, accountTimezone }).catch(error => {
        if (error instanceof Error && /^GOOGLE_ADS_(SCOPE_MISMATCH|SCHEMA_INVALID|CURSOR_REPEATED)$/u.test(error.message)) {
          throw new IntegrationError('PROVIDER_RESPONSE_INVALID', 502);
        }
        throw error;
      });
      // This query requests one unsegmented campaign aggregate. Multiple rows or a continuation cannot
      // be treated as a single complete aggregate. The recurring path handles paged snapshots separately.
      const row = page.records[0];
      if (page.records.length !== 1 || page.nextCursor !== null || !row) {
        throw new IntegrationError('PROVIDER_RESPONSE_INVALID', 502);
      }
      await recheck();
      return {
        native: { accountId: row.customerId, campaignId: row.campaignId },
        facts: {
          periodStart, periodEnd, timezone: accountTimezone, currency: row.currencyCode,
          ...(row.campaignName !== undefined ? { campaignName: row.campaignName } : {}),
          ...(row.impressions !== null ? { impressions: row.impressions } : {}),
          ...(row.clicks !== null ? { clicks: row.clicks } : {}),
          ...(row.costMicros !== null ? { costMicros: row.costMicros } : {}),
          completeness: page.completeness,
        },
        credentialFence,
      };
    }
    const page = scope.providerSurface === 'google-ads-ad-groups'
      ? await connector.readAdGroupPage({ campaignId, adGroupId })
      : await connector.readPage({ campaignId });
    const row = scope.providerSurface === 'google-ads-ad-groups'
      ? page.records.find(record => (record as unknown as { adGroupId: string }).adGroupId === adGroupId)
      : page.records.find(record => record.campaignId === campaignId);
    if (!row) throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
    return {
      native: {
        accountId: scope.accountId,
        campaignId: row.campaignId,
        ...(adGroupId !== undefined ? { adGroupId } : {}),
      },
      facts: {
        currency: row.currencyCode,
        ...(row.campaignName === null || row.campaignName === undefined ? {} : { campaignName: row.campaignName }),
        ...(row.impressions !== null ? { impressions: row.impressions } : {}),
        ...(row.clicks !== null ? { clicks: row.clicks } : {}),
        ...(row.costMicros !== null ? { costMicros: row.costMicros } : {}),
        ...(scope.providerSurface === 'google-ads-ad-groups' ? { adGroupId: (row as unknown as { adGroupId: string }).adGroupId } : {}),
        completeness: page.completeness,
      },
      credentialFence,
    };
   }
   if (scope.providerSurface === 'tiktok-marketing') {
    const target = scope.target;
    const targetKeys = target ? Object.keys(target).sort().join(',') : '';
    const campaignId = target?.campaignId?.replace(/^fixture-/u, '');
    const reportDate = target?.reportDate;
    const validDate = typeof reportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(reportDate) &&
      Number.isFinite(Date.parse(reportDate)) && new Date(Date.parse(reportDate)).toISOString().slice(0, 10) === reportDate;
    if (scope.accountId !== scope.pageId || targetKeys !== 'campaignId,reportDate' ||
        !/^\d{1,24}$/u.test(scope.accountId) || !campaignId || !/^[1-9]\d{0,19}$/u.test(campaignId) || !validDate) {
      throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
    }
    try {
      const connector = new TikTokMarketingConnector(baseUrl, credential.secret, scope.accountId);
      await recheck();
      const context = await connector.readReportingContext();
      const visited = new Set<number>();
      const deadline = Date.now() + 7_500;
      let nextPage: number | null = 1;
      for (let pageCount = 0; pageCount < 25; pageCount++) {
        await recheck();
        if (Date.now() >= deadline) throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
        const page = await connector.readReportPage({ startDate: reportDate, endDate: reportDate, page: nextPage });
        const matched = page.records.find(row => row.campaignId === campaignId && row.date === reportDate);
        if (matched) {
          return {
            native: { accountId: scope.accountId, campaignId: matched.campaignId },
            facts: {
              providerResourceId: matched.campaignId,
              reportDate: matched.date,
              impressions: matched.impressions,
              clicks: matched.clicks,
              spend: matched.spend,
              currency: context.currency,
              timezone: context.timezone,
              completeness: 'UNKNOWN',
            },
            credentialFence,
          };
        }
        if (page.nextPage === null) throw new IntegrationError('PROVIDER_TARGET_NOT_FOUND', 404);
        if (visited.has(page.nextPage)) throw new IntegrationError('PROVIDER_PAGINATION_INVALID', 502);
        visited.add(page.nextPage);
        nextPage = page.nextPage;
      }
      throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
    } catch (error) {
      if (error instanceof TikTokReadError) {
        if (error.code === 'RATE_LIMITED') throw new IntegrationError('PROVIDER_RATE_LIMITED', 429);
        if (error.code === 'AUTH_EXPIRED') throw new IntegrationError('PROVIDER_CREDENTIAL_EXPIRED', 403);
        if (error.code === 'FORBIDDEN') throw new IntegrationError('PROVIDER_ACCESS_DENIED', 403);
        if (error.code === 'PROVIDER_UNAVAILABLE') throw new IntegrationError('PROVIDER_UNAVAILABLE', 503);
        if (error.code === 'PAGINATION_LIMIT') throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE', 409);
      }
      throw error;
    }
   }
   await recheck();
   const result = await this.readPancake(scope, baseUrl, credential.secret, true, technicalHistory);
   return { ...result, credentialFence };
  }
  const c=this.credential(scope),target=scope.target!;
  const recheck = async () => {
   await beforeDispatch?.();
   this.credential(scope);
  };
  this.budget.consume(scope);
  if (isApiFixtureSurface(scope.providerSurface)) {
   return readScopedApiFixture({ ...scope, providerSurface: scope.providerSurface }, c, recheck);
  }
  if(scope.providerSurface==='pancake-conversations') {
   await recheck();
   if(!c.accessToken.startsWith('pancake-fixture')||!target.pageId||!target.conversationId)throw new Error('CREDENTIAL_CLASS_MISMATCH');
   return this.readPancake(scope, c.baseUrl, c.accessToken, false, technicalHistory,
    technicalHistory ? c.pancakePageHistory : undefined);
  }
  if(scope.providerSurface==='meta-ads') {
   if(!target.campaignId)throw new Error('META_SCOPE_MISMATCH');
   const connector=new MetaAdsReadConnector(c.baseUrl,c.accessToken,scope.accountId,c.currency??'',c.timezone??'');
   // Follow only opaque cursors returned by the official SDK with a hard bound and loop
   // detection. Metrics remain provider-native facts only; completeness remains UNKNOWN.
   let after:string|undefined;
   const cursors=new Set<string>();
   const deadline=Date.now()+7_500;
   for(let pageNumber=0;pageNumber<25;pageNumber++) {
    await recheck();
    if(Date.now()>=deadline)throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE',409);
    const page=await connector.readPage('2026-11-01','2026-11-20',after);
    const row=page.records.find(v=>v.campaignId===target.campaignId);
    if (row) return {
      native: { accountId: row.accountId, campaignId: row.campaignId! },
      facts: {
        ...fixtureLabels(row.campaignName),
        dateStart: row.dateStart,
        dateStop: row.dateStop,
        impressions: row.impressions,
        spend: row.spendDecimal,
        currency: row.currency,
        timezone: row.timezone,
        reportingFacts: { ...row.reportingFacts },
        completeness: page.completeness,
      },
    };
    if(page.nextCursor===null)throw new Error('META_SCOPE_MISMATCH');
    if(cursors.has(page.nextCursor))throw new Error('META_PAGINATION_INVALID');
    cursors.add(page.nextCursor);
    after=page.nextCursor;
   }
   throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE',409);
  }
  if(scope.providerSurface!=='hubspot-crm')throw new Error('PROVIDER_SURFACE_INVALID');
  const connector=new HubSpotReadConnector(c.baseUrl,c.accessToken);
  // The target may be on a later provider page. Follow only opaque cursors returned by
  // the official SDK, with a hard bound and loop detection; completeness remains UNKNOWN.
  let after:string|undefined;
  const cursors=new Set<string>();
  const deadline=Date.now()+7_500;
  for(let pageNumber=0;pageNumber<25;pageNumber++) {
   await recheck();
   if(Date.now()>=deadline)throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE',409);
   const page=await connector.readPage('contacts',100,after);
   const row=page.records.find(v=>v.id===target.contactId);
   if(row)return {native:{accountId:scope.accountId,contactId:row.id},...fixtureFacts(row.properties.firstname)};
   if(page.nextCursor===null)throw new Error('HUBSPOT_SCOPE_MISMATCH');
   if(cursors.has(page.nextCursor))throw new Error('HUBSPOT_PAGINATION_INVALID');
   cursors.add(page.nextCursor);
   after=page.nextCursor;
  }
  throw new IntegrationError('PROVIDER_SEARCH_INCOMPLETE',409);
 }

 private readPancake(scope: IntegrationScope, baseUrl: string, accessToken: string, managed: boolean, technicalHistory: boolean,
  pageHistoryProbe?: Config['pancakePageHistory']) {
  const target = scope.target!;
  if (!id(target.pageId) || !id(target.conversationId) ||
      !target.pageId.startsWith('fixture-') || !target.conversationId.startsWith('fixture-') ||
      (pageHistoryProbe && (scope.pageId !== target.pageId || scope.accountId !== target.pageId))) {
   throw new IntegrationError('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
  }
  return withBoundedFixtureRelay(baseUrl, async base => {
   const endpoint = new URL(`/api/public_api/v1/pages/${target.pageId}/conversations/${target.conversationId}/messages`, base);
   // Managed OAuth fixtures use the simulator's Authorization header to keep tokens out of URLs.
   if (!managed) endpoint.searchParams.set('page_access_token', accessToken);
   if (pageHistoryProbe?.currentCount !== undefined) {
    endpoint.searchParams.set('current_count', String(pageHistoryProbe.currentCount));
   }
   let value: ReturnType<typeof object>;
   try {
    const response = await fetch(endpoint, {
     ...(managed ? { headers: { authorization: `Bearer ${accessToken}` } } : {}),
     redirect: 'error', signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
     await response.body?.cancel().catch(() => undefined);
     throw new Error('PANCAKE_READ_REJECTED');
    }
    const decoded: unknown = await response.json();
    if (pageHistoryProbe && JSON.stringify(decoded)?.includes(accessToken)) throw new Error('PANCAKE_CREDENTIAL_ECHO');
    value = object(decoded);
   } catch (error) {
    if (!pageHistoryProbe) throw error;
    throw new IntegrationError('PROVIDER_RESPONSE_INVALID', 502);
   }
   if (value?.success !== true || value.conversation_id !== target.conversationId ||
       (value.page_id !== target.pageId && (!pageHistoryProbe || value.page_id !== undefined))) {
    throw new Error('PANCAKE_SCOPE_MISMATCH');
   }
   const native = { accountId: scope.accountId, pageId: target.pageId, conversationId: target.conversationId };
   if (!technicalHistory) return { native, ...fixtureFacts(value.fixture_label) };
   // The Page API documents a positional request, without a continuation field or watermark.
   try { return { native, facts: { ...pancakeHistoryFacts(pageHistoryProbe ? { messages: value.messages } : value, native) } }; }
   catch { throw new IntegrationError('PROVIDER_RESPONSE_INVALID', 502); }
  });
 }
}
