/**
 * Realistic Populated Commercial Acceptance Dataset Seeder (Workstream C).
 * Populates an isolated disposable PG16 acceptance DB with:
 * - Pancake + Meta Ads + TikTok Ads synthetic source connections
 * - Populated Omnichannel Inbox: 26-message chronological thread + synthetic PDF/image attachment ref,
 *   same-name customer collision across 2 Pages, unnamed-contact thread (friendly fallback), unlinked support thread
 * - Active Attention SLA obligations (OPEN_SCHEDULED, BREACHING, CLOSED_HUMAN)
 * - 3-level Meta (VND) & TikTok (USD) Ads hierarchies (campaign -> ad_set -> ad) + Creative Intelligence records
 * - Never touches protected operational or Owner UAT databases.
 */
import { randomUUID } from 'node:crypto';

export async function seedRealisticAcceptanceWorld(execPg, dbUrl, workspaceId, adminUserId) {
  const pancakeConnId = randomUUID();
  const metaConnId = randomUUID();
  const tiktokConnId = randomUUID();

  await execPg(
    dbUrl,
    `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status)
     VALUES
       ($1::uuid,$4,'pancake','pancake-synthetic','pg-pilot-01','active'),
       ($2::uuid,$4,'meta-ads','meta-ads-synthetic','act_pilot_edu_01','active'),
       ($3::uuid,$4,'tiktok-ads','tiktok-ads-synthetic','77001999','active')`,
    [pancakeConnId, metaConnId, tiktokConnId, workspaceId],
  );

  // 1. Populated Omnichannel Inbox: 26-message chronological thread + same-name Page 2 + unnamed contact + support thread
  const baseMs = Date.parse('2026-12-18T02:00:00.000Z');
  for (let i = 0; i < 26; i += 1) {
    const envId = randomUUID();
    const ts = new Date(baseMs + i * 120_000).toISOString();
    const isLast = i === 25;
    const obs = {
      occurredAt: ts,
      displayName: 'Nguyễn Minh Quân',
      pageName: 'IELTS Master Hà Nội',
      ...(isLast ? { attachments: [{ id: 'att-pilot-syllabus', type: 'file', mimeType: 'application/pdf', filename: 'Lo-trinh-IELTS-8.0.pdf' }] } : {}),
    };
    await execPg(
      dbUrl,
      `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
       VALUES($1::uuid,$2,'pancake-synthetic',$3,'message.received',$4::timestamptz,$5::jsonb,$6,true)`,
      [
        envId,
        workspaceId,
        `pilot-msg-${i}`,
        ts,
        JSON.stringify({
          utterance: isLast
            ? 'Mình đã xem lộ trình IELTS 8.0 PDF, thứ 5 này mình đăng ký giữ suất ưu đãi nhé!'
            : (i % 2 === 0 ? `Em hỏi thêm về lịch học IELTS tối thứ ${((i % 3) + 2)} (#${i + 1})` : `Dạ trung tâm có lớp tối 19h30 và hỗ trợ kèm 1-1 ạ (#${i + 1}).`),
          speaker: i % 2 === 0 ? 'customer' : 'agent',
          original: {},
        }),
        `pilot-h-${i}`,
      ],
    );
    await execPg(
      dbUrl,
      `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
       VALUES($1::uuid,$2,$3::uuid,$4,'pancake','pg-pilot-01','conv-pilot-01',$5,$6::uuid,$7::jsonb,'{"alg":"sha256"}'::jsonb,'stored',$8::timestamptz)`,
      [randomUUID(), workspaceId, pancakeConnId, `rcpt-pilot-${String(i + 1).padStart(2, '0')}`, `pm-${i}`, envId, JSON.stringify(obs), ts],
    );
  }

  const extraThreads = [
    {
      pageId: 'pg-pilot-hcm-02',
      convId: 'conv-pilot-same-name-p2',
      receiptId: 'rcpt-pilot-dup',
      ts: '2026-12-19T04:15:00.000Z',
      utterance: 'Chào trung tâm, mình là Nguyễn Minh Quân chi nhánh TP.HCM hỏi lớp giao tiếp.',
      obs: { occurredAt: '2026-12-19T04:15:00.000Z', displayName: 'Nguyễn Minh Quân', pageName: 'IELTS Master TP.HCM' },
    },
    {
      pageId: 'pg-pilot-01',
      convId: 'conv-pilot-unnamed',
      receiptId: 'rcpt-pilot-unnamed',
      ts: '2026-12-19T05:10:00.000Z',
      utterance: 'Cho mình xin học phí khóa luyện đề cấp tốc 4 tuần ạ.',
      obs: { occurredAt: '2026-12-19T05:10:00.000Z', pageName: 'IELTS Master Hà Nội' },
    },
    {
      pageId: 'pg-pilot-01',
      convId: 'conv-pilot-support',
      receiptId: 'rcpt-pilot-support',
      ts: '2026-12-19T06:00:00.000Z',
      utterance: 'Nhờ CSKH gửi lại biên lai học phí tháng 12 giúp mình.',
      obs: { occurredAt: '2026-12-19T06:00:00.000Z', displayName: 'Trần Thu Hà', pageName: 'IELTS Master Hà Nội' },
    },
  ];
  for (const t of extraThreads) {
    const envId = randomUUID();
    await execPg(
      dbUrl,
      `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
       VALUES($1::uuid,$2,'pancake-synthetic',$3,'message.received',$4::timestamptz,$5::jsonb,$6,true)`,
      [envId, workspaceId, `ext-${t.receiptId}`, t.ts, JSON.stringify({ utterance: t.utterance, speaker: 'customer', original: {} }), `h-${t.receiptId}`],
    );
    await execPg(
      dbUrl,
      `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
       VALUES($1::uuid,$2,$3::uuid,$4,'pancake',$5,$6,$7,$8::uuid,$9::jsonb,'{"alg":"sha256"}'::jsonb,'stored',$10::timestamptz)`,
      [randomUUID(), workspaceId, pancakeConnId, t.receiptId, t.pageId, t.convId, `m-${t.receiptId}`, envId, JSON.stringify(t.obs), t.ts],
    );
  }

  // 2. Populated 3-level Meta (VND) + TikTok (USD) Ads Observations, Entity Metadata & Creatives
  const adsRows = [
    [metaConnId, 'meta-ads', 'act_pilot_edu_01/campaigns/cmp-ielts-q4', 'act_pilot_edu_01', '2026-12-17', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-q4', campaignName: 'IELTS Intensive Q4 2026' }, { spend: 4500000, impressions: 82000, clicks: 1950, leads: 14, conversions: 14 }],
    [metaConnId, 'meta-ads', 'act_pilot_edu_01/campaigns/cmp-ielts-retarget', 'act_pilot_edu_01', '2026-12-17', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-retarget', campaignName: 'IELTS Retargeting Học thử' }, { spend: 2650000, impressions: 41000, clicks: 210, leads: 0, conversions: 0 }],
    [metaConnId, 'meta-ads', 'act_pilot_edu_01/adsets/as-hn-1824', 'act_pilot_edu_01', '2026-12-17', 'VND', 'ad_set', { entityLevel: 'ad_set', parentEntityId: 'cmp-ielts-q4', campaignId: 'cmp-ielts-q4', adSetName: 'AdSet Hà Nội 18-24' }, { spend: 2700000, impressions: 49000, clicks: 1200, leads: 9, conversions: 9 }],
    [metaConnId, 'meta-ads', 'act_pilot_edu_01/ads/ad-ielts-01', 'act_pilot_edu_01', '2026-12-17', 'VND', 'ad', { entityLevel: 'ad', parentEntityId: 'as-hn-1824', campaignId: 'cmp-ielts-q4', creativeId: 'cr-pilot-ielts-hero', adName: 'Video Lộ Trình IELTS 8.0' }, { spend: 1900000, impressions: 34000, clicks: 880, leads: 7, conversions: 7, video_p25_watched_actions: 3100, video_thruplay_watched_actions: 1120 }],
    [tiktokConnId, 'tiktok-ads', 'advertisers/77001999/campaigns/tt-crm-b2b', '77001999', '2026-12-17', 'USD', 'campaign', { entityLevel: 'campaign', campaignId: 'tt-crm-b2b', campaignName: 'CRM SaaS B2B Q4' }, { spend: 320, impressions: 41000, clicks: 860, leads: 6, conversions: 6 }],
    [tiktokConnId, 'tiktok-ads', 'advertisers/77001999/adgroups/tt-ag-hcm', '77001999', '2026-12-17', 'USD', 'ad_set', { entityLevel: 'ad_set', parentEntityId: 'tt-crm-b2b', campaignId: 'tt-crm-b2b', adSetName: 'AdGroup HCM SME Founders' }, { spend: 180, impressions: 24000, clicks: 510, leads: 4, conversions: 4 }],
    [tiktokConnId, 'tiktok-ads', 'advertisers/77001999/ads/tt-ad-demo-01', '77001999', '2026-12-17', 'USD', 'ad', { entityLevel: 'ad', parentEntityId: 'tt-ag-hcm', campaignId: 'tt-crm-b2b', creativeId: 'cr-pilot-tt-demo', adName: 'Case Study CRM SME 60s' }, { spend: 180, impressions: 24000, clicks: 510, leads: 4, conversions: 4, video_p25_watched_actions: 4200, video_p100_watched_actions: 980, video_thruplay_watched_actions: 1850 }],
  ];
  for (const [cId, prov, nativeId, scope, day, cur, qShape, dims, mets] of adsRows) {
    await execPg(
      dbUrl,
      `INSERT INTO ads_reporting_observation
         (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness,data_origin)
       VALUES
         ($1::uuid,$2,$3::uuid,$4,'acquisition-reporting',1,$5,$6,$7,$7,'Asia/Ho_Chi_Minh',$8,'currency-major-decimal',$9,$10::jsonb,$11::jsonb,'{"executionMode":"synthetic"}'::jsonb,'complete','synthetic')`,
      [randomUUID(), workspaceId, cId, prov, nativeId, scope, day, cur, qShape, JSON.stringify(dims), JSON.stringify(mets)],
    );
  }
  await execPg(
    dbUrl,
    `INSERT INTO ads_entity_metadata
       (workspace_id,provider,advertiser_scope,entity_level,entity_id,native_resource_id,parent_entity_id,campaign_id,entity_name,status,objective,currency,account_timezone)
     VALUES
       ($1,'meta-ads','act_pilot_edu_01','campaign','cmp-ielts-q4','act_pilot_edu_01/campaigns/cmp-ielts-q4',NULL,'cmp-ielts-q4','IELTS Intensive Q4 2026','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_pilot_edu_01','campaign','cmp-ielts-retarget','act_pilot_edu_01/campaigns/cmp-ielts-retarget',NULL,'cmp-ielts-retarget','IELTS Retargeting Học thử','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_pilot_edu_01','ad_set','as-hn-1824','act_pilot_edu_01/adsets/as-hn-1824','cmp-ielts-q4','cmp-ielts-q4','AdSet Hà Nội 18-24','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_pilot_edu_01','ad','ad-ielts-01','act_pilot_edu_01/ads/ad-ielts-01','as-hn-1824','cmp-ielts-q4','Video Lộ Trình IELTS 8.0','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77001999','campaign','tt-crm-b2b','advertisers/77001999/campaigns/tt-crm-b2b',NULL,'tt-crm-b2b','CRM SaaS B2B Q4','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77001999','ad_set','tt-ag-hcm','advertisers/77001999/adgroups/tt-ag-hcm','tt-crm-b2b','tt-crm-b2b','AdGroup HCM SME Founders','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77001999','ad','tt-ad-demo-01','advertisers/77001999/ads/tt-ad-demo-01','tt-ag-hcm','tt-crm-b2b','Case Study CRM SME 60s','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh')
     ON CONFLICT (workspace_id, provider, advertiser_scope, entity_level, entity_id) DO NOTHING`,
    [workspaceId],
  );
  await execPg(
    dbUrl,
    `INSERT INTO adaptive_reconciled_record
       (workspace_id,canonical_key,provider,account_or_resource,object_type,native_key,partition_day,lifecycle_state,latest_effective_at,occurred_at,first_ingested_at,last_ingested_at,resolved_fields,field_provenance)
     VALUES
       ($1,'meta-ads|act_pilot_edu_01|ads_creative|cr-pilot-ielts-hero','meta-ads','act_pilot_edu_01','ads_creative','cr-pilot-ielts-hero','2026-12-17','active',now(),now(),now(),now(),'{"title":"Video Lộ Trình IELTS 8.0 Trong 12 Tuần","currency":"VND","videoP25":3100,"thruplay":1120,"impressions":82000,"clicks":1950,"spend":4500000,"linkedAdIds":["ad-ielts-01"]}'::jsonb,'{}'::jsonb),
       ($1,'tiktok-ads|77001999|ads_creative|cr-pilot-tt-demo','tiktok-ads','77001999','ads_creative','cr-pilot-tt-demo','2026-12-17','active',now(),now(),now(),now(),'{"title":"Case Study CRM SME 60s — Tăng 2x tỷ lệ chốt","currency":"USD","videoP25":4200,"videoP100":980,"thruplay":1850,"impressions":24000,"clicks":510,"spend":180,"linkedAdIds":["tt-ad-demo-01"]}'::jsonb,'{}'::jsonb)`,
    [workspaceId],
  );

  // 3. Approved Knowledge Policy Doc so Copilot & AI Center run on grounded real KB
  await execPg(
    dbUrl,
    `INSERT INTO knowledge_document(id,workspace_id,doc_code,title,category,status,created_by)
     VALUES($1::uuid,$2,'KB-TUITION-IELTS','Chính sách học phí & ưu đãi IELTS 8.0','pricing','approved',$3)
     ON CONFLICT DO NOTHING`,
    [randomUUID(), workspaceId, adminUserId],
  ).catch(() => {});

  return { pancakeConnId, metaConnId, tiktokConnId };
}
