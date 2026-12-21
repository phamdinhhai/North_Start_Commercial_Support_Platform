/**
 * North Start — Owner-Accessible Local Acceptance Environment (UAT Runtime).
 * Serves compiled NestJS (`product/dist`) + built React (`frontend/dist`) on http://127.0.0.1:3500/v1/app/
 * with local OIDC Role Picker on http://127.0.0.1:3501 and isolated PostgreSQL DB `north_start_owner_uat` (:55501).
 *
 * STRICT SAFETY GUARDRAILS:
 * - NEVER touches Commercial Stable :3000 (`b426fba`), AI Lab :3100, or operational DB `north_start_op` (:55460).
 * - MODEL_PROVIDER_MODE=disabled (OD-06 strictly HOLD, $0 hosted spend).
 * - PROVIDER_EXECUTION_MODE=disabled (OD-04 live providers strictly HOLD, synthetic fixtures only).
 * - WORKFLOW_AUTOMATION_WORKER_ENABLED=false, ASSERTION_DELIVERY_ENABLED=false.
 */
import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { registerFrontend } from './pilot/frontend.mjs';

const productDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { Client } = require(path.join(productDir, 'node_modules/pg'));

const APP_PORT = Number(process.env.OWNER_UAT_PORT || 3500);
const IDP_PORT = Number(process.env.OWNER_UAT_IDP_PORT || 3501);
const APP_ORIGIN = `http://127.0.0.1:${APP_PORT}`;
const ISSUER = `http://127.0.0.1:${IDP_PORT}`;
const WORKSPACE_ID = 'owner-uat-unified';

const dbUrlRaw = process.env.OWNER_UAT_DATABASE_URL || '';
const dbTarget = new URL(dbUrlRaw || 'invalid:');
if (!['postgres:', 'postgresql:'].includes(dbTarget.protocol) || dbTarget.hostname !== '127.0.0.1' || dbTarget.port === '55460' || dbTarget.pathname === '/north_start_op') {
  throw new Error('OWNER_UAT_DATABASE_URL must point to an isolated loopback PostgreSQL database (NEVER :55460 or north_start_op)');
}

const UAT_ACCOUNTS = [
  { subject: 'uat-admin', label: 'Admin — Toàn quyền quản trị, Integration Center, Model Center, AI Governance', baseRole: 'admin', email: 'admin@uat.northstart.local' },
  { subject: 'uat-manager', label: 'Manager — Manager Cockpit, Ngoại lệ SLA, Ads, AG-05, Revenue Attribution', baseRole: 'manager', email: 'manager@uat.northstart.local' },
  { subject: 'uat-marketing', label: 'Marketing — Ads Explorer, Creative Intelligence, AG-05, Attribution (manager scope)', baseRole: 'manager', email: 'marketing@uat.northstart.local' },
  { subject: 'uat-sales', label: 'Sales — Daily Work Center, Leads, Customer 360, Inbox, W1 Quotes/Orders (403 Admin/AG-05)', baseRole: 'sales', email: 'sales@uat.northstart.local' },
  { subject: 'uat-customer-service', label: 'Customer Service — Inbox đa kênh, Customer 360 Retention, Knowledge Base (403 Admin/AG-05)', baseRole: 'sales', email: 'cs@uat.northstart.local' },
];

