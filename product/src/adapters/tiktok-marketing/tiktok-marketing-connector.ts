import { advertiserInfo, inventoryGet, reportIntegratedGet, type TikTokGetRequest } from './vendor/tiktok-business-request';
import { TIKTOK_CAMPAIGN_REPORT_QUERY } from './tiktok-report-observation';

const pageSize = 100;
const maxPage = 1000;
const maxResponseBytes = 1024 * 1024;
const dayMs = 24 * 60 * 60 * 1000;
const providerId = /^\d{1,24}$/u;
const fixtureToken = /^tiktok-fixture-[A-Za-z0-9_-]{1,96}$/u;
const managedFixtureToken = /^oauth-fixture-[A-Za-z0-9_-]{32,256}$/u;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const countPattern = /^\d{1,20}$/u;
const spendPattern = /^\d{1,20}(?:\.\d{1,12})?$/u;

export interface TikTokCampaignReportRow {
  readonly advertiserId: string;
  readonly campaignId: string;
  readonly date: string;
  readonly impressions: string;
  readonly clicks: string;
  readonly spend: string;
}

export interface TikTokReportInput {
  readonly campaignId?: string;
  readonly signal?: AbortSignal;
  readonly startDate: string;
  readonly endDate: string;
  readonly page?: number;
}

export interface TikTokReportPage {
  readonly records: readonly TikTokCampaignReportRow[];
  readonly nextPage: number | null;
}

export interface TikTokCampaign {
  readonly advertiserId: string;
  readonly campaignId: string;
}

export interface TikTokAdGroup extends TikTokCampaign {
  readonly adGroupId: string;
}

export interface TikTokAd extends TikTokAdGroup {
  readonly adId: string;
}

export interface TikTokInventoryPage<T> {
  readonly records: readonly T[];
  readonly nextPage: number | null;
}

export class TikTokReadError extends Error {
  constructor(
    readonly code: 'INVALID_SCOPE' | 'INVALID_REPORT_INPUT' | 'AUTH_EXPIRED' | 'FORBIDDEN' |
      'RATE_LIMITED' | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_REJECTED' | 'INVALID_RESPONSE' |
      'SCOPE_MISMATCH' | 'PAGINATION_LIMIT',
    readonly status: number | null = null,
  ) {
    super(code);
    this.name = 'TikTokReadError';
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TikTokReadError('INVALID_RESPONSE');
  }
  return value as Record<string, unknown>;
}

function isoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !dayPattern.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function metric(value: unknown, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new TikTokReadError('INVALID_RESPONSE');
  return value;
}

function readId(value: unknown): string {
  if (typeof value !== 'string' || !providerId.test(value)) throw new TikTokReadError('INVALID_RESPONSE');
  return value;
}

function checkRequestedIds(ids: readonly (string | undefined)[]): void {
  if (ids.some(id => id !== undefined && (typeof id !== 'string' || !providerId.test(id)))) {
    throw new TikTokReadError('INVALID_SCOPE');
  }
}

function checkedLoopback(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TikTokReadError('INVALID_SCOPE');
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
    url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
    throw new TikTokReadError('INVALID_SCOPE');
  }
  return url;
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new TikTokReadError('INVALID_RESPONSE');
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxResponseBytes) {
        await reader.cancel();
        throw new TikTokReadError('INVALID_RESPONSE');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8')) as unknown;
  } catch {
    throw new TikTokReadError('INVALID_RESPONSE');
  }
}

