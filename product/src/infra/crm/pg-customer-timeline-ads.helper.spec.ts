import { describe, expect, it } from 'vitest';
import type { SqlExecutor } from '../postgres/postgres.service';
import { loadCustomerAdsAndInteractionTimeline, parseSafeIsoTimestamp } from './pg-customer-timeline-ads.helper';

describe('loadCustomerAdsAndInteractionTimeline', () => {
  it('rejects PII-redacted timestamps safely', () => {
    expect(parseSafeIsoTimestamp('[REDACTED_PII]T21:30:39')).toBeNull();
    expect(parseSafeIsoTimestamp('2026-11-20T04:56:57.000Z')).toBe('2026-11-20T04:56:57.000Z');
  });

  it('aggregates multiple distinct ads, deduplicates paired ad_click/come_from_tiktok_ads, enriches 3-level ads metadata, and builds timestamped events without noise', async () => {
    const db: SqlExecutor = {
      query: async (sql: string) => {
        if (sql.includes('come_from_tiktok_ads')) {
          return {
            rows: [
              {
                receipt_id: 'r-ad2-dummy',
                message_id: 'm-ad2-dummy',
                conversation_id: 'conv-1',
                effective_time: '2026-11-20T04:56:57.000Z',
                has_occurred_at: true,
                speaker: 'staff',
                utterance: 'Tiktok Ads',
                raw_original: {
                  protectedEvidencePayload: {
                    attachments: [{ type: 'come_from_tiktok_ads', ad_id: '1882192370923746' }],
                  },
                },
              },
              {
                receipt_id: 'r-ad2',
                message_id: 'm-ad2',
                conversation_id: 'conv-1',
                effective_time: '2026-11-20T04:56:57.000Z',
                has_occurred_at: true,
                speaker: 'staff',
                utterance: '[Đính kèm]',
                raw_original: {
                  protectedEvidencePayload: {
                    attachments: [{
                      type: 'ad_click',
                      ad_id: '1882192370923746',
                      click_from: 'tiktok',
                      embed_url: 'https://www.tiktok.com/player/v1/7686082555422199047',
                      post_attachments: [{ description: 'Fallback Ad 2' }],
                    }],
                  },
                },
              },
              {
                receipt_id: 'r-ad1',
                message_id: 'm-ad1',
                conversation_id: 'conv-1',
                effective_time: '2026-07-08T03:14:48.000Z',
                has_occurred_at: true,
                speaker: 'staff',
                utterance: '[Đính kèm]',
                raw_original: {
                  protectedEvidencePayload: {
                    attachments: [{
                      type: 'ad_click',
                      ad_id: '1870039792148946',
                      click_from: 'tiktok',
                      post_attachments: [{ description: 'TIKTOK_KEUGOI' }],
                    }],
                  },
                },
              },
            ],
          } as any;
        }
        if (sql.includes('FROM ads_entity_metadata')) {
          return {
            rows: [
              {
                ad_id: '1882192370923746',
                provider: 'tiktok-ads',
                ad_name: 'TIKTOK_mess_nhannv_P132_LPN_LOPCHONGUOIDILAM',
                adgroup_name: 'AdGroup_NguoiDiLam',
                campaign_id: '1882192367890482',
                campaign_name: 'Campaign_NguoiDiLam',
              },
            ],
          } as any;
        }
        return {
          rows: [
            {
              receipt_id: 'r-msg-1',
              message_id: 'm-msg-1',
              conversation_id: 'conv-1',
              effective_time: '2026-12-22T03:36:33.000Z',
              has_occurred_at: true,
              speaker: 'customer',
              utterance: 'Cho mình hỏi lịch học lớp Kaiwa tối',
              raw_original: {},
            },
            {
              receipt_id: 'r-noise',
              message_id: 'm-noise',
              conversation_id: 'conv-1',
              effective_time: '2026-12-22T03:35:00.000Z',
              has_occurred_at: true,
              speaker: 'staff',
              utterance: '[Hệ thống: Unsupported message type: other]',
              raw_original: {
                protectedEvidencePayload: {
                  attachments: [{ type: 'system_message', content_type: 'tiktok_unsupported_message', message: 'Unsupported message type: other' }],
                },
              },
            },
          ],
        } as any;
      },
    };

    const result = await loadCustomerAdsAndInteractionTimeline(
      db,
      'ws-1',
      [{ conversationId: 'conv-1', pageName: 'Học tiếng Nhật cùng cô Yoko', pagePlatform: 'tiktok_business_messaging' }],
      {
        adClicks: [
          { type: 'tt_ads', ad_id: '1882192370923746', inserted_at: '[REDACTED_PII]T04:56:57' },
          { type: 'tt_ads', ad_id: '1885173968350305', inserted_at: '[REDACTED_PII]T10:12:00' },
        ],
      },
    );

    expect(result.adTouchpoints).toHaveLength(3);
    expect(result.adTouchpoints[0]).toMatchObject({
      adId: '1882192370923746',
      adName: 'TIKTOK_mess_nhannv_P132_LPN_LOPCHONGUOIDILAM',
      adGroupName: 'AdGroup_NguoiDiLam',
      campaignName: 'Campaign_NguoiDiLam',
      platform: 'tiktok-ads',
      occurredAt: '2026-11-20T04:56:57.000Z',
    });
    expect(result.adTouchpoints[1]).toMatchObject({
      adId: '1870039792148946',
      adName: 'TIKTOK_KEUGOI',
      occurredAt: '2026-07-08T03:14:48.000Z',
    });
    expect(result.adTouchpoints[2]).toMatchObject({
      adId: '1885173968350305',
      occurredAt: null,
      source: 'customer_profile',
    });

    // Noise unsupported message is excluded, while message_in and both timestamped ad_clicks are ordered DESC
    expect(result.interactionEvents.map((e) => [e.kind, e.occurredAt])).toEqual([
      ['message_in', '2026-12-22T03:36:33.000Z'],
      ['ad_click', '2026-11-20T04:56:57.000Z'],
      ['ad_click', '2026-07-08T03:14:48.000Z'],
    ]);
  });
});
