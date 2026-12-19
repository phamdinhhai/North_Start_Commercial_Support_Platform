import { DurableAdaptiveError, type RevisionFieldValue } from '../../ports/adaptive-acquisition';
import { META_INSIGHTS_FIELDS } from './ads-protocol-helpers';
import {
  AdsCursorLoopError, CursorLoopGuard, META_HIERARCHY_FIELDS,
  validateScopedAccount, validateTikTokPageInfo,
  type ValidatedScopedAccount,
} from './ads-read-contract';
import {
  allRequestedEdgesCompleted, runMetaHierarchyEdges, runTikTokHierarchyEdges,
} from './adaptive-ads-hierarchy-edges';
import { normalizeMetaAdAccountId } from './meta-system-user-connector.service';
import {
  assertTikTokVersionCompatibility, normalizeTikTokNativeEntity, parseTikTokEnvelope,
  TikTokNativeContractError, type TikTokApiVersion,
} from './tiktok-native-reporting';
import {
  assertNativeAdsOperationAllowed, assertSafeNativeAdsAggregation, BUDGET_PAUSE_CODES, cleanText,
  extractMetaActionTotal, isRecord, META_CONV_ACTIONS, NUMERIC_ID_RE, parseCheckpoint,
  parseOptionalMetric, parseStrictDay, persistCanonicalRow, RATE_LIMIT_CODES, requireSafeId,
  resolveRowCurrency, stableHash, TIKTOK_REPORT_METRICS, toObservationInput, upsertAdaptiveHierarchyMetadata, validateSameOriginNext,
  type CompactCampaignMeta, type NativeAdsContinuationStatus, type NativeAdsDispatchInput,
  type NativeAdsDispatchResult, type NativeAdsProvider, type NormalizedInsightRow,
} from './adaptive-ads-native-helpers';

export {
  allRequestedEdgesCompleted, type RequestedHierarchyEdge as NativeAdsHierarchyEdge,
} from './adaptive-ads-hierarchy-edges';
export {
  assertNativeAdsOperationAllowed, assertSafeNativeAdsAggregation,
  type CompactCampaignMeta, type NativeAdsContinuationStatus, type NativeAdsDataCategory, type NativeAdsDispatchInput,
  type NativeAdsDispatchResult, type NativeAdsJobCheckpoint, type NativeAdsMeteredFetch, type NativeAdsOperationGrant,
  type NativeAdsProvider, type NativeAdsRequestedOperation, type NormalizedInsightRow,
} from './adaptive-ads-native-helpers';

/**
 * Canonical P0 Native Meta Graph v25.0 & TikTok v1.3 Ads Acquisition Dispatcher.
 * Eliminates all §6 defects: bounded resumable multi-page cursors (>100 rows/campaigns),
 * real Account/Advertiser currency+timezone validation, null-preserving exact metrics,
 * strict calendar day validation, separated hierarchy vs reporting streams, GET-only POST gating,
 * non-additive reach/frequency guards, distinct continuation states, and canonical Product projection.
 */