function checkedStatus(status: number): TikTokReadError {
  if (status === 401) return new TikTokReadError('AUTH_EXPIRED', status);
  if (status === 403) return new TikTokReadError('FORBIDDEN', status);
  if (status === 429) return new TikTokReadError('RATE_LIMITED', status);
  return new TikTokReadError(status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_REJECTED', status);
}

function checkedEnvelope(value: unknown): Record<string, unknown> {
  const envelope = record(value);
  if (envelope.code === 0) return record(envelope.data);
  if (typeof envelope.code !== 'number' || !Number.isSafeInteger(envelope.code)) {
    throw new TikTokReadError('INVALID_RESPONSE');
  }
  if ([40016, 40100, 40133].includes(envelope.code)) throw new TikTokReadError('RATE_LIMITED');
  if (envelope.code === 40001) throw new TikTokReadError('FORBIDDEN');
  if ([50000, 60001].includes(envelope.code)) throw new TikTokReadError('PROVIDER_UNAVAILABLE');
  throw new TikTokReadError('PROVIDER_REJECTED');
}

/** One read per call so the native sync owner can persist the receipt before advancing. */
export class TikTokMarketingConnector {
  private readonly base: URL;

  constructor(
    baseUrl: string,
    private readonly accessToken: string,
    private readonly advertiserId: string,
  ) {
    this.base = checkedLoopback(baseUrl);
    const validToken = typeof accessToken === 'string' &&
      (fixtureToken.test(accessToken) || (managedFixtureToken.test(accessToken) && !accessToken.startsWith('oauth-fixture-refresh-')));
    if (!validToken || typeof advertiserId !== 'string' || !providerId.test(advertiserId)) {
      throw new TikTokReadError('INVALID_SCOPE');
    }
  }

  async discoverAdvertiser(): Promise<{ advertiserId: string }> {
    await this.readAdvertiser(['advertiser_id']);
    return { advertiserId: this.advertiserId };
  }

  async readReportingContext(signal?: AbortSignal): Promise<{ currency: string; timezone: string }> {
    const { currency, timezone } = await this.readAdvertiser(['advertiser_id', 'currency', 'timezone'], signal);
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/u.test(currency) ||
        typeof timezone !== 'string' || !/^[A-Za-z0-9_+\-/]{1,64}$/u.test(timezone)) {
      throw new TikTokReadError('INVALID_RESPONSE');
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone });
    } catch {
      throw new TikTokReadError('INVALID_RESPONSE');
    }
    return { currency, timezone };
  }

  private async readAdvertiser(fields: readonly string[], signal?: AbortSignal) {
    const data = await this.get(advertiserInfo([this.advertiserId], this.accessToken, fields), signal);
    if (!Array.isArray(data.list)) throw new TikTokReadError('INVALID_RESPONSE');
    if (data.list.length !== 1) throw new TikTokReadError('SCOPE_MISMATCH');
    const advertiser = record(data.list[0]);
    if (advertiser.advertiser_id !== this.advertiserId) throw new TikTokReadError('SCOPE_MISMATCH');
    return advertiser;
  }

  async readCampaignPage(input: { page?: number; campaignId?: string } = {}): Promise<TikTokInventoryPage<TikTokCampaign>> {
    const { page, campaignId } = input;
    checkRequestedIds([campaignId]);
    return this.readInventory('campaign', page ?? 1, ['advertiser_id', 'campaign_id'],
      campaignId === undefined ? {} : { campaign_ids: [campaignId] }, 'campaignId', row => {
        const id = this.scopeId(row.campaign_id, campaignId);
        return { advertiserId: this.advertiserId, campaignId: id };
      });
  }

  async readAdGroupPage(input: { page?: number; campaignId: string; adGroupId?: string }): Promise<TikTokInventoryPage<TikTokAdGroup>> {
    const { page, campaignId, adGroupId } = input;
    if (campaignId === undefined) throw new TikTokReadError('INVALID_SCOPE');
    checkRequestedIds([campaignId, adGroupId]);
    return this.readInventory('adgroup', page ?? 1, ['advertiser_id', 'campaign_id', 'adgroup_id'],
      { campaign_ids: [campaignId], ...(adGroupId === undefined ? {} : { adgroup_ids: [adGroupId] }) },
      'adGroupId', row => ({
        advertiserId: this.advertiserId,
        campaignId: this.scopeId(row.campaign_id, campaignId),
        adGroupId: this.scopeId(row.adgroup_id, adGroupId),
      }));
  }

  async readAdPage(input: { page?: number; campaignId: string; adGroupId: string; adId?: string }): Promise<TikTokInventoryPage<TikTokAd>> {
    const { page, campaignId, adGroupId, adId } = input;
    if (campaignId === undefined || adGroupId === undefined) throw new TikTokReadError('INVALID_SCOPE');
    checkRequestedIds([campaignId, adGroupId, adId]);
    return this.readInventory('ad', page ?? 1, ['advertiser_id', 'campaign_id', 'adgroup_id', 'ad_id'], {
      campaign_ids: [campaignId], adgroup_ids: [adGroupId], ...(adId === undefined ? {} : { ad_ids: [adId] }),
    }, 'adId', row => ({
      advertiserId: this.advertiserId,
      campaignId: this.scopeId(row.campaign_id, campaignId),
      adGroupId: this.scopeId(row.adgroup_id, adGroupId),
      adId: this.scopeId(row.ad_id, adId),
    }));
  }

  private scopeId(value: unknown, expected?: string): string {
    const id = readId(value);
    if (expected !== undefined && id !== expected) throw new TikTokReadError('SCOPE_MISMATCH');
    return id;
  }

  private async readInventory<T extends Record<K, string>, K extends string>(
    resource: Parameters<typeof inventoryGet>[0],
    page: number,
    fields: readonly string[],
    filtering: Readonly<Record<string, readonly string[]>>,
    idKey: K,
    normalize: (row: Record<string, unknown>) => T,
  ): Promise<TikTokInventoryPage<T>> {
    this.checkPage(page);
    const response = await this.get(inventoryGet(resource, this.accessToken, {
      advertiserId: this.advertiserId, page, pageSize, fields, filtering,
    }));
    const { records, nextPage } = this.responsePage(response, page, raw => {
      const row = record(raw);
      this.scopeId(row.advertiser_id, this.advertiserId);
      return normalize(row);
    });
    if (new Set(records.map(row => row[idKey])).size !== records.length) throw new TikTokReadError('INVALID_RESPONSE');
    return { records, nextPage };
  }

  async readReportPage(input: TikTokReportInput): Promise<TikTokReportPage> {
    const { startDate, endDate, campaignId, signal } = input;
    const page = input.page ?? 1;
    if ((campaignId !== undefined && !providerId.test(campaignId)) || !isoDay(startDate) || !isoDay(endDate) || startDate > endDate ||
      Date.parse(endDate) - Date.parse(startDate) >= 31 * dayMs) {
      throw new TikTokReadError('INVALID_REPORT_INPUT');
    }
    this.checkPage(page);
    const query = TIKTOK_CAMPAIGN_REPORT_QUERY;
    const data = await this.get(reportIntegratedGet(query.reportType, this.accessToken, {
      page,
      pageSize,
      advertiserId: this.advertiserId,
      serviceType: query.serviceType,
      dataLevel: query.dataLevel,
      dimensions: query.dimensions,
      metrics: query.metrics,
      startDate,
      endDate, campaignId,
    }), signal);

    return this.responsePage(data, page, row => {
      const report = this.readReportRow(row, startDate, endDate);
      if (campaignId !== undefined && report.campaignId !== campaignId) throw new TikTokReadError('SCOPE_MISMATCH');
      return report;
    });
  }

  async readScopedDailyReportPage(input: { campaignId: string; date: string; page: number; signal: AbortSignal; currency: string; timezone: string }) {
    const context = await this.readReportingContext(input.signal);
    if (context.currency !== input.currency || context.timezone !== input.timezone) throw new TikTokReadError('SCOPE_MISMATCH');
    input.signal.throwIfAborted();
    const page = await this.readReportPage({ startDate: input.date, endDate: input.date,
      page: input.page, campaignId: input.campaignId, signal: input.signal });
    return { ...page, ...context };
  }

  private checkPage(page: number): void {
    if (!Number.isSafeInteger(page) || page < 1) throw new TikTokReadError('INVALID_REPORT_INPUT');
    if (page > maxPage) throw new TikTokReadError('PAGINATION_LIMIT');
  }

  private responsePage<T>(
    data: Record<string, unknown>, page: number, normalize: (value: unknown) => T,
  ): TikTokInventoryPage<T> {
    const pagination = record(data.page_info);
    const totalPages = pagination.total_page;
    if (!Array.isArray(data.list) || pagination.page !== page ||
      typeof pagination.page_size !== 'number' || !Number.isSafeInteger(pagination.page_size) ||
      pagination.page_size < 0 || pagination.page_size > pageSize || data.list.length > pagination.page_size ||
      typeof totalPages !== 'number' || !Number.isSafeInteger(totalPages) || totalPages < 0 ||
      (totalPages === 0 ? page !== 1 || data.list.length !== 0 : totalPages < page) ||
      (page < totalPages && data.list.length === 0)) {
      throw new TikTokReadError('INVALID_RESPONSE');
    }
    if (page === maxPage && page < totalPages) throw new TikTokReadError('PAGINATION_LIMIT');
    const records = data.list.map(normalize);
    return { records, nextPage: page < totalPages ? page + 1 : null };
  }

  private readReportRow(raw: unknown, startDate: string, endDate: string): TikTokCampaignReportRow {
    const row = record(raw);
    const dimensions = record(row.dimensions);
    const metrics = record(row.metrics);
    const date = typeof dimensions.stat_time_day === 'string'
      ? dimensions.stat_time_day.replace(/ 00:00:00$/u, '')
      : null;
    if (typeof dimensions.campaign_id !== 'string' || !providerId.test(dimensions.campaign_id) || !isoDay(date)) {
      throw new TikTokReadError('INVALID_RESPONSE');
    }
    if (date < startDate || date > endDate ||
      (dimensions.advertiser_id !== undefined && dimensions.advertiser_id !== this.advertiserId) ||
      (row.advertiser_id !== undefined && row.advertiser_id !== this.advertiserId)) {
      throw new TikTokReadError('SCOPE_MISMATCH');
    }
    return {
      advertiserId: this.advertiserId,
      campaignId: dimensions.campaign_id,
      date,
      impressions: metric(metrics.impressions, countPattern),
      clicks: metric(metrics.clicks, countPattern),
      spend: metric(metrics.spend, spendPattern),
    };
  }

  private async get(request: TikTokGetRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const url = new URL(request.path, this.base);
    url.search = new URLSearchParams(request.query).toString();
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { ...request.headers, accept: 'application/json' },
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(2500)]) : AbortSignal.timeout(2500),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw checkedStatus(response.status);
      }
      return checkedEnvelope(await readBoundedJson(response));
    } catch (error) {
      if (error instanceof TikTokReadError) throw error;
      throw new TikTokReadError('PROVIDER_UNAVAILABLE');
    }
  }
}
