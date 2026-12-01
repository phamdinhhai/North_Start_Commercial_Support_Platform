/*
 * Copyright 2023 TikTok Pte. Ltd.
 * Portions adapted from TikTok Business API SDK under the MIT license.
 * See LICENSE.tiktok-business-api-sdk.txt for the complete notice.
 */

// Request definitions extracted from ReportingApi.reportIntegratedGet and
// AccountManagementApi.advertiserInfo. The transport is supplied by North Star.
export interface TikTokGetRequest {
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
}

function buildCollectionParam(param: readonly string[]): string {
  // The SDK's 'multi' format JSON-encodes the parameter as a single value.
  return JSON.stringify(param);
}

export function reportIntegratedGet(
  reportType: string,
  accessToken: string,
  opts: {
    page: number;
    pageSize: number;
    advertiserId: string;
    serviceType: string;
    dataLevel: string;
    dimensions: readonly string[];
    metrics: readonly string[];
    startDate: string;
    endDate: string;
  },
): TikTokGetRequest {
  return {
    path: '/open_api/v1.3/report/integrated/get/',
    query: {
      page: String(opts.page),
      page_size: String(opts.pageSize),
      advertiser_id: opts.advertiserId,
      service_type: opts.serviceType,
      report_type: reportType,
      data_level: opts.dataLevel,
      dimensions: buildCollectionParam(opts.dimensions),
      metrics: buildCollectionParam(opts.metrics),
      start_date: opts.startDate,
      end_date: opts.endDate,
    },
    headers: { 'Access-Token': accessToken },
  };
}

export function advertiserInfo(
  advertiserIds: readonly string[],
  accessToken: string,
  fields: readonly string[],
): TikTokGetRequest {
  return {
    path: '/open_api/v1.3/advertiser/info/',
    query: {
      advertiser_ids: buildCollectionParam(advertiserIds),
      fields: buildCollectionParam(fields),
    },
    headers: { 'Access-Token': accessToken },
  };
}