export async function dispatchNativeAdsAcquisition(input: NativeAdsDispatchInput): Promise<NativeAdsDispatchResult> {
  const provider = input.route.provider;
  if (provider !== 'meta-ads' && provider !== 'tiktok-ads') {
    throw new DurableAdaptiveError('UNSUPPORTED_ADS_PROVIDER', 400, `Unsupported native Ads provider: ${provider}`);
  }
  assertNativeAdsOperationAllowed(provider, input.requestedOperation, input.grantedOperations);
  if (input.aggregateMetrics?.length || input.crossLevelAggregation) {
    assertSafeNativeAdsAggregation(input.aggregateMetrics ?? [], { multipleRows: true, crossLevel: input.crossLevelAggregation });
  }

  const now = input.now ?? (() => new Date());
  const isLive = input.executionMode === 'live_authorized';
  const metaApiVersion = input.metaApiVersion ?? 'v25.0';
  const tiktokApiVersion: TikTokApiVersion = input.tiktokApiVersion ?? 'v1.3';
  if (provider === 'tiktok-ads') assertTikTokVersionCompatibility(tiktokApiVersion, 'sync_report');
  if (isLive && !input.accessToken) {
    throw new DurableAdaptiveError('LIVE_CREDENTIAL_UNAVAILABLE', 403, `Missing live access token for ${provider}`);
  }

  const pageSize = Math.min(Math.max(1, Math.trunc(input.pageSize ?? 100)), 500);
  const maxPagesPerRun = Math.min(Math.max(1, Math.trunc(input.maxPagesPerRun ?? 20)), 100);
  const reportGrain = input.reportGrain ?? 'campaign';
  const breakdowns = Object.freeze([...(input.breakdowns ?? [])]);
  const attributionSettings: Record<string, unknown> = {
    apiVersion: provider === 'meta-ads' ? metaApiVersion : tiktokApiVersion,
    actionReportTime: input.actionReportTime ?? 'provider_default',
    useUnifiedAttributionSetting: input.useUnifiedAttributionSetting ?? null,
  };
  const queryShape = provider === 'meta-ads'
    ? `meta_ads.native_${metaApiVersion.replace('.', '_')}.insights.${reportGrain}`
    : `tiktok_ads.native_${tiktokApiVersion.replace('.', '_')}.report.${reportGrain}`;

  const jobId = input.existingJobId
    ? input.existingJobId
    : (await input.acquisition.enqueueJob(input.actor, {
      routeId: input.route.routeId, mode: 'backfill', requiredScopes: ['ads.read'], executionMode: input.executionMode, requestedBy: 'human_operator',
      partitionStart: input.partitionStart ?? null, partitionEnd: input.partitionEnd ?? null, maxRetries: 10, idempotencySalt: input.idempotencySalt, operation: 'backfill', dataCategory: 'ads_insights',
    })).job.jobId;
  const leased = await input.acquisition.claimLease(input.actor, jobId, input.workerId, { executionMode: input.executionMode, requiredScopes: ['ads.read'], operation: 'backfill', dataCategory: 'ads_insights' });

  let cp = parseCheckpoint(leased.checkpointCursor, provider);
  const resumedFromCheckpoint = Boolean(leased.checkpointCursor);
  const campaigns: Record<string, CompactCampaignMeta> = { ...cp.campaigns };
  let pagesThisRun = 0;
  let pauseStatus: NativeAdsContinuationStatus | null = null;
  let pauseReason: string | null = null;
  const headers: Record<string, string> = isLive
    ? (provider === 'meta-ads' ? { Authorization: `Bearer ${input.accessToken!}` } : { 'Access-Token': input.accessToken! })
    : {};
  const secretToRedact = isLive ? input.accessToken : undefined;
  const accountId = provider === 'meta-ads' && isLive
    ? normalizeMetaAdAccountId(input.route.accountOrResource)
    : input.route.accountOrResource.trim();
  const observedAtIso = now().toISOString();

  const persistRow = async (row: NormalizedInsightRow, rawRow: Record<string, unknown>, account: ValidatedScopedAccount) => {
    const metricHash = stableHash({ s: row.spend, i: row.impressions, c: row.clicks, r: row.reach, f: row.frequency, cv: row.conversions, cvv: row.conversionValue, cur: row.currency, b: breakdowns, a: attributionSettings }).slice(0, 16);
    const sourceVersion = row.explicitRevision ? `rev:${row.explicitRevision}:${metricHash}` : `snap:${input.snapshotVersion ?? observedAtIso}:${metricHash}`;
    const partitionKey = `${reportGrain}:${row.entityId}:${row.dateStart}:${row.dateStop}${breakdowns.length ? `:${breakdowns.join(',')}` : ''}`;
    const fields: Record<string, RevisionFieldValue> = {
      entityLevel: reportGrain, entityId: row.entityId, campaignId: row.campaignId,
      campaignName: row.campaignName ?? '__UNKNOWN__', campaignStatus: row.campaignStatus ?? '__UNKNOWN__',
      ...(row.campaignFamily ? { campaignFamily: row.campaignFamily } : {}),
      currency: row.currency, accountTimezone: account.timezone, spend: row.spend, impressions: row.impressions, clicks: row.clicks,
      ...(row.reach !== null ? { reach: row.reach } : {}), ...(row.frequency !== null ? { frequency: row.frequency } : {}),
      ...(row.conversions !== null ? { conversions: row.conversions } : {}), ...(row.conversionValue !== null ? { conversionValue: row.conversionValue } : {}),
      executionNamespace: input.executionMode,
    };
    await input.reconciler.ingest(input.actor, {
      routeId: input.route.routeId, routeFamily: input.route.routeFamily, authorityPrecedence: input.route.authorityPrecedence,
      provider, accountOrResource: input.route.accountOrResource, objectType: 'ads_reporting_observation',
      nativeKey: isLive ? `live:${partitionKey}` : `${row.campaignId}:${row.dateStart}`,
      partitionDay: row.dateStart, occurredAt: `${row.dateStart}T00:00:00.000Z`, effectiveAt: observedAtIso,
      sourceVersion, lifecycleAction: 'upsert', fields, rawPayload: rawRow,
    });
    cp = { ...cp, insightsPersistedCount: cp.insightsPersistedCount + 1 };
    if (input.adsReportingStore) {
      const { obs, nativeDeliveryId, provenance } = toObservationInput(input, row, account, reportGrain, breakdowns, attributionSettings, queryShape);
      await persistCanonicalRow(input.adsReportingStore, obs, nativeDeliveryId, provenance);
      cp = { ...cp, canonicalPersistedCount: cp.canonicalPersistedCount + 1 };
    }
  };

  const persistHierarchyRecord = async (kind: string, entityId: string, fields: Record<string, RevisionFieldValue>, raw: Record<string, unknown>) => {
    const hash = stableHash(fields).slice(0, 16);
    await input.reconciler.ingest(input.actor, {
      routeId: input.route.routeId, routeFamily: input.route.routeFamily, authorityPrecedence: input.route.authorityPrecedence,
      provider, accountOrResource: input.route.accountOrResource,
      objectType: kind === 'leadgen_forms' ? 'lead_form_submission' : 'ads_creative',
      nativeKey: `${provider}:hierarchy:${kind}:${entityId}`, partitionDay: null,
      occurredAt: observedAtIso, effectiveAt: observedAtIso, sourceVersion: `meta:${observedAtIso}:${hash}`,
      lifecycleAction: 'upsert', fields: { entityKind: kind, entityId, ...fields }, rawPayload: raw,
    });
    await upsertAdaptiveHierarchyMetadata(input.adsReportingStore, { workspaceId: input.actor.workspaceId, provider, advertiserScope: accountId, kind, entityId, fields, observedAtIso });
  };

  const saveCheckpoint = async (nextStatus: 'running' | 'partial' | 'completed', statusLabel: NativeAdsContinuationStatus) => {
    cp = { ...cp, lastStatus: statusLabel, campaigns };
    await input.acquisition.advanceCheckpoint(input.actor, {
      jobId: leased.jobId, workerId: input.workerId, fencingToken: leased.fencingToken,
      cursor: JSON.stringify(cp), nextStatus,
      executionReceipt: {
        executionMode: input.executionMode, continuationStatus: statusLabel, pauseReason,
        outboundRequestsCount: input.stats.requests, outboundBytesCount: input.stats.bytes,
        hierarchyCount: cp.hierarchyCount, recordsAcquired: cp.insightsAcquiredCount,
        recordsPersisted: cp.insightsPersistedCount, canonicalPersistedCount: cp.canonicalPersistedCount,
      },
    });
  };

  const classifyPauseError = (err: unknown): { readonly status: NativeAdsContinuationStatus; readonly reason: string } | null => {
    const code = err instanceof DurableAdaptiveError ? err.code : err instanceof TikTokNativeContractError ? err.code : '';
    if (BUDGET_PAUSE_CODES.has(code) && (pagesThisRun > 0 || resumedFromCheckpoint)) {
      return { status: 'PARTIAL_BUDGET_BOUNDED', reason: code };
    }
    if (RATE_LIMIT_CODES.has(code) && (pagesThisRun > 0 || resumedFromCheckpoint)) {
      return { status: 'PARTIAL_BACKPRESSURE', reason: code };
    }
    return null;
  };

  const bridgeRowsBuffer: Record<string, unknown>[] = [];

  try {
    if (!isLive) {
      // Offline synthetic fixture compatibility path with strict validation (no 0/1970-01-01 defaults).
      const camps = await input.meteredFetch<{ readonly items?: readonly Record<string, unknown>[] }>({
        url: `${input.baseOrigin}/v1/${provider}/${encodeURIComponent(accountId)}/campaigns`,
        dataCategory: 'ads_hierarchy_metadata',
      });
      for (const c of camps.items ?? []) {
        const cid = requireSafeId(c.id, 'campaign');
        campaigns[cid] = { n: cleanText(c.name), s: cleanText(c.status, 32) };
        cp = { ...cp, hierarchyCount: cp.hierarchyCount + 1 };
      }
      cp = { ...cp, hierarchyComplete: true };
      const ins = await input.meteredFetch<{ readonly items?: readonly Record<string, unknown>[] }>({
        url: `${input.baseOrigin}/v1/${provider}/${encodeURIComponent(accountId)}/insights`,
        dataCategory: 'ads_insights',
      });
      for (const r of ins.items ?? []) {
        const cid = requireSafeId(r.campaignId ?? r.campaign_id, 'campaign');
        const day = parseStrictDay(r.date ?? r.date_start, 'insight.date');
        const cur = resolveRowCurrency(r.currency, cp.account?.currency ?? null);
        const rowTz = typeof r.accountTimezone === 'string' && r.accountTimezone.trim()
          ? r.accountTimezone.trim()
          : (typeof r.timezone === 'string' && r.timezone.trim() ? r.timezone.trim() : 'Asia/Ho_Chi_Minh');
        const acct = cp.account ?? validateScopedAccount({ id: accountId, currency: cur, timezone: rowTz });
        cp = { ...cp, account: acct, insightsAcquiredCount: cp.insightsAcquiredCount + 1 };
        const meta = campaigns[cid];
        await persistRow({
          entityId: cid, campaignId: cid, dateStart: day, dateStop: day, currency: cur,
          spend: parseOptionalMetric(r.spend, 'decimal', 'spend'), impressions: parseOptionalMetric(r.impressions, 'int64', 'impressions'),
          clicks: parseOptionalMetric(r.clicks, 'int64', 'clicks'), reach: parseOptionalMetric(r.reach, 'int64', 'reach'),
          frequency: parseOptionalMetric(r.frequency, 'decimal', 'frequency'), conversions: parseOptionalMetric(r.conversions, 'decimal', 'conversions'),
          conversionValue: parseOptionalMetric(r.conversionValue, 'decimal', 'conversionValue'),
          explicitRevision: cleanText(r.revision, 64), campaignName: meta?.n ?? null, campaignStatus: meta?.s ?? null,
          campaignFamily: null, objective: null,
        }, r, acct);
      }
      cp = { ...cp, insightsComplete: true };
    } else if (provider === 'meta-ads') {
      // 1. Account metadata (currency + IANA timezone validated fail-closed)
      if (!cp.account) {
        const acctUrl = new URL(`/${metaApiVersion}/${encodeURIComponent(accountId)}`, input.baseOrigin);
        acctUrl.searchParams.set('fields', 'id,name,currency,timezone_name,account_status');
        const acctRaw = await input.meteredFetch<unknown>({ url: acctUrl.toString(), dataCategory: 'ads_account_metadata', headers, secretToRedact });
        if (!isRecord(acctRaw) || typeof acctRaw.id !== 'string') throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta account metadata invalid');
        const returnedId = normalizeMetaAdAccountId(acctRaw.id);
        if (returnedId !== accountId) throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta account ID mismatch');
        let validated: ValidatedScopedAccount;
        try {
          validated = validateScopedAccount({ id: returnedId, currency: String(acctRaw.currency ?? ''), timezone: String(acctRaw.timezone_name ?? '') });
        } catch (err) { throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, err instanceof Error ? err.message : 'Invalid Meta account currency/timezone'); }
        cp = { ...cp, account: validated, accountName: cleanText(acctRaw.name), accountStatus: acctRaw.account_status != null ? String(acctRaw.account_status) : null };
        await persistHierarchyRecord('account', validated.id, {
          accountName: cp.accountName ?? '__UNKNOWN__', currency: validated.currency, timezone: validated.timezone,
          accountStatus: cp.accountStatus ?? '__UNKNOWN__',
        }, acctRaw);
        pagesThisRun += 1;
      }

      // 2. Bounded resumable Campaigns hierarchy pagination (>100 campaigns)
      if (!cp.hierarchyComplete) {
        const campGuard = new CursorLoopGuard(cp.hierarchyCursor);
        while (!cp.hierarchyComplete) {
          if (pagesThisRun >= maxPagesPerRun) { pauseStatus = 'PARTIAL_BUDGET_BOUNDED'; pauseReason = 'MAX_PAGES_PER_RUN_REACHED'; break; }
          const u = new URL(`/${metaApiVersion}/${encodeURIComponent(accountId)}/campaigns`, input.baseOrigin);
          u.searchParams.set('fields', META_HIERARCHY_FIELDS.campaigns);
          u.searchParams.set('limit', String(pageSize));
          if (cp.hierarchyCursor) u.searchParams.set('after', cp.hierarchyCursor);
          const payload = await input.meteredFetch<unknown>({ url: u.toString(), dataCategory: 'ads_hierarchy_metadata', headers, secretToRedact });
          if (!isRecord(payload) || !Array.isArray(payload.data)) throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta campaigns missing data array');
          pagesThisRun += 1;
          for (const raw of payload.data) {
            if (!isRecord(raw)) continue;
            const cid = requireSafeId(raw.id, 'meta.campaign');
            const name = cleanText(raw.name);
            const status = cleanText(raw.effective_status ?? raw.status, 32);
            const objective = cleanText(raw.objective, 64);
            if (Object.keys(campaigns).length < 2000) campaigns[cid] = { n: name, s: status, o: objective };
            await persistHierarchyRecord('campaign', cid, {
              campaignName: name ?? '__UNKNOWN__', campaignStatus: status ?? '__UNKNOWN__', objective: objective ?? '__UNKNOWN__',
            }, raw);
            cp = { ...cp, hierarchyCount: cp.hierarchyCount + 1 };
          }
          const paging = isRecord(payload.paging) ? payload.paging : null;
          const cursors = isRecord(paging?.cursors) ? paging.cursors : null;
          const rawNext = typeof paging?.next === 'string' && paging.next.trim() ? paging.next.trim() : null;
          if (!rawNext) { cp = { ...cp, hierarchyComplete: true, hierarchyCursor: null }; }
          else {
            const parsedNext = validateSameOriginNext(input.baseOrigin, rawNext);
            const afterToken = (typeof cursors?.after === 'string' && cursors.after.trim()) || parsedNext.searchParams.get('after') || parsedNext.toString();
            try { campGuard.acceptNext(afterToken); }
            catch (err) { if (err instanceof AdsCursorLoopError) throw new DurableAdaptiveError('CURSOR_LOOP_DETECTED', 502, err.message); throw err; }
            cp = { ...cp, hierarchyCursor: afterToken };
          }
          await saveCheckpoint('running', 'PARTIAL_BUDGET_BOUNDED');
        }
      }

      // 2b. Optional bounded resumable multi-page Meta hierarchy edges (adsets, ads, adcreatives, leadgen_forms)
      if (!pauseStatus && cp.hierarchyComplete && input.includeHierarchyEdges?.length) {
        const edgeRes = await runMetaHierarchyEdges({
          accountId, baseOrigin: input.baseOrigin, metaApiVersion, pageSize, maxPagesPerRun,
          pagesUsedSoFar: pagesThisRun, edges: input.includeHierarchyEdges, leadFormPageId: input.leadFormPageId,
          headers, secretToRedact, checkpoint: cp, meteredFetch: input.meteredFetch, persistHierarchyRecord,
          saveCheckpoint: async (nextCp) => { cp = nextCp; await saveCheckpoint('running', 'PARTIAL_BUDGET_BOUNDED'); },
        });
        cp = edgeRes.checkpoint; pagesThisRun = edgeRes.pagesConsumed;
        if (edgeRes.pauseStatus) { pauseStatus = edgeRes.pauseStatus; pauseReason = edgeRes.pauseReason; }
      }

      // 3. Bounded resumable Meta Insights pagination (>100 rows)
      if (!pauseStatus && !cp.insightsComplete) {
        const insGuard = new CursorLoopGuard(cp.insightsCursor);
        while (!cp.insightsComplete) {
          if (pagesThisRun >= maxPagesPerRun) { pauseStatus = 'PARTIAL_BUDGET_BOUNDED'; pauseReason = 'MAX_PAGES_PER_RUN_REACHED'; break; }
          const iu = new URL(`/${metaApiVersion}/${encodeURIComponent(accountId)}/insights`, input.baseOrigin);
          iu.searchParams.set('level', reportGrain === 'adgroup' ? 'adset' : reportGrain);
          iu.searchParams.set('time_increment', '1');
          iu.searchParams.set('fields', META_INSIGHTS_FIELDS);
          iu.searchParams.set('limit', String(pageSize));
          if (input.partitionStart && input.partitionEnd) {
            iu.searchParams.set('time_range', JSON.stringify({ since: parseStrictDay(input.partitionStart, 'partitionStart'), until: parseStrictDay(input.partitionEnd, 'partitionEnd') }));
          }
          if (input.actionReportTime) iu.searchParams.set('action_report_time', input.actionReportTime);
          if (input.useUnifiedAttributionSetting !== undefined) iu.searchParams.set('use_unified_attribution_setting', String(input.useUnifiedAttributionSetting));
          if (breakdowns.length > 0) iu.searchParams.set('breakdowns', breakdowns.join(','));
          if (cp.insightsCursor) iu.searchParams.set('after', cp.insightsCursor);
          const payload = await input.meteredFetch<unknown>({ url: iu.toString(), dataCategory: 'ads_insights', headers, secretToRedact });
          if (!isRecord(payload) || !Array.isArray(payload.data)) throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta insights missing data array');
          pagesThisRun += 1;
          for (const raw of payload.data) {
            if (!isRecord(raw)) throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta insight row must be an object');
            const campaignId = requireSafeId(raw.campaign_id, 'meta.campaign_id');
            const entityId = reportGrain === 'ad' ? requireSafeId(raw.ad_id ?? campaignId, 'meta.ad_id')
              : reportGrain === 'adset' ? requireSafeId(raw.adset_id ?? campaignId, 'meta.adset_id') : campaignId;
            const dateStart = parseStrictDay(raw.date_start, 'meta.date_start');
            const dateStop = raw.date_stop != null ? parseStrictDay(raw.date_stop, 'meta.date_stop') : dateStart;
            if (dateStop < dateStart) throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Meta date_stop precedes date_start');
            const currency = resolveRowCurrency(raw.account_currency ?? raw.currency, cp.account!.currency);
            const meta = campaigns[campaignId];
            const norm: NormalizedInsightRow = {
              entityId, campaignId, dateStart, dateStop, currency,
              spend: parseOptionalMetric(raw.spend, 'decimal', 'spend'),
              impressions: parseOptionalMetric(raw.impressions, 'int64', 'impressions'),
              clicks: parseOptionalMetric(raw.clicks, 'int64', 'clicks'),
              reach: parseOptionalMetric(raw.reach, 'int64', 'reach'),
              frequency: parseOptionalMetric(raw.frequency, 'decimal', 'frequency'),
              conversions: parseOptionalMetric(raw.conversions, 'decimal', 'conversions') ?? extractMetaActionTotal(raw.actions, META_CONV_ACTIONS),
              conversionValue: parseOptionalMetric(raw.conversion_value, 'decimal', 'conversion_value') ?? extractMetaActionTotal(raw.action_values, META_CONV_ACTIONS),
              explicitRevision: cleanText(raw.revision, 64),
              campaignName: cleanText(raw.campaign_name) ?? meta?.n ?? null, adsetName: cleanText(raw.adset_name), adName: cleanText(raw.ad_name),
              parentEntityId: reportGrain === 'ad' ? (cleanText(raw.adset_id) ?? campaignId) : reportGrain === 'adset' ? campaignId : null,
              campaignStatus: cleanText(raw.campaign_status ?? raw.effective_status, 32) ?? meta?.s ?? null,
              campaignFamily: null, objective: cleanText(raw.objective, 64) ?? meta?.o ?? null,
            };
            cp = { ...cp, insightsAcquiredCount: cp.insightsAcquiredCount + 1 };
            await persistRow(norm, raw, cp.account!);
            if (!input.adsReportingStore && input.adsDestinationBridge) bridgeRowsBuffer.push({ ...raw, account_currency: currency, campaign_name: norm.campaignName });
          }
          const paging = isRecord(payload.paging) ? payload.paging : null;
          const cursors = isRecord(paging?.cursors) ? paging.cursors : null;
          const rawNext = typeof paging?.next === 'string' && paging.next.trim() ? paging.next.trim() : null;
          if (!rawNext) { cp = { ...cp, insightsComplete: true, insightsCursor: null }; }
          else {
            const parsedNext = validateSameOriginNext(input.baseOrigin, rawNext);
            const afterToken = (typeof cursors?.after === 'string' && cursors.after.trim()) || parsedNext.searchParams.get('after') || parsedNext.toString();
            try { insGuard.acceptNext(afterToken); }
            catch (err) { if (err instanceof AdsCursorLoopError) throw new DurableAdaptiveError('CURSOR_LOOP_DETECTED', 502, err.message); throw err; }
            cp = { ...cp, insightsCursor: afterToken };
          }
          if (!cp.insightsComplete) await saveCheckpoint('running', 'PARTIAL_BUDGET_BOUNDED');
        }
      }
    } else {
      // TikTok Business API v1.3
      if (!NUMERIC_ID_RE.test(accountId)) throw new DurableAdaptiveError('INPUT_INVALID', 400, 'TikTok advertiser_id must be numeric');
      // 1. Advertiser info metadata (NO hardcoded currency: 'UNKNOWN'!)
      if (!cp.account) {
        const advUrl = new URL(`/open_api/${tiktokApiVersion}/advertiser/info/`, input.baseOrigin);
        advUrl.searchParams.set('advertiser_ids', JSON.stringify([accountId]));
        advUrl.searchParams.set('fields', JSON.stringify(['advertiser_id', 'name', 'currency', 'timezone', 'status']));
        const advRaw = await input.meteredFetch<unknown>({ url: advUrl.toString(), dataCategory: 'ads_account_metadata', headers, secretToRedact });
        const env = parseTikTokEnvelope(advRaw);
        const adv = env.list.find((a) => String(a.advertiser_id ?? '').trim() === accountId);
        if (!adv) throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok advertiser/info missing authorized advertiser_id');
        let validated: ValidatedScopedAccount;
        try {
          validated = validateScopedAccount({ id: accountId, currency: String(adv.currency ?? ''), timezone: String(adv.timezone ?? '') });
        } catch (err) { throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, err instanceof Error ? err.message : 'Invalid TikTok advertiser currency/timezone'); }
        cp = { ...cp, account: validated, accountName: cleanText(adv.name), accountStatus: cleanText(adv.status, 32) };
        await persistHierarchyRecord('account', validated.id, {
          accountName: cp.accountName ?? '__UNKNOWN__', currency: validated.currency, timezone: validated.timezone,
          accountStatus: cp.accountStatus ?? '__UNKNOWN__', requestId: env.requestId,
        }, adv);
        pagesThisRun += 1;
      }

      // 2. Bounded resumable TikTok Campaign hierarchy pagination (>100 campaigns, preserving STANDARD/SMART_PLUS/SPARK/GMV_MAX)
      if (!cp.hierarchyComplete) {
        while (!cp.hierarchyComplete) {
          if (pagesThisRun >= maxPagesPerRun) { pauseStatus = 'PARTIAL_BUDGET_BOUNDED'; pauseReason = 'MAX_PAGES_PER_RUN_REACHED'; break; }
          const cu = new URL(`/open_api/${tiktokApiVersion}/campaign/get/`, input.baseOrigin);
          cu.searchParams.set('advertiser_id', accountId);
          cu.searchParams.set('page', String(cp.hierarchyPage));
          cu.searchParams.set('page_size', String(pageSize));
          const env = parseTikTokEnvelope(await input.meteredFetch<unknown>({ url: cu.toString(), dataCategory: 'ads_hierarchy_metadata', headers, secretToRedact }));
          pagesThisRun += 1;
          const v = validateTikTokPageInfo(env.pageInfo, cp.hierarchyPage, pageSize, env.list.length);
          for (const raw of env.list) {
            const entity = normalizeTikTokNativeEntity(raw, accountId);
            const cid = entity.family === 'STANDARD' || entity.family === 'SPARK' ? entity.campaignId : entity.entityId;
            if (Object.keys(campaigns).length < 2000) {
              campaigns[cid] = { n: entity.name, s: entity.status, f: entity.family, o: entity.family === 'STANDARD' ? entity.objectiveType : entity.family };
            }
            await persistHierarchyRecord('campaign', cid, {
              campaignName: entity.name ?? '__UNKNOWN__', campaignStatus: entity.status ?? '__UNKNOWN__',
              campaignFamily: entity.family, reportType: entity.capabilities.reportType,
              ...(entity.family === 'SPARK' ? { tiktokItemId: entity.tiktokItemId } : {}),
              ...(entity.family === 'GMV_MAX' ? { storeId: entity.storeId, gmvMaxMode: entity.gmvMaxMode } : {}),
            }, raw);
            cp = { ...cp, hierarchyCount: cp.hierarchyCount + 1 };
          }
          if (v.truncated) { pauseStatus = 'TRUNCATED_REQUIRES_ASYNC'; pauseReason = 'TIKTOK_CAMPAIGNS_TRUNCATED'; break; }
          if (!v.hasMore) cp = { ...cp, hierarchyComplete: true };
          else cp = { ...cp, hierarchyPage: cp.hierarchyPage + 1 };
          await saveCheckpoint('running', 'PARTIAL_BUDGET_BOUNDED');
        }
      }

      // 2b. Optional bounded resumable multi-page TikTok hierarchy edges (adgroup/get/, ad/get/)
      if (!pauseStatus && cp.hierarchyComplete && input.includeHierarchyEdges?.length) {
        const edgeRes = await runTikTokHierarchyEdges({
          advertiserId: accountId, baseOrigin: input.baseOrigin, tiktokApiVersion, pageSize, maxPagesPerRun,
          pagesUsedSoFar: pagesThisRun, edges: input.includeHierarchyEdges,
          headers, secretToRedact, checkpoint: cp, meteredFetch: input.meteredFetch, persistHierarchyRecord,
          saveCheckpoint: async (nextCp) => { cp = nextCp; await saveCheckpoint('running', 'PARTIAL_BUDGET_BOUNDED'); },
        });
        cp = edgeRes.checkpoint; pagesThisRun = edgeRes.pagesConsumed;
        if (edgeRes.pauseStatus) { pauseStatus = edgeRes.pauseStatus; pauseReason = edgeRes.pauseReason; }
      }

      // 3. Bounded resumable TikTok Integrated Report pagination (>100 rows)
      if (!pauseStatus && !cp.insightsComplete) {
        const dataLevel = reportGrain === 'ad' ? 'AUCTION_AD' : reportGrain === 'adgroup' || reportGrain === 'adset' ? 'AUCTION_ADGROUP' : 'AUCTION_CAMPAIGN';
        const dims = reportGrain === 'ad' ? ['ad_id', 'stat_time_day'] : reportGrain === 'adgroup' || reportGrain === 'adset' ? ['adgroup_id', 'stat_time_day'] : ['campaign_id', 'stat_time_day'];
        while (!cp.insightsComplete) {
          if (pagesThisRun >= maxPagesPerRun) { pauseStatus = 'PARTIAL_BUDGET_BOUNDED'; pauseReason = 'MAX_PAGES_PER_RUN_REACHED'; break; }
          const ru = new URL(`/open_api/${tiktokApiVersion}/report/integrated/get/`, input.baseOrigin);
          ru.searchParams.set('advertiser_id', accountId);
          ru.searchParams.set('report_type', 'BASIC');
          ru.searchParams.set('data_level', dataLevel);
          ru.searchParams.set('dimensions', JSON.stringify(dims));
          ru.searchParams.set('metrics', JSON.stringify(TIKTOK_REPORT_METRICS));
          ru.searchParams.set('page', String(cp.insightsPage));
          ru.searchParams.set('page_size', String(pageSize));
          if (input.partitionStart) ru.searchParams.set('start_date', parseStrictDay(input.partitionStart, 'partitionStart'));
          if (input.partitionEnd) ru.searchParams.set('end_date', parseStrictDay(input.partitionEnd, 'partitionEnd'));
          const env = parseTikTokEnvelope(await input.meteredFetch<unknown>({ url: ru.toString(), dataCategory: 'ads_insights', headers, secretToRedact }));
          pagesThisRun += 1;
          const v = validateTikTokPageInfo(env.pageInfo, cp.insightsPage, pageSize, env.list.length);
          for (const raw of env.list) {
            const dim = isRecord(raw.dimensions) ? raw.dimensions : {};
            const met = isRecord(raw.metrics) ? raw.metrics : {};
            const campaignId = requireSafeId(dim.campaign_id ?? raw.campaign_id, 'tiktok.campaign_id');
            const entityId = reportGrain === 'ad' ? requireSafeId(dim.ad_id ?? campaignId, 'tiktok.ad_id')
              : reportGrain === 'adgroup' || reportGrain === 'adset' ? requireSafeId(dim.adgroup_id ?? campaignId, 'tiktok.adgroup_id') : campaignId;
            const day = parseStrictDay(dim.stat_time_day ?? raw.stat_time_day, 'tiktok.stat_time_day');
            const currency = resolveRowCurrency(met.currency ?? dim.currency, cp.account!.currency);
            const meta = campaigns[campaignId];
            const norm: NormalizedInsightRow = {
              entityId, campaignId, dateStart: day, dateStop: day, currency,
              spend: parseOptionalMetric(met.spend, 'decimal', 'spend'),
              impressions: parseOptionalMetric(met.impressions, 'int64', 'impressions'),
              clicks: parseOptionalMetric(met.clicks, 'int64', 'clicks'),
              reach: parseOptionalMetric(met.reach, 'int64', 'reach'),
              frequency: parseOptionalMetric(met.frequency, 'decimal', 'frequency'),
              conversions: parseOptionalMetric(met.conversion ?? met.conversions, 'decimal', 'conversion'),
              conversionValue: parseOptionalMetric(met.total_complete_payment_value, 'decimal', 'total_complete_payment_value'),
              explicitRevision: cleanText(raw.revision, 64),
              campaignName: cleanText(met.campaign_name ?? dim.campaign_name) ?? meta?.n ?? null, adsetName: cleanText(met.adgroup_name ?? dim.adgroup_name), adName: cleanText(met.ad_name ?? dim.ad_name),
              parentEntityId: reportGrain === 'ad' ? (cleanText(dim.adgroup_id) ?? campaignId) : (reportGrain === 'adgroup' || reportGrain === 'adset') ? campaignId : null,
              campaignStatus: meta?.s ?? null, campaignFamily: meta?.f ?? null, objective: meta?.o ?? null,
            };
            cp = { ...cp, insightsAcquiredCount: cp.insightsAcquiredCount + 1 };
            await persistRow(norm, raw, cp.account!);
            if (!input.adsReportingStore && input.adsDestinationBridge) bridgeRowsBuffer.push({ ...raw, currency });
          }
          if (v.truncated) { pauseStatus = 'TRUNCATED_REQUIRES_ASYNC'; pauseReason = 'TIKTOK_REPORT_TRUNCATED'; break; }
          if (!v.hasMore) cp = { ...cp, insightsComplete: true };
          else cp = { ...cp, insightsPage: cp.insightsPage + 1 };
          if (!cp.insightsComplete) await saveCheckpoint('running', 'PARTIAL_BUDGET_BOUNDED');
        }
      }
    }

    if (!input.adsReportingStore && input.adsDestinationBridge && bridgeRowsBuffer.length > 0 && cp.account) {
      const bridgeRes = await input.adsDestinationBridge.persistBatch({
        workspaceId: input.actor.workspaceId, connectionId: input.connectionId,
        connectorId: input.connectorId ?? (provider === 'meta-ads' ? 'meta-system-user-token' : 'tiktok-ads-oauth'),
        provider, advertiserScope: cp.account.id, credentialVersion: input.credentialVersion ?? 1,
        executionMode: isLive ? 'live' : 'synthetic', rows: bridgeRowsBuffer,
        accountCurrency: cp.account.currency, accountTimezone: cp.account.timezone,
        attributionContext: attributionSettings, queryShape, syncedAt: observedAtIso,
      });
      cp = { ...cp, canonicalPersistedCount: cp.canonicalPersistedCount + bridgeRes.recordsPersisted };
    }
  } catch (err) {
    const paused = classifyPauseError(err);
    if (paused) {
      pauseStatus = paused.status;
      pauseReason = paused.reason;
    } else if (err instanceof TikTokNativeContractError) {
      const code = err.code === 'RATE_LIMITED' ? 'PROVIDER_RATE_LIMITED' : err.code;
      throw new DurableAdaptiveError(code, err.status, err.message);
    } else {
      throw err;
    }
  }

  const edgesDone = allRequestedEdgesCompleted(provider, input.includeHierarchyEdges, cp.completedEdges);
  const completed = !pauseStatus && cp.hierarchyComplete && edgesDone && cp.insightsComplete;
  const continuationStatus: NativeAdsContinuationStatus = completed ? 'COMPLETED' : (pauseStatus ?? 'PARTIAL_BUDGET_BOUNDED');
  await saveCheckpoint(completed ? 'completed' : 'partial', continuationStatus);

  return {
    jobId: leased.jobId, routeId: input.route.routeId, provider, executionMode: input.executionMode,
    outboundRequestsCount: input.stats.requests, outboundBytesCount: input.stats.bytes,
    recordsAcquired: cp.insightsAcquiredCount, recordsPersisted: cp.insightsPersistedCount, leadsCreated: 0,
    historyCompleteness: continuationStatus, continuationStatus, pauseReason,
    account: cp.account, hierarchyCount: cp.hierarchyCount, canonicalPersistedCount: cp.canonicalPersistedCount, checkpoint: cp,
  };
}