async function startUatIdp(port, appOrigin) {
  const issuer = `http://127.0.0.1:${port}`;
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'owner-uat-v1', alg: 'RS256', use: 'sig' };
  const transactions = new Map();
  const codes = new Map();
  const opaque = () => randomBytes(32).toString('base64url');
  const redirectUri = `${appOrigin}/v1/auth/callback`;
  const validSubjects = new Set(UAT_ACCOUNTS.map((a) => a.subject));

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', issuer);
      res.setHeader('Cache-Control', 'no-store');
      if (url.pathname === '/jwks') {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ keys: [jwk] }));
      }
      if (url.pathname === '/authorize' && req.method === 'GET') {
        const p = url.searchParams;
        if (p.get('client_id') !== 'north-start-uat' || p.get('redirect_uri') !== redirectUri || p.get('response_type') !== 'code' ||
            p.get('code_challenge_method') !== 'S256' || !p.get('nonce') || !p.get('state')) {
          throw new Error('invalid authorize request');
        }
        const tx = opaque();
        transactions.set(tx, { params: p, expires: Date.now() + 300_000 });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        const options = UAT_ACCOUNTS.map((a) => `<option value="${a.subject}">${a.label}</option>`).join('');
        return res.end(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>North Start — Owner UAT Role Sign-In</title>
<style>body{font-family:system-ui,sans-serif;background:#f5f7fb;color:#17233b;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0}
.card{background:#fff;border:1px solid #d9e2ec;border-radius:12px;padding:28px;max-width:540px;width:92%;box-shadow:0 8px 24px rgba(23,35,59,.08)}
h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#486581;margin:0 0 18px}
select,button{width:100%;padding:10px 12px;border-radius:8px;font-size:14px;box-sizing:border-box}
select{border:1px solid #bcccdc;margin:6px 0 16px;background:#fff}
button{background:#2457d6;color:#fff;border:none;font-weight:600;cursor:pointer}
.badge{display:inline-block;background:#fef3c7;color:#92400e;font-size:11px;font-weight:600;padding:3px 8px;border-radius:999px;margin-bottom:10px}
</style></head><body><div class="card">
<span class="badge">SYNTHETIC OWNER UAT · LIVE PROVIDERS &amp; HOSTED AI DISABLED</span>
<h1>Đăng nhập Môi trường Nghiệm thu (Owner UAT)</h1>
<p>Chọn vai trò nghiệp vụ để kiểm thử trực tiếp trên dữ liệu giả lập đại diện (cơ sở dữ liệu cách ly <code>north_start_owner_uat</code>).</p>
<form method="post" action="/choose"><input type="hidden" name="transaction" value="${tx}">
<label for="account">Vai trò kiểm thử (Account)</label>
<select id="account" name="account">${options}</select>
<button type="submit">Tiếp tục đăng nhập</button></form></div></body></html>`);
      }
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) throw new Error('body too large');
      }
      const p = new URLSearchParams(raw);
      if (url.pathname === '/choose' && req.method === 'POST') {
        const tx = transactions.get(p.get('transaction'));
        transactions.delete(p.get('transaction'));
        const subject = p.get('account') || '';
        if (!tx || tx.expires < Date.now() || !validSubjects.has(subject)) throw new Error('invalid account');
        const code = opaque();
        codes.set(code, { ...tx, account: subject });
        const target = new URL(redirectUri);
        target.searchParams.set('code', code);
        target.searchParams.set('state', tx.params.get('state') || '');
        res.writeHead(302, { Location: target.href });
        return res.end();
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const code = codes.get(p.get('code'));
        codes.delete(p.get('code'));
        if (!code || code.expires < Date.now() || p.get('client_id') !== 'north-start-uat' || p.get('redirect_uri') !== redirectUri ||
            p.get('grant_type') !== 'authorization_code' ||
            createHash('sha256').update(p.get('code_verifier') || '').digest('base64url') !== code.params.get('code_challenge')) {
          throw new Error('invalid token exchange');
        }
        const acct = UAT_ACCOUNTS.find((a) => a.subject === code.account);
        const sign = (audience, payload) => new SignJWT(payload)
          .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
          .setIssuer(issuer).setAudience(audience).setSubject(code.account)
          .setIssuedAt().setExpirationTime('10m').sign(privateKey);
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({
          token_type: 'Bearer',
          expires_in: 600,
          access_token: await sign('north-start-uat-api', { email: acct?.email }),
          id_token: await sign('north-start-uat', { nonce: code.params.get('nonce'), email: acct?.email }),
        }));
      }
      res.writeHead(404).end();
    } catch {
      res.writeHead(400).end('UAT OIDC protocol rejected');
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return server;
}

async function seedRepresentativeSyntheticFixtures(db, adminActor, app) {
  const existing = await db.query('SELECT count(*)::int AS n FROM crm_customer WHERE workspace_id = $1', [WORKSPACE_ID]);
  if (existing.rows[0].n > 0) {
    console.log('[OWNER-UAT] Representative synthetic fixtures already seeded in north_start_owner_uat.');
    return;
  }
  console.log('[OWNER-UAT] Seeding comprehensive representative synthetic fixtures...');

  // 1. Source Connections (Pancake + dedicated synthetic Meta Ads & TikTok Ads) + Adaptive Routes + Repair Proposal
  const connId = randomUUID();
  const metaAdsConnId = randomUUID();
  const tiktokAdsConnId = randomUUID();
  await db.query(
    `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status)
     VALUES
       ($1::uuid,$4,'pancake','pancake-synthetic','pg-uat-edu-01','active'),
       ($2::uuid,$4,'meta-ads','meta-ads-synthetic','act_uat_edu_01','active'),
       ($3::uuid,$4,'tiktok-ads','tiktok-ads-synthetic','77001999','active')`,
    [connId, metaAdsConnId, tiktokAdsConnId, WORKSPACE_ID],
  );
  await db.query(
    `INSERT INTO adaptive_acquisition_route
       (workspace_id,route_id,provider,account_or_resource,object_type,route_family,acquisition_modes,authority_precedence,field_coverage,allowed_scope,retention_policy,cost_estimate,rate_limit_behavior,replay_support,content_privacy_boundary,qualification_state,freshness_target_minutes,connection_id)
     VALUES
       ($1,'uat-pancake-edu-rt','pancake','pg-uat-edu-01','conversation_message','official_rest_sdk_mcp',ARRAY['backfill','reconciliation'],100,ARRAY['messages','attachments','customer_context'],ARRAY['messages.read'],'immutable','low_api_quota','backoff','cursor','full_authorized_content','QUALIFIED_OFFLINE',15,$2::uuid),
       ($1,'uat-meta-ads-rt','meta-ads','act_uat_edu_01','ads_reporting_observation','official_rest_sdk_mcp',ARRAY['backfill','reconciliation'],100,ARRAY['spend','impressions','clicks','conversions'],ARRAY['ads.read'],'immutable','low_api_quota','backoff','cursor','full_authorized_content','QUALIFIED_OFFLINE',60,$3::uuid),
       ($1,'uat-tiktok-ads-rt','tiktok-ads','77001999','ads_reporting_observation','official_rest_sdk_mcp',ARRAY['backfill','reconciliation'],100,ARRAY['spend','impressions','clicks','conversions'],ARRAY['ads.read'],'immutable','low_api_quota','backoff','cursor','full_authorized_content','QUALIFIED_OFFLINE',60,$4::uuid)
     ON CONFLICT (workspace_id, route_id) DO NOTHING`,
    [WORKSPACE_ID, connId, metaAdsConnId, tiktokAdsConnId],
  );
  const repairPropId = randomUUID();
  await db.query(
    `INSERT INTO adaptive_repair_proposal
       (proposal_id,workspace_id,route_id,provider,object_type,requested_scope,evidence_summary,risk_level,status,proposed_by)
     VALUES
       ($1::uuid,$2,'uat-meta-ads-rt','meta-ads','ads_reporting_observation',$3::jsonb,'Thiếu 1 dòng báo cáo chiến dịch ngày 2026-12-18 (dữ liệu UAT giả lập)','low','proposed',$4)`,
    [
      repairPropId,
      WORKSPACE_ID,
      JSON.stringify({
        accountOrResource: 'act_uat_edu_01',
        partitionStart: '2026-12-18',
        partitionEnd: '2026-12-18',
        missingCanonicalKeys: ['meta-ads|ads_reporting_observation|act_uat_edu_01|async:campaign:cmp-uat-missing:2026-12-18:2026-12-18'],
      }),
      adminActor.userId,
    ],
  );

  // 2. Customers (General Sales + Education/Telesales + Same-Name Disambiguation), Notes, Tags, Leads
  const { NativeCrmService } = require('../dist/application/crm/native-crm.service.js');
  const crm = app.get(NativeCrmService);
  const c1Res = await crm.createCustomer(adminActor, { displayName: 'Nguyễn Minh Anh', phone: '0901234501', email: 'minhanh.edu@uat.local' });
  const c2Res = await crm.createCustomer(adminActor, { displayName: 'Công ty TNHH Minh Quang', phone: '0901234502', email: 'ops@minhquang.uat.local' });
  const c3Res = await crm.createCustomer(adminActor, { displayName: 'Trần Thu Hà', phone: '0901234503', email: 'thuha.ielts@uat.local' });
  const cust1 = c1Res.customer?.id || c1Res.id;
  const cust2 = c2Res.customer?.id || c2Res.id;
  const cust3 = c3Res.customer?.id || c3Res.id;

  await db.query(
    `INSERT INTO crm_customer_tag(workspace_id,customer_id,tag_key,tag_label,created_by)
     VALUES
       ($1,$2::uuid,'vip-ielts','VIP-IELTS',$4),
       ($1,$3::uuid,'b2b-enterprise','B2B-ENTERPRISE',$4),
       ($1,$2::uuid,'retention-q4','RETENTION-Q4',$4)`,
    [WORKSPACE_ID, cust1, cust2, adminActor.userId],
  );
  await db.query(
    `INSERT INTO crm_customer_note(id,workspace_id,customer_id,body,author_user_id)
     VALUES
       ($1::uuid,$3,$4::uuid,'Học viên đã hoàn tất thanh toán khóa IELTS Intensive 7.0 (12.500.000 VND), cần nhắc lịch kiểm tra đầu vào thứ 6.',$6),
       ($2::uuid,$3,$5::uuid,'Khách doanh nghiệp quan tâm Gói CRM Pro 25 user, đã gửi báo giá nháp chờ Manager phê duyệt chiết khấu.',$6)`,
    [randomUUID(), randomUUID(), WORKSPACE_ID, cust1, cust2, adminActor.userId],
  );

  await db.query(
    `INSERT INTO lead(id,workspace_id,customer_id,conversation_source,acquisition_lineage,attribution,status,display_name,owner_user_id)
     VALUES
       ($1::uuid,$3,NULL,'pancake','meta_ads:cmp-ielts-q4','unknown','Follow-up','Đăng ký khóa IELTS Intensive 7.0 — Nguyễn Minh Anh',$4),
       ($2::uuid,$3,NULL,'pancake','tiktok_ads:tt-crm-b2b','unknown','New','Triển khai CRM Pro 25 nhân sự — Công ty Minh Quang',$4)`,
    [randomUUID(), randomUUID(), WORKSPACE_ID, adminActor.userId],
  );

  // 3. Omnichannel Inbox: 115-message history pagination + Same-name customer on Page 2 + Support thread with ZERO Lead
  const baseMs = Date.parse('2026-12-10T01:00:00.000Z');
  for (let i = 0; i < 115; i += 1) {
    const envId = randomUUID();
    const ts = new Date(baseMs + i * 60_000).toISOString();
    await db.query(
      `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
       VALUES($1::uuid,$2,'pancake-synthetic',$3,'message.received',$4::timestamptz,$5::jsonb,$6,true)`,
      [envId, WORKSPACE_ID, `uat-msg-${i}`, ts, JSON.stringify({ utterance: i === 114 ? 'Em đã chuyển khoản 12.500.000 VND cho khóa IELTS Intensive 7.0 rồi ạ.' : `Tin nhắn tư vấn UAT #${i + 1}`, speaker: i % 2 === 0 ? 'customer' : 'agent', original: {} }), `uath-${i}`],
    );
    await db.query(
      `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
       VALUES($1::uuid,$2,$3::uuid,$4,'pancake','pg-uat-edu-01','conv-uat-115-history',$5,$6::uuid,$7::jsonb,'{"alg":"sha256"}'::jsonb,'stored',$8::timestamptz)`,
      [randomUUID(), WORKSPACE_ID, connId, `uat-rcpt-${i}`, `um-${i}`, envId, JSON.stringify({ occurredAt: ts, displayName: 'Nguyễn Minh Anh' }), ts],
    );
  }
  const dupEnv = randomUUID();
  await db.query(
    `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
     VALUES($1::uuid,$2,'pancake-synthetic','uat-dup-1','message.received','2026-12-18T11:30:00Z',$3::jsonb,'uat-dup-h',true)`,
    [dupEnv, WORKSPACE_ID, JSON.stringify({ utterance: 'Chào shop, mình là Nguyễn Minh Anh ở cơ sở HCM (Page 2), hỏi lịch khai giảng tháng 1.', speaker: 'customer', original: {} })],
  );
  await db.query(
    `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
     VALUES($1::uuid,$2,$3::uuid,'uat-rcpt-dup','pancake','pg-uat-hcm-02','conv-uat-same-name-p2','um-dup',$4::uuid,$5::jsonb,'{"alg":"sha256"}'::jsonb,'stored','2026-12-18T11:30:00Z')`,
    [randomUUID(), WORKSPACE_ID, connId, dupEnv, JSON.stringify({ occurredAt: '2026-12-18T11:30:00Z', displayName: 'Nguyễn Minh Anh' })],
  );
  const supEnv = randomUUID();
  await db.query(
    `INSERT INTO commercial_envelope(id,workspace_id,connection,external_record_id,external_event_type,source_captured_at,raw_payload,raw_payload_hash,is_synthetic)
     VALUES($1::uuid,$2,'pancake-synthetic','uat-sup-1','message.received','2026-12-18T12:00:00Z',$3::jsonb,'uat-sup-h',true)`,
    [supEnv, WORKSPACE_ID, JSON.stringify({ utterance: 'Nhờ bộ phận CSKH gửi lại hóa đơn PDF tháng 11 giúp mình (luồng hỗ trợ, không tạo Lead).', speaker: 'customer', original: {} })],
  );
  await db.query(
    `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,envelope_id,observation,receipt_digest,disposition,created_at)
     VALUES($1::uuid,$2,$3::uuid,'uat-rcpt-sup','pancake','pg-uat-edu-01','conv-uat-support-no-lead','um-sup',$4::uuid,$5::jsonb,'{"alg":"sha256"}'::jsonb,'stored','2026-12-18T12:00:00Z')`,
    [randomUUID(), WORKSPACE_ID, connId, supEnv, JSON.stringify({ occurredAt: '2026-12-18T12:00:00Z', displayName: 'Trần Thu Hà' })],
  );

  // 4. Ads Hierarchy (Meta VND + TikTok USD, multi-day 3-level campaign -> ad_set -> ad, strictly tagged data_origin = 'synthetic')
  const synthObs = [
    // Meta VND — Campaign cmp-ielts-q4 (3 days) + AdSet as-hn-1824 + Ads ad-ielts-01 & ad-ielts-02
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/campaigns/cmp-ielts-q4', 'act_uat_edu_01', '2026-12-14', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-q4', campaignName: 'IELTS Intensive Q4 2026' }, { spend: 3800000, impressions: 68000, clicks: 1580, leads: 11, conversions: 11 }],
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/campaigns/cmp-ielts-q4', 'act_uat_edu_01', '2026-12-15', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-q4', campaignName: 'IELTS Intensive Q4 2026' }, { spend: 4500000, impressions: 82000, clicks: 1950, leads: 14, conversions: 14 }],
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/campaigns/cmp-ielts-q4', 'act_uat_edu_01', '2026-12-16', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-q4', campaignName: 'IELTS Intensive Q4 2026' }, { spend: 4100000, impressions: 74500, clicks: 1790, leads: 13, conversions: 13 }],
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/campaigns/cmp-ielts-retarget', 'act_uat_edu_01', '2026-12-15', 'VND', 'campaign', { entityLevel: 'campaign', campaignId: 'cmp-ielts-retarget', campaignName: 'IELTS Retargeting Học thử' }, { spend: 2650000, impressions: 41000, clicks: 210, leads: 0, conversions: 0 }],
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/adsets/as-hn-1824', 'act_uat_edu_01', '2026-12-15', 'VND', 'ad_set', { entityLevel: 'ad_set', parentEntityId: 'cmp-ielts-q4', campaignId: 'cmp-ielts-q4', adSetName: 'AdSet Hà Nội 18-24' }, { spend: 2700000, impressions: 49000, clicks: 1200, leads: 9, conversions: 9 }],
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/adsets/as-hcm-2235', 'act_uat_edu_01', '2026-12-15', 'VND', 'ad_set', { entityLevel: 'ad_set', parentEntityId: 'cmp-ielts-q4', campaignId: 'cmp-ielts-q4', adSetName: 'AdSet HCM Người đi làm' }, { spend: 1800000, impressions: 33000, clicks: 750, leads: 5, conversions: 5 }],
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/ads/ad-ielts-01', 'act_uat_edu_01', '2026-12-15', 'VND', 'ad', { entityLevel: 'ad', parentEntityId: 'as-hn-1824', campaignId: 'cmp-ielts-q4', creativeId: 'cr-uat-ielts-hero', adName: 'META_mess_ielts70_HN_VideoLoTrinh' }, { spend: 1900000, impressions: 34000, clicks: 880, leads: 7, conversions: 7, video_p25_watched_actions: 3100, video_thruplay_watched_actions: 1120 }],
    [metaAdsConnId, 'meta-ads', 'act_uat_edu_01/ads/ad-ielts-02', 'act_uat_edu_01', '2026-12-15', 'VND', 'ad', { entityLevel: 'ad', parentEntityId: 'as-hn-1824', campaignId: 'cmp-ielts-q4', adName: 'META_mess_ielts70_HN_BannerHocBong' }, { spend: 800000, impressions: 15000, clicks: 320, leads: 2, conversions: 2 }],
    // TikTok USD — Campaign tt-crm-b2b (3 days) + AdGroup tt-ag-hcm + Ad tt-ad-demo-01
    [tiktokAdsConnId, 'tiktok-ads', 'advertisers/77001999/campaigns/tt-crm-b2b', '77001999', '2026-12-14', 'USD', 'campaign', { entityLevel: 'campaign', campaignId: 'tt-crm-b2b', campaignName: 'CRM SaaS B2B Q4' }, { spend: 280, impressions: 36500, clicks: 740, leads: 5, conversions: 5 }],
    [tiktokAdsConnId, 'tiktok-ads', 'advertisers/77001999/campaigns/tt-crm-b2b', '77001999', '2026-12-15', 'USD', 'campaign', { entityLevel: 'campaign', campaignId: 'tt-crm-b2b', campaignName: 'CRM SaaS B2B Q4' }, { spend: 320, impressions: 41000, clicks: 860, leads: 6, conversions: 6 }],
    [tiktokAdsConnId, 'tiktok-ads', 'advertisers/77001999/campaigns/tt-crm-b2b', '77001999', '2026-12-16', 'USD', 'campaign', { entityLevel: 'campaign', campaignId: 'tt-crm-b2b', campaignName: 'CRM SaaS B2B Q4' }, { spend: 345, impressions: 44800, clicks: 940, leads: 7, conversions: 7 }],
    [tiktokAdsConnId, 'tiktok-ads', 'advertisers/77001999/adgroups/tt-ag-hcm', '77001999', '2026-12-15', 'USD', 'ad_set', { entityLevel: 'ad_set', parentEntityId: 'tt-crm-b2b', campaignId: 'tt-crm-b2b', adSetName: 'AdGroup HCM SME Founders' }, { spend: 180, impressions: 24000, clicks: 510, leads: 4, conversions: 4 }],
    [tiktokAdsConnId, 'tiktok-ads', 'advertisers/77001999/ads/tt-ad-demo-01', '77001999', '2026-12-15', 'USD', 'ad', { entityLevel: 'ad', parentEntityId: 'tt-ag-hcm', campaignId: 'tt-crm-b2b', creativeId: 'cr-uat-tt-crm-demo', adName: 'TIKTOK_lead_crm_SME_CaseStudy60s' }, { spend: 180, impressions: 24000, clicks: 510, leads: 4, conversions: 4, video_p25_watched_actions: 4200, video_p100_watched_actions: 980, video_thruplay_watched_actions: 1850 }],
  ];
  for (const [cId, prov, nativeId, scope, day, cur, qShape, dims, mets] of synthObs) {
    await db.query(
      `INSERT INTO ads_reporting_observation
         (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness,data_origin)
       VALUES
         ($1::uuid,$2,$3::uuid,$4,'acquisition-reporting',1,$5,$6,$7,$7,'Asia/Ho_Chi_Minh',$8,'currency-major-decimal',$9,$10::jsonb,$11::jsonb,'{"executionMode":"synthetic"}'::jsonb,'complete','synthetic')`,
      [randomUUID(), WORKSPACE_ID, cId, prov, nativeId, scope, day, cur, qShape, JSON.stringify(dims), JSON.stringify(mets)],
    );
  }
  await db.query(
    `INSERT INTO ads_entity_metadata
       (workspace_id,provider,advertiser_scope,entity_level,entity_id,native_resource_id,parent_entity_id,campaign_id,entity_name,status,objective,currency,account_timezone)
     VALUES
       ($1,'meta-ads','act_uat_edu_01','campaign','cmp-ielts-q4','act_uat_edu_01/campaigns/cmp-ielts-q4',NULL,'cmp-ielts-q4','IELTS Intensive Q4 2026','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_uat_edu_01','campaign','cmp-ielts-retarget','act_uat_edu_01/campaigns/cmp-ielts-retarget',NULL,'cmp-ielts-retarget','IELTS Retargeting Học thử','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_uat_edu_01','ad_set','as-hn-1824','act_uat_edu_01/adsets/as-hn-1824','cmp-ielts-q4','cmp-ielts-q4','AdSet Hà Nội 18-24','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_uat_edu_01','ad_set','as-hcm-2235','act_uat_edu_01/adsets/as-hcm-2235','cmp-ielts-q4','cmp-ielts-q4','AdSet HCM Người đi làm','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_uat_edu_01','ad','ad-ielts-01','act_uat_edu_01/ads/ad-ielts-01','as-hn-1824','cmp-ielts-q4','META_mess_ielts70_HN_VideoLoTrinh','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'meta-ads','act_uat_edu_01','ad','ad-ielts-02','act_uat_edu_01/ads/ad-ielts-02','as-hn-1824','cmp-ielts-q4','META_mess_ielts70_HN_BannerHocBong','ACTIVE','OUTCOME_LEADS','VND','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77001999','campaign','tt-crm-b2b','advertisers/77001999/campaigns/tt-crm-b2b',NULL,'tt-crm-b2b','CRM SaaS B2B Q4','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77001999','ad_set','tt-ag-hcm','advertisers/77001999/adgroups/tt-ag-hcm','tt-crm-b2b','tt-crm-b2b','AdGroup HCM SME Founders','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh'),
       ($1,'tiktok-ads','77001999','ad','tt-ad-demo-01','advertisers/77001999/ads/tt-ad-demo-01','tt-ag-hcm','tt-crm-b2b','TIKTOK_lead_crm_SME_CaseStudy60s','ENABLE','LEAD_GENERATION','USD','Asia/Ho_Chi_Minh')
     ON CONFLICT (workspace_id, provider, advertiser_scope, entity_level, entity_id) DO NOTHING`,
    [WORKSPACE_ID],
  );
  await db.query(
    `INSERT INTO adaptive_reconciled_record
       (workspace_id,canonical_key,provider,account_or_resource,object_type,native_key,partition_day,lifecycle_state,latest_effective_at,occurred_at,first_ingested_at,last_ingested_at,resolved_fields,field_provenance)
     VALUES
       ($1,'meta-ads|act_uat_edu_01|ads_creative|cr-uat-ielts-hero','meta-ads','act_uat_edu_01','ads_creative','cr-uat-ielts-hero','2026-12-15','active',now(),now(),now(),now(),'{"title":"Video Lộ Trình IELTS 7.0 Trong 12 Tuần","currency":"VND","videoP25":3100,"thruplay":1120,"impressions":82000,"clicks":1950,"spend":4500000,"linkedAdIds":["ad-ielts-01"]}'::jsonb,'{}'::jsonb),
       ($1,'tiktok-ads|77001999|ads_creative|cr-uat-tt-crm-demo','tiktok-ads','77001999','ads_creative','cr-uat-tt-crm-demo','2026-12-15','active',now(),now(),now(),now(),'{"title":"Case Study CRM SME 60s — Tăng 2x tỷ lệ chốt","currency":"USD","videoP25":4200,"videoP100":980,"thruplay":1850,"impressions":24000,"clicks":510,"spend":180,"linkedAdIds":["tt-ad-demo-01"]}'::jsonb,'{}'::jsonb),
       ($1,'pancake|pg-uat-edu-01|page_statistics|2026-12-15','pancake','pg-uat-edu-01','page_statistics','2026-12-15','2026-12-15','active',now(),now(),now(),now(),'{"inboundConversations":118,"avgResponseSeconds":null}'::jsonb,'{}'::jsonb)`,
    [WORKSPACE_ID],
  );

  // 5. Revenue Order + Corroborated Payment + Exact Attribution (via RevenueContinuityService!)
  try {
    const { RevenueContinuityService } = require('../dist/application/revenue/revenue-continuity.service.js');
    const rev = app.get(RevenueContinuityService);
    const createdOrd = await rev.createOrder(adminActor, {
      customerId: cust1,
      externalOrderRef: 'ORD-UAT-IELTS-001',
      grossAmountMinor: 12_500_000,
      currency: 'VND',
    });
    const orderId = createdOrd.order?.id || createdOrd.id;
    const pay = await rev.recordPaymentEvidence(adminActor, orderId, {
      entryKind: 'payment',
      amountMinor: 12_500_000,
      currency: 'VND',
      paymentMethod: 'bank_transfer',
      evidenceRef: 'uat-bank-ref-001',
    });
    const paymentId = pay.payment?.id || pay.entry?.id || pay.id;
    await rev.corroboratePaymentEvidence(adminActor, paymentId, {
      evidenceRef: 'uat-bank-stmt-20261218',
      note: 'Đối soát sao kê ngân hàng giả lập cho Owner UAT',
    });
  } catch (e) {
    console.warn('[OWNER-UAT] Revenue seed notice:', e instanceof Error ? e.message : String(e));
  }

  // 6. AI 4-Tier Memory + Workforce Schedule + Proposal + Saved NL Automation Draft
  await db.query(
    `INSERT INTO ai_memory_entry(id,workspace_id,tier,scope_kind,scope_id,memory_key,fact_kind,content,provenance_json,status,created_by)
     VALUES
       ($1::uuid,$3,'semantic','workspace','workspace','tuition_policy_2026','verified_fact','Khóa IELTS Intensive 7.0 có học phí niêm yết 12.500.000 VND (12 tuần), hoàn học phí trong 7 ngày đầu.','{"source":"kb-uat-tuition"}'::jsonb,'active',$4),
       ($2::uuid,$3,'episodic','customer',$5,'preferred_schedule','verified_fact','Học viên Nguyễn Minh Anh ưu tiên lớp tối thứ 2-4-6 từ 19:30.','{"source":"conv-uat-115-history"}'::jsonb,'active',$4)`,
    [randomUUID(), randomUUID(), WORKSPACE_ID, adminActor.userId, cust1],
  );
  await db.query(
    `INSERT INTO agent_schedule_state(workspace_id,agent_id,paused,schedule_cron,updated_by)
     VALUES($1,'AG-05_MARKETING_INTELLIGENCE',false,'0 8 * * *',$2)
     ON CONFLICT (workspace_id, agent_id) DO NOTHING`,
    [WORKSPACE_ID, adminActor.userId],
  );
  const runId = randomUUID();
  await db.query(
    `INSERT INTO agent_run(id,workspace_id,agent_id,agent_version,trigger_kind,status,generation_mode,actor_user_id,actor_role,input_summary,tools_invoked,step_count)
     VALUES($1::uuid,$2,'AG-03_MANAGER_OPS_COPILOT','1.0','manual','completed','DETERMINISTIC_RULES',$3,'admin','{"scope":"owner-uat"}'::jsonb,'{}',2)`,
    [runId, WORKSPACE_ID, adminActor.userId],
  );
  await db.query(
    `INSERT INTO agent_action_proposal(id,workspace_id,run_id,agent_id,template_id,proposal_kind,target_entity_type,target_entity_id,title,rationale,payload_json,idempotency_key,status,version,created_by)
     VALUES($1::uuid,$2,$3::uuid,'AG-03_MANAGER_OPS_COPILOT','AUT-T02','handoff_review','workspace',$2,'Rà soát 2 Lead B2B quá hạn SLA phản hồi','Phát hiện từ dữ liệu UAT giả lập cần Manager xem xét phân bổ lại (Draft-Only I-03).','{"leadCount":2,"slaMinutes":20}'::jsonb,'uat-prop-01','pending_review',1,$4)`,
    [randomUUID(), WORKSPACE_ID, runId, adminActor.userId],
  );
  await db.query(
    `INSERT INTO workflow_automation_draft(id,workspace_id,version,status,prompt_text,name,spec_json,validation_json,created_by)
     VALUES($1::uuid,$2,1,'draft','Cảnh báo khi Lead mới chưa có nhân viên nhận quá 20 phút','Cảnh báo Lead B2B quá hạn 20 phút','{"trigger":"lead.unassigned.20m","action":"create_manager_work_item","draftOnly":true}'::jsonb,'{"valid":true}'::jsonb,$3)`,
    [randomUUID(), WORKSPACE_ID, adminActor.userId],
  );

  console.log('[OWNER-UAT] Seeded complete representative synthetic UAT fixtures.');
}

