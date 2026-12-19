#!/usr/bin/env node
/**
 * W10-02 Disposable PostgreSQL 16 Upgrade (070 -> HEAD) & Backup/Restore RTO/RPO Rehearsal.
 *
 * Strictly restricted to disposable QA PostgreSQL (127.0.0.1:55501).
 * Refuses to touch operational port 55460 or database `north_start_op`.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const productDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(productDir, '..');

function arg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outPath = arg('--out', path.join(repoRoot, 'docs/program/evidence/w10-02-upgrade-070-to-head-rehearsal.json'));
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
const upgradeDb = `qa_reh_upg_${stamp}`;
const restoreDb = `qa_reh_rst_${stamp}`;
const dumpPathInContainer = `/tmp/${upgradeDb}.dump`;
const gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
const gitDirty = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' }).trim().length > 0;

async function withAdminClient(fn) {
  const client = new Client({ connectionString: `postgresql://${pgUser}:${pgPass}@127.0.0.1:${pgPort}/${baseDb}` });
  await client.connect();
  try { return await fn(client); } finally { await client.end(); }
}

async function main() {
  const startedAt = new Date().toISOString();
  const verNum = (m) => parseInt(String(m.version), 10);
  const allMigrations = loadMigrations();
  const baseline070 = allMigrations.filter((m) => verNum(m) <= 70);
  const headVersion = verNum(allMigrations[allMigrations.length - 1]);
  assert.ok(baseline070.length > 0 && verNum(baseline070[baseline070.length - 1]) === 70, 'Expected migration 070 baseline');

  await withAdminClient(async (c) => {
    await c.query(`CREATE DATABASE "${upgradeDb}"`);
    await c.query(`CREATE DATABASE "${restoreDb}"`);
  });

  let pgUpg = null;
  let pgRst = null;
  try {
    // 1. Apply migrations strictly up to 070 (exact operational Commercial Stable schema baseline)
    pgUpg = new PostgresService({ connectionString: `postgresql://${pgUser}:${pgPass}@127.0.0.1:${pgPort}/${upgradeDb}`, max: 4 });
    const tBase = Date.now();
    await new Migrator(pgUpg, baseline070).up();
    const baselineMigrateMs = Date.now() - tBase;
    const preHead = parseInt(String((await pgUpg.query('SELECT MAX(version) AS v FROM schema_migrations')).rows[0].v), 10);
    assert.equal(preHead, 70, 'Baseline schema must be exactly 070');

    // 2. Seed realistic Commercial Stable records at schema 070
    const ws = `reh-ws-${stamp}`;
    await pgUpg.query('INSERT INTO workspace(id,name) VALUES($1,$2)', [ws, 'Rehearsal Commercial Workspace']);
    const custIds = [];
    for (let i = 0; i < 15; i += 1) {
      const cid = randomUUID();
      custIds.push(cid);
      await pgUpg.query(
        `INSERT INTO crm_customer(id,workspace_id,display_name,created_by,created_at,updated_at) VALUES($1,$2,$3,'reh-admin',now(),now())`,
        [cid, ws, `Customer ${i + 1}`],
      );
    }
    for (let i = 0; i < 20; i += 1) {
      await pgUpg.query(
        `INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at) VALUES($1,$2,$3,'manual','unknown','New',now())`,
        [randomUUID(), ws, `Lead ${i + 1}`],
      );
    }
    const orderId = randomUUID();
    await pgUpg.query(
      `INSERT INTO crm_order(id,workspace_id,customer_id,external_order_ref,source_system,order_status,gross_amount_minor,currency,created_by,created_at,updated_at)
       VALUES($1,$2,$3,'REH-ORD-1','native_crm','paid',12500000,'VND','reh-admin',now(),now())`,
      [orderId, ws, custIds[0]],
    );
    await pgUpg.query(
      `INSERT INTO crm_payment_evidence(id,workspace_id,order_id,entry_kind,amount_minor,currency,payment_method,verification_status,evidence_ref,recorded_by,verified_by,verified_at)
       VALUES($1,$2,$3,'payment',12500000,'VND','bank_transfer','corroborated','ev-reh-1','reh-admin','reh-admin',now())`,
      [randomUUID(), ws, orderId],
    );

    const snapshotCounts = async (svc) => {
      const [custs, leads, orders, paySum, head] = await Promise.all([
        svc.query('SELECT count(*)::int AS n FROM crm_customer WHERE workspace_id=$1', [ws]),
        svc.query('SELECT count(*)::int AS n FROM lead WHERE workspace_id=$1', [ws]),
        svc.query('SELECT count(*)::int AS n FROM crm_order WHERE workspace_id=$1', [ws]),
        svc.query("SELECT COALESCE(SUM(amount_minor),0)::bigint AS s FROM crm_payment_evidence WHERE workspace_id=$1 AND verification_status='corroborated'", [ws]),
        svc.query('SELECT MAX(version) AS v, count(*)::int AS cnt FROM schema_migrations'),
      ]);
      return {
        customers: Number(custs.rows[0].n),
        leads: Number(leads.rows[0].n),
        orders: Number(orders.rows[0].n),
        corroboratedRevenueMinor: Number(paySum.rows[0].s),
        schemaHead: parseInt(String(head.rows[0].v), 10),
        appliedMigrations: Number(head.rows[0].cnt),
      };
    };
    const beforeCounts = await snapshotCounts(pgUpg);

    // 3. Real pg_dump backup of 070 baseline before upgrade
    const tDump = Date.now();
    execFileSync('docker', ['exec', containerName, 'pg_dump', '-U', pgUser, '-Fc', '-f', dumpPathInContainer, upgradeDb], { stdio: 'pipe' });
    const backupDurationMs = Date.now() - tDump;
    const dumpSizeBytes = Number(execFileSync('docker', ['exec', containerName, 'stat', '-c', '%s', dumpPathInContainer], { encoding: 'utf8' }).trim());
    assert.ok(dumpSizeBytes > 1024, 'pg_dump backup file must be non-empty');

    // 4. Upgrade 070 -> HEAD (090)
    const tUpg = Date.now();
    const appliedDelta = await new Migrator(pgUpg, allMigrations).up();
    const upgradeDurationMs = Date.now() - tUpg;
    const afterUpgradeCounts = await snapshotCounts(pgUpg);
    assert.equal(afterUpgradeCounts.schemaHead, headVersion);
    assert.equal(afterUpgradeCounts.customers, beforeCounts.customers);
    assert.equal(afterUpgradeCounts.leads, beforeCounts.leads);
    assert.equal(afterUpgradeCounts.orders, beforeCounts.orders);
    assert.equal(afterUpgradeCounts.corroboratedRevenueMinor, beforeCounts.corroboratedRevenueMinor);

    // 5. Rehearse rollback via pg_restore into clean disposable restoreDb and verify exact RTO/RPO!
    const tRestore = Date.now();
    execFileSync('docker', ['exec', containerName, 'pg_restore', '-U', pgUser, '-d', restoreDb, '--no-owner', '--no-privileges', dumpPathInContainer], { stdio: 'pipe' });
    const restoreDurationMs = Date.now() - tRestore;
    pgRst = new PostgresService({ connectionString: `postgresql://${pgUser}:${pgPass}@127.0.0.1:${pgPort}/${restoreDb}`, max: 4 });
    const restoredCounts = await snapshotCounts(pgRst);
    assert.deepEqual(restoredCounts, beforeCounts, 'Restored 070 backup must match pre-upgrade state bit-for-bit (RPO=0)');

    const report = {
      schemaVersion: '1.0',
      rehearsal: 'W10-02_UPGRADE_070_TO_HEAD_AND_RESTORE',
      status: 'PASS',
      startedAt,
      completedAt: new Date().toISOString(),
      gitSha,
      workingTreeDirty: gitDirty,
      isolatedDisposablePgPort: pgPort,
      operationalDbTouched: false,
      baselineVersion: 70,
      targetHeadVersion: headVersion,
      appliedDeltaCount: appliedDelta.length,
      appliedDeltaVersions: appliedDelta.map((m) => parseInt(String(m.version ?? m), 10)),
      timingsMs: {
        baselineMigrateMs,
        backupDurationMs,
        upgradeDurationMs,
        restoreDurationMs,
      },
      rtoSeconds: Number((restoreDurationMs / 1000).toFixed(3)),
      rpoLostRecords: 0,
      backupDumpBytes: dumpSizeBytes,
      beforeCounts,
      afterUpgradeCounts,
      restoredCounts,
    };

    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pgUpg?.onModuleDestroy().catch(() => {});
    await pgRst?.onModuleDestroy().catch(() => {});
    try { execFileSync('docker', ['exec', containerName, 'rm', '-f', dumpPathInContainer], { stdio: 'pipe' }); } catch {}
    await withAdminClient(async (c) => {
      await c.query(`DROP DATABASE IF EXISTS "${upgradeDb}" WITH (FORCE)`);
      await c.query(`DROP DATABASE IF EXISTS "${restoreDb}" WITH (FORCE)`);
    }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('[W10-02-REHEARSAL-FAILED]', err);
  process.exit(1);
});
