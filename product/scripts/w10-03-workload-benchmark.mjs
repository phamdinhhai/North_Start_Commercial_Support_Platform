#!/usr/bin/env node
/**
 * W10-03 Realistic Workload Latency, >250-Message Thread & EXPLAIN ANALYZE Benchmark.
 *
 * Boots the real compiled NestJS/Fastify API against an isolated disposable PG16 database
 * on 127.0.0.1:55501 (never touching port 55460 / north_start_op), seeds 260 messages on one
 * conversation thread, 150 Leads, 120 Customers, and 120 Ads observations, then measures
 * cold/warm HTTP p50/p95/p99 latencies, webhook ack latency (<5s), and PG16 EXPLAIN ANALYZE plans.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/reflect-metadata'));
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const productDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(productDir, '..');

function arg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outPath = arg('--out', path.join(repoRoot, 'docs/program/evidence/w10-03-workload-benchmark.json'));
const containerName = arg('--container', 'ns-unified-qa-pg');
const pgPort = Number(arg('--port', '55501'));
assert.notEqual(pgPort, 55460, 'REFUSED: never touch operational PostgreSQL port 55460');

const dockerEnv = execFileSync('docker', ['inspect', '-f', '{{range .Config.Env}}{{println .}}{{end}}', containerName], { encoding: 'utf8' });
const envMap = Object.fromEntries(dockerEnv.split(/\r?\n/).filter(Boolean).map((l) => {
  const i = l.indexOf('=');
  return [l.slice(0, i), l.slice(i + 1)];
}));
const pgUser = envMap.POSTGRES_USER;
const pgPass = envMap.POSTGRES_PASSWORD;
const baseDb = envMap.POSTGRES_DB;
assert.ok(pgUser && pgPass && baseDb, 'Disposable QA container credentials unavailable');
assert.notEqual(baseDb, 'north_start_op', 'REFUSED: never target north_start_op');

const { Client } = require(path.join(productDir, 'node_modules/pg'));
const { PostgresService } = require(path.join(productDir, 'dist/infra/postgres/postgres.service.js'));
const { Migrator, loadMigrations } = require(path.join(productDir, 'dist/infra/postgres/migrator.js'));

const stamp = Date.now().toString(36);
const benchDb = `qa_bench_${stamp}`;
const gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
const gitDirty = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' }).trim().length > 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (p) => Number(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))].toFixed(2));
  return {
    count: sorted.length,
    minMs: Number(sorted[0].toFixed(2)),
    p50Ms: pick(50),
    p95Ms: pick(95),
    p99Ms: pick(99),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

async function withAdminClient(fn) {
  const client = new Client({ connectionString: `postgresql://${pgUser}:${pgPass}@127.0.0.1:${pgPort}/${baseDb}` });
  await client.connect();
  try { return await fn(client); } finally { await client.end(); }
}

async function waitForHealth(baseUrl, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/v1/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Backend failed to become healthy within timeout');
}

async function main() {
  const startedAt = new Date().toISOString();
  await withAdminClient((c) => c.query(`CREATE DATABASE "${benchDb}"`));

  const dbUrl = `postgresql://${pgUser}:${pgPass}@127.0.0.1:${pgPort}/${benchDb}`;
  const pgSvc = new PostgresService({ connectionString: dbUrl, max: 6 });
  let nestApp = null;
  try {
    await new Migrator(pgSvc, loadMigrations()).up();
    const ws = 'bootstrap';
    await pgSvc.query('INSERT INTO workspace(id,name) VALUES($1,$2)', [ws, 'QA Benchmark Workspace']);

    // Seed 120 Customers, 150 Leads, 260 Messages on ONE conversation thread!
    const connId = randomUUID();
    await pgSvc.query(
      `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1::uuid,$2,'pancake','pancake-synthetic','bench-page-1','active')`,
      [connId, ws],
    );
    const { installContentDigester } = require(path.join(productDir, 'dist/ports/content-digester-runtime.js'));
    const { configuredContentDigester } = require(path.join(productDir, 'dist/infra/crypto/configured-content-digester.js'));
    installContentDigester(configuredContentDigester({ NODE_ENV: 'test', DEPLOYMENT_MODE: 'test' }));
    const envHelper = require(path.join(productDir, 'dist/domain/envelope/envelope.js'));

    for (let i = 0; i < 120; i += 1) {
      await pgSvc.query(
        `INSERT INTO crm_customer(id,workspace_id,display_name,created_by,created_at,updated_at) VALUES($1,$2,$3,'bench-adm',now(),now())`,
        [randomUUID(), ws, `Khách hàng Bench ${String(i + 1).padStart(3, '0')}`],
      );
    }
    const leadIds = [];
    for (let i = 0; i < 150; i += 1) {
      const lid = randomUUID();
      leadIds.push(lid);
      await pgSvc.query(
        `INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at) VALUES($1,$2,$3,'pancake:bench-page-1','unknown','New',now() - ($4::int * interval '1 minute'))`,
        [lid, ws, `Lead Bench ${String(i + 1).padStart(3, '0')}`, i],
      );
    }
    // 260 messages on a single thread (`conv-bench-260`)
    for (let i = 0; i < 260; i += 1) {
      const receiptId = `bench-rcpt-${i + 1}`;
      const ts = new Date(Date.UTC(2026, 11, 10, 8, Math.floor(i / 60), i % 60)).toISOString();
      const env = envHelper.createEnvelope({
        workspaceId: ws, connection: connId, externalRecordId: receiptId,
        externalEventType: 'upsert-observed', sourceCapturedAt: ts,
        rawPayload: { utterance: `Tin nhan thu ${i + 1} trong hoi thoai 260 tin`, speaker: i % 2 === 0 ? 'customer' : 'staff', original: {} },
        isSynthetic: true, acquisitionMode: 'imported_record', acquisitionSource: 'manual',
      });
      await pgSvc.query(
        `INSERT INTO commercial_envelope(id,schema_version,workspace_id,connection,external_record_id,external_event_type,source_captured_at,ingested_at,raw_payload,raw_payload_hash,raw_payload_digest,mapping_status,is_synthetic,acquisition_mode,acquisition_source)
         VALUES($1,1,$2,$3,$4,'upsert-observed',$5,$6,$7::jsonb,$8,$9::jsonb,'mapped',true,'imported_record','manual')`,
        [env.envelopeId, ws, connId, receiptId, env.sourceCapturedAt, env.ingestedAt, JSON.stringify(env.rawPayload), env.rawPayloadHash, JSON.stringify(env.rawPayloadDigest)],
      );
      await pgSvc.query(
        `INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,lead_id,envelope_id,observation,receipt_digest,disposition)
         VALUES($1,$2,$3,$4,'pancake','bench-page-1','conv-bench-260',$5,$6,$7,$8::jsonb,$9::jsonb,'stored')`,
        [randomUUID(), ws, connId, receiptId, `msg-bench-${i + 1}`, leadIds[0], env.envelopeId, JSON.stringify({ occurredAt: ts, displayName: 'Khách 260 Tin' }), JSON.stringify(env.rawPayloadDigest)],
      );
    }

    // Seed 120 Ads reporting observations into canonical ads_reporting_observation
    const adsConnId = randomUUID();
    await pgSvc.query(
      `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1::uuid,$2,'meta-ads','meta-ads-reporting','act_bench_1','active')`,
      [adsConnId, ws],
    );
    for (let i = 0; i < 120; i += 1) {
      const day = `2026-12-${String((i % 18) + 1).padStart(2, '0')}`;
      const cmp = `cmp-bench-${String(i + 1).padStart(3, '0')}`;
      await pgSvc.query(
        `INSERT INTO ads_reporting_observation(id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
         VALUES($1,$2,$3,'meta-ads','acquisition-reporting',1,$4,'act_bench_1',$5,$5,'Asia/Ho_Chi_Minh','VND','meta-standard','meta.campaign.daily',$6::jsonb,$7::jsonb,$8::jsonb,'complete')`,
        [
          randomUUID(), ws, adsConnId, `act_bench_1/campaigns/${cmp}`, day,
          JSON.stringify({ campaignId: cmp, campaignName: `Bench Campaign ${i + 1}` }),
          JSON.stringify({ spend: 100000 + i * 1000, impressions: 5000 + i * 50, clicks: 120 + i }),
          JSON.stringify({ source: 'bench' }),
        ],
      );
    }

    await pgSvc.query('ANALYZE');

    // Run real PostgreSQL EXPLAIN ANALYZE on core indexed queries!
    const explainQueries = [
      {
        name: 'source_receipt_260_msg_thread',
        sql: `EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM source_receipt WHERE workspace_id = $1 AND connection_id = $2::uuid AND conversation_id = 'conv-bench-260' ORDER BY id LIMIT 100`,
        params: [ws, connId],
      },
      {
        name: 'crm_customer_list_120',
        sql: `EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM crm_customer WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 50`,
        params: [ws],
      },
      {
        name: 'lead_list_150',
        sql: `EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM lead WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 50`,
        params: [ws],
      },
      {
        name: 'ads_reporting_120',
        sql: `EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM ads_reporting_observation WHERE workspace_id = $1 AND provider = 'meta-ads' ORDER BY period_end DESC LIMIT 50`,
        params: [ws],
      },
    ];
    const explainResults = {};
    for (const q of explainQueries) {
      const res = await pgSvc.query(q.sql, q.params);
      const plan = res.rows[0]['QUERY PLAN'][0];
      explainResults[q.name] = {
        executionTimeMs: Number(plan['Execution Time'].toFixed(3)),
        planningTimeMs: Number(plan['Planning Time'].toFixed(3)),
        rootNodeType: plan.Plan['Node Type'],
      };
    }

    // Boot real compiled NestJS/Fastify AppModule in-process on an ephemeral loopback port
    const apiPort = await freePort();
    const baseUrl = `http://127.0.0.1:${apiPort}`;
    const webhookSecret = `bench-wh-${randomBytes(12).toString('hex')}`;
    const bootstrapSecret = `bench-boot-${randomBytes(16).toString('hex')}`;
    Object.assign(process.env, {
      PORT: String(apiPort),
      HOST: '127.0.0.1',
      NODE_ENV: 'test',
      DEPLOYMENT_MODE: 'test',
      PILOT_STORE_MODE: 'postgres',
      DATABASE_URL: dbUrl,
      AUTH_MODE: 'legacy',
      BOOTSTRAP_TOKEN: bootstrapSecret,
      MODEL_PROVIDER_MODE: 'disabled',
      CONNECTOR_CREDENTIAL_KEY_B64: randomBytes(32).toString('base64'),
      CONTENT_DIGEST_KEYS_JSON: JSON.stringify([{ workspaceId: ws, activeKid: 'bench-v1', keys: [{ kid: 'bench-v1', secretBase64: randomBytes(32).toString('base64') }] }]),
      PANCAKE_WEBHOOK_SECRET: webhookSecret,
      LOG_LEVEL: 'error',
    });
    const { NestFactory } = require(path.join(productDir, 'node_modules/@nestjs/core'));
    const { FastifyAdapter } = require(path.join(productDir, 'node_modules/@nestjs/platform-fastify'));
    const { AppModule } = require(path.join(productDir, 'dist/app.module.js'));
    nestApp = await NestFactory.create(AppModule, new FastifyAdapter({ forceCloseConnections: true }), { logger: false });
    nestApp.setGlobalPrefix('v1', { exclude: ['health', 'health/readiness', 'v1/health', 'v1/health/readiness'] });
    await nestApp.listen(apiPort, '127.0.0.1');

    const headers = {
      'x-bootstrap-token': bootstrapSecret,
      'content-type': 'application/json',
    };

    const measureEndpoint = async (label, urlPath, iterations = 12) => {
      const samples = [];
      let firstStatus = 0;
      for (let i = 0; i < iterations; i += 1) {
        const t0 = performance.now();
        const res = await fetch(`${baseUrl}${urlPath}`, { headers });
        await res.text();
        const dt = performance.now() - t0;
        if (i === 0) firstStatus = res.status;
        assert.ok(res.status >= 200 && res.status < 300, `${label} returned HTTP ${res.status}`);
        samples.push(dt);
      }
      return {
        status: firstStatus,
        coldMs: Number(samples[0].toFixed(2)),
        warm: stats(samples.slice(1)),
      };
    };

    // Register real Pancake webhook binding on the live NestJS admission store so webhook benchmark tests genuine HTTP 200 admission!
    const { PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE } = require(path.join(productDir, 'dist/ports/pancake-webhook.js'));
    const whStore = nestApp.get(PANCAKE_CHAT_WEBHOOK_ADMISSION_STORE, { strict: false });
    if (whStore && typeof whStore.registerBinding === 'function') {
      whStore.registerBinding({
        connectionId: connId, workspaceId: ws, boundPageId: 'bench-page-1',
        callbackPathSecret: webhookSecret, status: 'active',
        enforceSourceIpAllowlist: false, allowedSourceIps: [], trustedProxyIps: [],
      });
    }

    const endpoints = {
      health: await measureEndpoint('health', '/health'),
      customersList120: await measureEndpoint('customers', '/v1/crm/customers?limit=50'),
      leadsList150: await measureEndpoint('leads', '/v1/pilot/leads?limit=50'),
      adsReporting120: await measureEndpoint('adsReporting120', '/v1/ads/reporting?provider=meta-ads&limit=50'),
      adaptiveRoutes: await measureEndpoint('adaptiveRoutes', '/v1/integrations/adaptive/routes'),
      agentOps: await measureEndpoint('agentOps', '/v1/ai-center/agentops'),
    };

    // Measure genuine HTTP 200 webhook ack latency (POST /v1/hybrid/pancake/chat-webhook/:connectionId/:secret -> must be 200 & < 5000ms)
    const whBody = JSON.stringify({
      type: 'messaging', page_id: 'bench-page-1', conversation_id: 'conv-bench-260',
      request_id: `wh-bench-${Date.now()}`, data: { message: { id: `m-wh-${Date.now()}` } },
    });
    const whT0 = performance.now();
    const whRes = await fetch(`${baseUrl}/v1/hybrid/pancake/chat-webhook/${encodeURIComponent(connId)}/${encodeURIComponent(webhookSecret)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: whBody,
    });
    const whText = await whRes.text();
    const webhookAckMs = Number((performance.now() - whT0).toFixed(2));
    assert.equal(whRes.status, 200, `Webhook admission expected HTTP 200, got ${whRes.status}: ${whText.slice(0, 200)}`);

    // Verify SLA targets: every warm p95 <= 1000ms and webhook ack < 5000ms!
    for (const [k, v] of Object.entries(endpoints)) {
      assert.ok(v.warm.p95Ms <= 1000, `${k} warm p95 (${v.warm.p95Ms}ms) exceeded 1000ms SLA`);
    }
    assert.ok(webhookAckMs < 5000, `Webhook ack (${webhookAckMs}ms) exceeded 5000ms SLA`);

    const report = {
      schemaVersion: '1.0',
      benchmark: 'W10-03_REALISTIC_WORKLOAD_LATENCY_AND_EXPLAIN',
      status: 'PASS',
      startedAt,
      completedAt: new Date().toISOString(),
      gitSha,
      workingTreeDirty: gitDirty,
      isolatedDisposablePgPort: pgPort,
      operationalDbTouched: false,
      seededCounts: {
        customers: 120,
        leads: 150,
        adsObservations: 120,
        conversationMessagesInSingleThread: 260,
      },
      slaThresholdsMs: { apiWarmP95MaxMs: 1000, webhookAckMaxMs: 5000 },
      endpoints,
      webhookAck: { status: whRes.status, latencyMs: webhookAckMs },
      postgresExplainAnalyze: explainResults,
    };

    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (nestApp) {
      await nestApp.close().catch(() => {});
    }
    await pgSvc.onModuleDestroy().catch(() => {});
    await withAdminClient((c) => c.query(`DROP DATABASE IF EXISTS "${benchDb}" WITH (FORCE)`)).catch(() => {});
  }
}

main().catch((err) => {
  console.error('[W10-03-BENCHMARK-FAILED]', err);
  process.exit(1);
});
