import type { MetaInsight, MetaReadPage } from './sdk-connectors';
import type { MetaReportingFacts } from './provider-fact-quality';

/**
 * Provider-native Meta Ads observation/read projection (WP-05).
 * Preserves provider-reported facts, caller-supplied timezone provenance, and
 * explicit UNKNOWN/partial semantics. Never projects revenue, attribution,
 * Lead, Customer, or CommercialEvent semantics (MM-1 / ADR-008, I-08, I-10, I-11).
 */
export interface MetaObservationRecord {
  readonly system: 'meta_ads';
  readonly accountId: string;
  readonly objectType: 'campaign' | 'account';
  readonly objectId: string;
  readonly campaignId: string | null;
  readonly campaignName: string | null;
  readonly dateStart: string;
  readonly dateStop: string;
  readonly impressions: number;
  readonly spend: number;
  readonly reportingFacts: MetaReportingFacts;
  readonly identityStatus: 'PROVIDER_NATIVE_ONLY';
  readonly commercialProjection: 'UNSUPPORTED';
}

export interface MetaObservationReadProjection {
  readonly system: 'meta_ads';
  readonly sourceAuthority: 'synthetic_fixture';
  readonly transportAuthority: 'official_api';
  readonly verification: 'UNVERIFIED';
  readonly completeness: 'UNKNOWN';
  readonly partial: boolean;
  readonly pagesRead: number;
  readonly nextCursor: string | null;
  readonly timezoneSource: 'caller-supplied';
  readonly revenueInference: 'UNSUPPORTED';
  readonly attributionInference: 'UNSUPPORTED';
  readonly records: readonly MetaObservationRecord[];
}

export interface MetaObservationPageReader {
  readPage(dateStart: string, dateStop: string, after?: string): Promise<MetaReadPage>;
}

const MAX_BOUNDED_PAGES = 25;

export function projectMetaInsight(insight: MetaInsight): MetaObservationRecord {
  const campaignId = insight.campaignId ?? null;
  return {
    system: 'meta_ads',
    accountId: insight.accountId,
    objectType: campaignId ? 'campaign' : 'account',
    objectId: campaignId ?? insight.accountId,
    campaignId,
    campaignName: insight.campaignName ?? null,
    dateStart: insight.dateStart,
    dateStop: insight.dateStop,
    impressions: insight.impressions,
    spend: insight.spend,
    reportingFacts: insight.reportingFacts,
    identityStatus: 'PROVIDER_NATIVE_ONLY',
    commercialProjection: 'UNSUPPORTED',
  };
}

/**
 * Execute a bounded read-only Meta SDK pagination sequence and project rows into
 * provider-native observations without claiming history completeness or commercial meaning.
 */
export async function readMetaObservationProjection(
  reader: MetaObservationPageReader,
  input: { readonly dateStart: string; readonly dateStop: string; readonly maxPages?: number },
): Promise<MetaObservationReadProjection> {
  const maxPages = input.maxPages ?? MAX_BOUNDED_PAGES;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_BOUNDED_PAGES) {
    throw new Error('META_PAGE_BOUND_INVALID');
  }
  const records: MetaObservationRecord[] = [];
  const cursors = new Set<string>();
  let after: string | undefined;
  let nextCursor: string | null = null;
  let pagesRead = 0;

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
    const page = await reader.readPage(input.dateStart, input.dateStop, after);
    pagesRead++;
    for (const row of page.records) records.push(projectMetaInsight(row));
    nextCursor = page.nextCursor;
    if (nextCursor === null) break;
    if (cursors.has(nextCursor)) throw new Error('META_PAGINATION_INVALID');
    cursors.add(nextCursor);
    after = nextCursor;
  }

  return {
    system: 'meta_ads',
    sourceAuthority: 'synthetic_fixture',
    transportAuthority: 'official_api',
    verification: 'UNVERIFIED',
    completeness: 'UNKNOWN',
    partial: nextCursor !== null,
    pagesRead,
    nextCursor,
    timezoneSource: 'caller-supplied',
    revenueInference: 'UNSUPPORTED',
    attributionInference: 'UNSUPPORTED',
    records,
  };
}
