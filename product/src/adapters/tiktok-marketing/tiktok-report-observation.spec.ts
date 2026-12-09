import { describe, expect, it } from 'vitest';
import { classifyTikTokReportObservation, prepareTikTokReportObservation } from './tiktok-report-observation';

const scope = { workspaceId: 'fixture-ws', connectionId: 'fixture-connection', advertiserId: '123',
  localDay: '2026-12-01', timezone: 'Asia/Ho_Chi_Minh', currency: 'VND' };
const row = { advertiserId: '123', campaignId: '456', date: scope.localDay, clicks: '0002',
  impressions: '9007199254740993', spend: '19.75000000' };
const delivery = { key: 'fixture-delivery-1', pageDigest: 'first-page', observedAt: '2026-12-02T10:00:00Z', credentialVersion: 1 };
const prior = prepareTikTokReportObservation(scope, delivery, row);
const later = { ...delivery, key: 'fixture-delivery-2', credentialVersion: 2 };

describe('TikTok bounded report observation contract', () => {
  it('pins original precision and scope while denying foreign rows', () => {
    expect(prior).toMatchObject({ scope, delivery, completeness: 'UNKNOWN', nativeMetrics: {
      impressions: '9007199254740993', clicks: '0002', spend: '19.75000000',
    } });
    expect(() => prepareTikTokReportObservation(scope, delivery, { ...row, advertiserId: '789' }))
      .toThrow('TIKTOK_REPORT_SCOPE_MISMATCH');
  });

  it('separates durable replay, delivery collision and semantically repeated observations after rotation', () => {
    expect(classifyTikTokReportObservation(prior, prior)).toBe('DELIVERY_REPLAY');
    expect(classifyTikTokReportObservation(prior, { ...prior, delivery: { ...delivery, pageDigest: 'different' } }))
      .toBe('DELIVERY_KEY_COLLISION');
    const duplicate = prepareTikTokReportObservation(scope, later, { ...row, spend: '19.75', clicks: '2' });
    expect(classifyTikTokReportObservation(prior, duplicate)).toBe('DUPLICATE_OBSERVATION');
  });

  it('recognizes a metric revision, immutable conflict and separate query identity independently', () => {
    const revised = prepareTikTokReportObservation(scope, later, { ...row, impressions: '9007199254740994' });
    expect(classifyTikTokReportObservation(prior, revised)).toBe('METRIC_REVISION');
    expect(classifyTikTokReportObservation(prior, { ...revised, scope: { ...scope, currency: 'USD' } }))
      .toBe('IMMUTABLE_CONTEXT_CONFLICT');
    expect(classifyTikTokReportObservation(prior, { ...revised, queryShape: 'separate-query-v2' }))
      .toBe('SEPARATE_OBSERVATION');
  });
});
