#!/usr/bin/env node
/**
 * CONTROLLED-PILOT-03 §5 — Non-Destructive Historical Duplicate WorkItem Reconciliation Dry-Run.
 *
 * STRICT SAFETY GUARDRAILS:
 * - Strictly READ-ONLY: executes ONLY parameterized `SELECT` statements inside a
 *   `BEGIN TRANSACTION READ ONLY` block. NEVER executes `DELETE`, `UPDATE`, `INSERT`, or DDL.
 * - NEVER prints database credentials, passwords, or raw connection strings.
 * - Produces a deterministic dry-run reconciliation inventory for Owner review; actual
 *   governed cancellation execution requires separate explicit Owner authorization.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const productRoot = resolve(scriptDir, '..');

function parseArgs(argv) {
  let workspaceId = 'acceptance-general-9d39aa63';
  let ruleKey = 'UNASSIGNED_LEAD_ALERT';
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--workspace' && argv[i + 1]) {
      workspaceId = argv[++i];
    } else if (arg === '--rule' && argv[i + 1]) {
      ruleKey = argv[++i];
    } else if (arg === '--json') {
      json = true;
    }
  }
  return { workspaceId, ruleKey, json };
}

function loadRuntimeEnvMap() {
  const map = new Map();
  const envFile = resolve(productRoot, '.runtime-local', 'runtime.env');
  if (!existsSync(envFile)) return map;
  const lines = readFileSync(envFile, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    map.set(key, value);
  }
  return map;
}

function resolveConnectionConfig() {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0) {
    const connectionString = process.env.DATABASE_URL.trim();
    const u = new URL(connectionString);
    return {
      clientOptions: { connectionString },
      target: {
        host: u.hostname,
        port: u.port || '5432',
        database: u.pathname.replace(/^\//, ''),
      },
    };
  }
  const envMap = loadRuntimeEnvMap();
  if (envMap.has('DATABASE_URL') && envMap.get('DATABASE_URL')) {
    const connectionString = envMap.get('DATABASE_URL');
    const u = new URL(connectionString);
    return {
      clientOptions: { connectionString },
      target: {
        host: u.hostname,
        port: u.port || '5432',
        database: u.pathname.replace(/^\//, ''),
      },
    };
  }
  const host = process.env.POSTGRES_HOST ?? envMap.get('POSTGRES_HOST');
  const port = Number(process.env.POSTGRES_PORT ?? envMap.get('POSTGRES_PORT') ?? '5432');
  const database = process.env.POSTGRES_DB ?? envMap.get('POSTGRES_DB');
  const user = process.env.POSTGRES_USER ?? envMap.get('POSTGRES_USER');
  const password = process.env.POSTGRES_PASSWORD ?? envMap.get('POSTGRES_PASSWORD');
  if (host && database && user) {
    return {
      clientOptions: { host, port, database, user, password },
      target: { host, port: String(port), database },
    };
  }
  throw new Error('PostgreSQL connection parameters not found in environment or product/.runtime-local/runtime.env');
}

async function runDryRun({ workspaceId, ruleKey }) {
  const { clientOptions, target } = resolveConnectionConfig();
  const rulePrefix = `[${ruleKey}]%`;

  const client = new Client({
    ...clientOptions,
    connectionTimeoutMillis: 5_000,
    query_timeout: 15_000,
    options: '-c default_transaction_read_only=on -c statement_timeout=15000',
  });

  await client.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');

    const wsSummaryRes = await client.query(
      `SELECT id, name FROM workspace ORDER BY id ASC`,
    );

    const leadGroupsRes = await client.query(
      `WITH matching AS (
         SELECT w.id::text AS work_item_id,
                w.lead_id::text AS lead_id,
                l.display_name,
                l.status AS lead_status,
                l.owner_user_id,
                w.status AS work_status,
                w.actor,
                w.recorded_at,
                row_number() OVER (PARTITION BY w.lead_id ORDER BY w.recorded_at ASC, w.id ASC) AS rn
           FROM pilot_work_item w
           JOIN lead l ON l.id = w.lead_id AND l.workspace_id = w.workspace_id
          WHERE w.workspace_id = $1
            AND w.origin = 'policy-sla'
            AND w.status IN ('open', 'proposed', 'accepted')
            AND COALESCE(w.reason, '') LIKE $2
       )
       SELECT lead_id,
              display_name,
              lead_status,
              owner_user_id,
              count(*)::int AS total_matching_work_items,
              max(CASE WHEN rn = 1 THEN work_item_id END) AS retained_canonical_work_item_id,
              min(recorded_at) AS first_recorded_at,
              max(recorded_at) AS last_recorded_at,
              (count(*) - 1)::int AS proposed_governed_cancellation_count
         FROM matching
        GROUP BY lead_id, display_name, lead_status, owner_user_id
        ORDER BY lead_id ASC`,
      [workspaceId, rulePrefix],
    );

    const refsRes = await client.query(
      `WITH ranked AS (
         SELECT w.id,
                row_number() OVER (PARTITION BY w.lead_id ORDER BY w.recorded_at ASC, w.id ASC) AS rn
           FROM pilot_work_item w
          WHERE w.workspace_id = $1
            AND w.origin = 'policy-sla'
            AND w.status IN ('open', 'proposed', 'accepted')
            AND COALESCE(w.reason, '') LIKE $2
       ),
       all_matching AS (SELECT id FROM ranked),
       dup_candidates AS (SELECT id FROM ranked WHERE rn > 1)
       SELECT
         (SELECT count(*)::int FROM pilot_work_item WHERE supersedes_work_id IN (SELECT id FROM all_matching))
           AS supersedes_refs_all_matching,
         (SELECT count(*)::int FROM pilot_work_item WHERE supersedes_work_id IN (SELECT id FROM dup_candidates))
           AS supersedes_refs_duplicate_candidates,
         (SELECT count(*)::int FROM audit_record
           WHERE workspace_id = $1 AND entity_id IN (SELECT id::text FROM all_matching))
           AS audit_entity_refs_all_matching,
         (SELECT count(*)::int FROM audit_record
           WHERE workspace_id = $1 AND entity_id IN (SELECT id::text FROM dup_candidates))
           AS audit_entity_refs_duplicate_candidates,
         (SELECT count(*)::int FROM audit_record
           WHERE workspace_id = $1
             AND entity_type = 'workflow-automation-action'
             AND event_type = 'workflow_automation_action_created'
             AND (new_value->>'workItemId') IN (SELECT id::text FROM all_matching))
           AS governed_action_refs_all_matching,
         (SELECT count(*)::int FROM audit_record
           WHERE workspace_id = $1
             AND entity_type = 'workflow-automation-action'
             AND event_type = 'workflow_automation_action_created'
             AND (new_value->>'workItemId') IN (SELECT id::text FROM dup_candidates))
           AS governed_action_refs_duplicate_candidates`,
      [workspaceId, rulePrefix],
    );

    const excludedSummaryRes = await client.query(
      `SELECT w.workspace_id,
              w.origin,
              w.status,
              count(*)::int AS row_count,
              count(DISTINCT w.lead_id)::int AS distinct_leads
         FROM pilot_work_item w
        WHERE NOT (
          w.workspace_id = $1
          AND w.origin = 'policy-sla'
          AND w.status IN ('open', 'proposed', 'accepted')
          AND COALESCE(w.reason, '') LIKE $2
        )
        GROUP BY w.workspace_id, w.origin, w.status
        ORDER BY w.workspace_id ASC, w.origin ASC, w.status ASC`,
      [workspaceId, rulePrefix],
    );

    const excludedDetailsRes = await client.query(
      `SELECT w.workspace_id,
              w.id::text AS work_item_id,
              w.lead_id::text AS lead_id,
              l.display_name,
              w.origin,
              w.status,
              w.actor,
              w.recorded_at
         FROM pilot_work_item w
         JOIN lead l ON l.id = w.lead_id AND l.workspace_id = w.workspace_id
        WHERE NOT (
          w.workspace_id = $1
          AND w.origin = 'policy-sla'
          AND w.status IN ('open', 'proposed', 'accepted')
          AND COALESCE(w.reason, '') LIKE $2
        )
        ORDER BY w.workspace_id ASC, w.recorded_at ASC, w.id ASC`,
      [workspaceId, rulePrefix],
    );

    await client.query('COMMIT');

    const leads = leadGroupsRes.rows.map((r) => ({
      leadId: r.lead_id,
      displayName: r.display_name,
      leadStatus: r.lead_status,
      ownerUserId: r.owner_user_id,
      totalMatchingWorkItems: r.total_matching_work_items,
      retainedCanonicalWorkItemId: r.retained_canonical_work_item_id,
      proposedGovernedCancellationCount: r.proposed_governed_cancellation_count,
      firstRecordedAt: new Date(r.first_recorded_at).toISOString(),
      lastRecordedAt: new Date(r.last_recorded_at).toISOString(),
    }));

    const totalMatchingWorkItems = leads.reduce((sum, l) => sum + l.totalMatchingWorkItems, 0);
    const totalRetainedCanonical = leads.length;
    const totalProposedGovernedCancellations = leads.reduce(
      (sum, l) => sum + l.proposedGovernedCancellationCount,
      0,
    );
    const totalExcludedLegitimate = excludedSummaryRes.rows.reduce((sum, r) => sum + r.row_count, 0);

    return {
      mode: 'DRY_RUN_READ_ONLY',
      executedAt: new Date().toISOString(),
      mutationPerformed: false,
      ownerAuthorizationRequiredForExecution: true,
      target,
      scope: { workspaceId, ruleKey },
      workspacesPresent: wsSummaryRes.rows,
      totals: {
        affectedLeads: leads.length,
        totalMatchingWorkItems,
        retainedCanonicalWorkItems: totalRetainedCanonical,
        proposedGovernedCancellations: totalProposedGovernedCancellations,
        excludedLegitimateWorkItems: totalExcludedLegitimate,
      },
      leads,
      downstreamReferences: refsRes.rows[0],
      excludedLegitimateSummary: excludedSummaryRes.rows,
      excludedLegitimateRecords: excludedDetailsRes.rows.map((r) => ({
        workspaceId: r.workspace_id,
        workItemId: r.work_item_id,
        leadId: r.lead_id,
        displayName: r.display_name,
        origin: r.origin,
        status: r.status,
        actor: r.actor,
        recordedAt: new Date(r.recorded_at).toISOString(),
      })),
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

const args = parseArgs(process.argv.slice(2));
runDryRun(args)
  .then((report) => {
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(
      `[DRY-RUN READ-ONLY] target=${report.target.host}:${report.target.port}/${report.target.database} `
      + `workspace=${report.scope.workspaceId} rule=${report.scope.ruleKey} `
      + `matching=${report.totals.totalMatchingWorkItems} retained=${report.totals.retainedCanonicalWorkItems} `
      + `proposedCancellations=${report.totals.proposedGovernedCancellations} `
      + `excludedLegitimate=${report.totals.excludedLegitimateWorkItems}`,
    );
    for (const l of report.leads) {
      console.log(
        `  lead=${l.leadId} total=${l.totalMatchingWorkItems} retain=${l.retainedCanonicalWorkItemId} cancel=${l.proposedGovernedCancellationCount}`,
      );
    }
    console.log('NOTE: DRY-RUN ONLY — ZERO mutations executed. Separate explicit Owner authorization is required before any governed cancellation.');
  })
  .catch((err) => {
    console.error('Dry-run reconciliation failed:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