async function main() {
  Object.assign(process.env, {
    DATABASE_URL: dbUrlRaw,
    DEPLOYMENT_MODE: 'test',
    NODE_ENV: 'test',
    PILOT_STORE_MODE: 'postgres',
    AUTH_MODE: 'oidc',
    AUTH_DEV_UNSIGNED_TOKENS: 'false',
    DEMO_WORKSPACES: 'false',
    OIDC_BROWSER_ENABLED: 'true',
    OIDC_BROWSER_ORIGIN: APP_ORIGIN,
    OIDC_AUTHORIZATION_ENDPOINT: `${ISSUER}/authorize`,
    OIDC_TOKEN_ENDPOINT: `${ISSUER}/token`,
    OIDC_CLIENT_ID: 'north-start-uat',
    OIDC_ISSUER: ISSUER,
    OIDC_JWKS_URI: `${ISSUER}/jwks`,
    OIDC_AUDIENCE: 'north-start-uat-api',
    SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
    KNOWLEDGE_ENABLED: 'true',
    KNOWLEDGE_SYNTHETIC_ONLY: 'true',
    CONVERSATION_DRAFT_FIXTURE_ENABLED: 'true',
    NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK: 'true',
    MODEL_PROVIDER_MODE: 'disabled',
    PROVIDER_EXECUTION_MODE: 'disabled',
    WORKFLOW_AUTOMATION_WORKER_ENABLED: 'false',
    ASSERTION_DELIVERY_ENABLED: 'false',
    CONTENT_DIGEST_KEYS_JSON: JSON.stringify([
      { workspaceId: WORKSPACE_ID, activeKid: 'uat-v1', keys: [{ kid: 'uat-v1', secretBase64: randomBytes(32).toString('base64') }] },
    ]),
  });

  const { installContentDigester } = require('../dist/ports/content-digester-runtime.js');
  const { configuredContentDigester } = require('../dist/infra/crypto/configured-content-digester.js');
  installContentDigester(configuredContentDigester(process.env));

  const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
  const { Migrator, loadMigrations } = require('../dist/infra/postgres/migrator.js');
  const { AppModule } = require('../dist/app.module.js');
  const { MEMBERSHIP_STORE } = require('../dist/ports/auth.js');

  const db = new PostgresService();
  await new Migrator(db, loadMigrations()).up();
  await db.query(
    `INSERT INTO workspace(id,name) VALUES($1,$2) ON CONFLICT (id) DO NOTHING`,
    [WORKSPACE_ID, 'North Start — Owner UAT Acceptance (Synthetic)'],
  );

  const idp = await startUatIdp(IDP_PORT, APP_ORIGIN);
  const app = await NestFactory.create(AppModule, new FastifyAdapter({ forceCloseConnections: true }), { logger: ['error', 'warn'] });
  app.setGlobalPrefix('v1');
  registerFrontend(app.getHttpAdapter().getInstance());
  await app.listen(APP_PORT, '127.0.0.1');

  const members = app.get(MEMBERSHIP_STORE);
  let adminActor;
  for (const acct of UAT_ACCOUNTS) {
    let m;
    try {
      m = await members.grant({
        workspaceId: WORKSPACE_ID,
        issuer: ISSUER,
        subject: acct.subject,
        baseRole: acct.baseRole,
      });
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'MEMBERSHIP_EXISTS') {
        const userId = await members.resolveUserId(ISSUER, acct.subject);
        m = { userId, workspaceId: WORKSPACE_ID, baseRole: acct.baseRole };
      } else {
        throw err;
      }
    }
    if (acct.subject === 'uat-admin') {
      adminActor = { workspaceId: WORKSPACE_ID, userId: m.userId, role: 'admin', isDemo: false };
    }
  }

  await seedRepresentativeSyntheticFixtures(db, adminActor, app);

  const buildInfoPath = path.join(productDir, 'dist', 'build-identity.json');
  const buildInfo = fs.existsSync(buildInfoPath) ? JSON.parse(fs.readFileSync(buildInfoPath, 'utf8')) : {};
  console.log(JSON.stringify({
    status: 'OWNER_UAT_READY',
    appUrl: `${APP_ORIGIN}/v1/app/`,
    operatorUrl: `${APP_ORIGIN}/v1/operator`,
    idpUrl: ISSUER,
    workspaceId: WORKSPACE_ID,
    executableSha: buildInfo.buildSha || 'unknown',
    migrationHead: buildInfo.migrationHead || '097_pancake_scale_indexes',
    roles: UAT_ACCOUNTS.map((a) => ({ account: a.subject, role: a.baseRole, email: a.email })),
    guardrails: {
      modelProviderMode: 'disabled',
      providerExecutionMode: 'disabled',
      commercialStablePort3000Untouched: true,
      operationalDb55460Untouched: true,
      aiLabPort3100Untouched: true,
    },
  }, null, 2));

  const shutdown = async () => {
    await app.close().catch(() => {});
    await db.onModuleDestroy().catch(() => {});
    idp.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[OWNER-UAT] Startup failed:', err);
  process.exit(1);
});
