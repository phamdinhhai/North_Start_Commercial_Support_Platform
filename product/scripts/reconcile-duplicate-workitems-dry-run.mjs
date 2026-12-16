#!/usr/bin/env node
/**
 * CONTROLLED-PILOT-03 §5 / INT-01 — Non-Destructive Historical Duplicate WorkItem Reconciliation Dry-Run.
 *
 * STRICT SAFETY GUARDRAILS:
 * - Strictly READ-ONLY: executes ONLY parameterized `SELECT` statements inside a
 *   `BEGIN TRANSACTION READ ONLY` block. NEVER executes `DELETE`, `UPDATE`, `INSERT`, or DDL.
 * - NEVER prints database credentials, passwords, or raw connection strings.
 * - Computes a deterministic SHA-256 `inventoryFingerprint` over sorted exact WorkItem IDs,
 *   statuses, lead IDs, and evidence-aware retained canonical selection.
 * - Actual governed cancellation requires separate explicit Owner authorization (OD-03).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const productRoot = resolve(scriptDir, '..');

function bytewiseCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function buildOccurrenceKey(workspaceId, ruleKey, leadId) {
  return `occ:${String(workspaceId).trim()}:${String(ruleKey).trim()}:lead:${String(leadId).trim()}`;
}

export function computeInventoryFingerprint({ workspaceId, ruleKey, items }) {
  const sortedItems = [...items].sort((a, b) => bytewiseCompare(a.workItemId, b.workItemId));
  const retainedMap = new Map();
  for (const item of sortedItems) {
    if (item.isRetained) {
      retainedMap.set(item.leadId, {
        leadId: item.leadId,
        retainedWorkItemId: item.workItemId,
        occurrenceKey: buildOccurrenceKey(workspaceId, ruleKey, item.leadId),
      });
    }
  }
  const retainedByLead = [...retainedMap.values()].sort((a, b) => bytewiseCompare(a.leadId, b.leadId));
  const canonicalPayload = {
    version: 1,
    workspaceId,
    ruleKey,
    retainedByLead,
    items: sortedItems.map((item) => ({
      workItemId: item.workItemId,
      leadId: item.leadId,
      status: item.status,
      action: item.isRetained ? 'retain' : 'cancel',
    })),
  };
  return createHash('sha256').update(JSON.stringify(canonicalPayload), 'utf8').digest('hex');
}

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

export function loadRuntimeEnvMap() {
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

export function resolveConnectionConfig() {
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

/**
 * Parameterized read-only inventory extraction usable in both dry-run and governed apply transactions.
 * Canonical retention checks actual active obligation/audit/supersession/human-actor associations
 * rather than blindly retaining oldest when newer evidence exists.
 */
export async function loadReconciliationInventory(client, { workspaceId, ruleKey }) {
  const rulePrefix = `[${ruleKey}]%`;

  const wsSummaryRes = await client.query(`SELECT id, name FROM workspace ORDER BY id ASC`);

  const itemsRes = await client.query(
    `WITH matching_raw AS (
       SELECT w.id::text AS work_item_id,
              w.lead_id::text AS lead_id,
              l.display_name,
              l.status AS lead_status,
              l.owner_user_id,
              w.status AS work_status,
              w.actor,
              w.recorded_at,
              w.automation_occurrence_key,
              EXISTS (
                SELECT 1 FROM pilot_work_item s
                 WHERE s.supersedes_work_id = w.id
              ) AS has_supersedes_child,
              EXISTS (
                SELECT 1 FROM audit_record a
                 WHERE a.workspace_id = $1
                   AND a.entity_id = w.id::text
                   AND COALESCE(a.event_type, '') <> 'automation_work_item_created'
              ) AS has_non_creation_audit,
              (w.actor IS NOT NULL AND w.actor NOT LIKE 'system:%') AS has_non_system_actor,
              (w.automation_occurrence_key IS NOT NULL) AS has_occurrence_key,
              EXISTS (
                SELECT 1 FROM audit_record a
                 WHERE a.workspace_id = $1
                   AND a.entity_type = 'workflow-automation-action'
                   AND a.event_type = 'workflow_automation_action_created'
                   AND (a.new_value->>'workItemId') = w.id::text
                   AND NOT EXISTS (
                     SELECT 1 FROM audit_record t
                      WHERE t.workspace_id = $1
                        AND t.entity_type = 'workflow-automation-action'
                        AND t.entity_id = a.entity_id
                        AND t.event_type IN ('workflow_automation_action_resolved', 'workflow_automation_action_cancelled')
                   )
              ) AS has_open_governed_action,
              CASE w.status WHEN 'accepted' THEN 0 WHEN 'open' THEN 1 ELSE 2 END AS status_rank
         FROM pilot_work_item w
         JOIN lead l ON l.id = w.lead_id AND l.workspace_id = w.workspace_id
        WHERE w.workspace_id = $1
          AND w.origin = 'policy-sla'
          AND w.status IN ('open', 'proposed', 'accepted')
          AND COALESCE(w.reason, '') LIKE $2
     ),
     ranked AS (
       SELECT m.*,
              row_number() OVER (
                PARTITION BY m.lead_id
                ORDER BY m.has_supersedes_child DESC,
                         m.has_non_creation_audit DESC,
                         m.has_non_system_actor DESC,
                         m.has_occurrence_key DESC,
                         m.has_open_governed_action DESC,
                         m.status_rank ASC,
                         m.recorded_at ASC,
                         m.work_item_id ASC
              ) AS canonical_rn,
              row_number() OVER (
                PARTITION BY m.lead_id
                ORDER BY m.recorded_at ASC, m.work_item_id ASC
              ) AS oldest_rn
         FROM matching_raw m
     )
     SELECT work_item_id,
            lead_id,
            display_name,
            lead_status,
            owner_user_id,
            work_status,
            actor,
            recorded_at,
            automation_occurrence_key,
            has_supersedes_child,
            has_non_creation_audit,
            has_non_system_actor,
            has_occurrence_key,
            has_open_governed_action,
            (canonical_rn = 1) AS is_retained,
            (oldest_rn = 1) AS is_oldest
       FROM ranked
      ORDER BY lead_id ASC, canonical_rn ASC, work_item_id ASC`,
    [workspaceId, rulePrefix],
  );

  const attentionRes = await client.query(
    `SELECT effective_lead_id::text AS lead_id, count(*)::int AS active_obligations
       FROM attention_obligation
      WHERE workspace_id = $1
        AND effective_lead_id IS NOT NULL
        AND lifecycle_state IN ('OPEN_UNSCHEDULED', 'OPEN_SCHEDULED', 'BREACHING')
      GROUP BY effective_lead_id`,
    [workspaceId],
  );
  const attentionByLead = new Map(attentionRes.rows.map((r) => [r.lead_id, r.active_obligations]));

  const items = itemsRes.rows.map((r) => ({
    workItemId: r.work_item_id,
    leadId: r.lead_id,
    displayName: r.display_name,
    leadStatus: r.lead_status,
    ownerUserId: r.owner_user_id,
    status: r.work_status,
    actor: r.actor,
    recordedAt: new Date(r.recorded_at).toISOString(),
    automationOccurrenceKey: r.automation_occurrence_key ?? null,
    hasSupersedesChild: Boolean(r.has_supersedes_child),
    hasNonCreationAudit: Boolean(r.has_non_creation_audit),
    hasNonSystemActor: Boolean(r.has_non_system_actor),
    hasOccurrenceKey: Boolean(r.has_occurrence_key),
    hasOpenGovernedAction: Boolean(r.has_open_governed_action),
    isRetained: Boolean(r.is_retained),
    isOldest: Boolean(r.is_oldest),
  }));

  const allIds = items.map((i) => i.workItemId);
  const dupIds = items.filter((i) => !i.isRetained).map((i) => i.workItemId);

  const refsRes = await client.query(
    `SELECT
       (SELECT count(*)::int FROM pilot_work_item WHERE supersedes_work_id = ANY($2::uuid[]))
         AS supersedes_refs_all_matching,
       (SELECT count(*)::int FROM pilot_work_item WHERE supersedes_work_id = ANY($3::uuid[]))
         AS supersedes_refs_duplicate_candidates,
       (SELECT count(*)::int FROM audit_record
         WHERE workspace_id = $1 AND entity_id = ANY($2::text[]))
         AS audit_entity_refs_all_matching,
       (SELECT count(*)::int FROM audit_record
         WHERE workspace_id = $1 AND entity_id = ANY($3::text[]))
         AS audit_entity_refs_duplicate_candidates,
       (SELECT count(*)::int FROM audit_record
         WHERE workspace_id = $1
           AND entity_type = 'workflow-automation-action'
           AND event_type = 'workflow_automation_action_created'
           AND (new_value->>'workItemId') = ANY($2::text[]))
         AS governed_action_refs_all_matching,
       (SELECT count(*)::int FROM audit_record
         WHERE workspace_id = $1
           AND entity_type = 'workflow-automation-action'
           AND event_type = 'workflow_automation_action_created'
           AND (new_value->>'workItemId') = ANY($3::text[]))
         AS governed_action_refs_duplicate_candidates`,
    [workspaceId, allIds, dupIds],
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
        AND COALESCE(w.reason, '') LIKE $2
      )
      ORDER BY w.workspace_id ASC, w.recorded_at ASC, w.id ASC`,
    [workspaceId, rulePrefix],
  );

  const byLead = new Map();
  for (const item of items) {
    let group = byLead.get(item.leadId);
    if (!group) {
      group = {
        leadId: item.leadId,
        displayName: item.displayName,
        leadStatus: item.leadStatus,
        ownerUserId: item.ownerUserId,
        totalMatchingWorkItems: 0,
        retainedCanonicalWorkItemId: null,
        retainedOccurrenceKey: buildOccurrenceKey(workspaceId, ruleKey, item.leadId),
        retainedSelectionBasis: 'oldest_tiebreak',
        oldestWorkItemId: null,
        retainedIsOldest: false,
        proposedGovernedCancellationCount: 0,
        activeAttentionObligations: attentionByLead.get(item.leadId) ?? 0,
        firstRecordedAt: item.recordedAt,
        lastRecordedAt: item.recordedAt,
      };
      byLead.set(item.leadId, group);
    }
    group.totalMatchingWorkItems += 1;
    if (item.recordedAt < group.firstRecordedAt) group.firstRecordedAt = item.recordedAt;
    if (item.recordedAt > group.lastRecordedAt) group.lastRecordedAt = item.recordedAt;
    if (item.isOldest) group.oldestWorkItemId = item.workItemId;
    if (item.isRetained) {
      group.retainedCanonicalWorkItemId = item.workItemId;
      group.retainedIsOldest = item.isOldest;
      const signals = [];
      if (item.hasSupersedesChild) signals.push('supersedes_child');
      if (item.hasNonCreationAudit) signals.push('non_creation_audit');
      if (item.hasNonSystemActor) signals.push('human_actor');
      if (item.hasOccurrenceKey) signals.push('occurrence_key_present');
      if (item.hasOpenGovernedAction) signals.push('open_governed_action');
      group.retainedSelectionBasis = signals.length > 0
        ? `${signals.join('+')}_then_oldest`
        : 'oldest_tiebreak';
    } else {
      group.proposedGovernedCancellationCount += 1;
    }
  }

  const leads = [...byLead.values()].sort((a, b) => bytewiseCompare(a.leadId, b.leadId));
  const inventoryFingerprint = computeInventoryFingerprint({ workspaceId, ruleKey, items });
  const totalExcludedLegitimate = excludedSummaryRes.rows.reduce((sum, r) => sum + r.row_count, 0);

  return {
    inventoryFingerprint,
    fingerprintAlgorithm: 'sha256',
    fingerprintScope: 'version=1|workspaceId|ruleKey|sorted(retainedByLead)|sorted(workItemId,leadId,status,action)',
    workspacesPresent: wsSummaryRes.rows,
    totals: {
      affectedLeads: leads.length,
      totalMatchingWorkItems: items.length,
      retainedCanonicalWorkItems: leads.length,
      proposedGovernedCancellations: dupIds.length,
      excludedLegitimateWorkItems: totalExcludedLegitimate,
    },
    canonicalSelectionVerification: {
      strategy: 'evidence_aware_oldest_tiebreak',
      leadsWithNewerEvidenceOverride: leads.filter((l) => !l.retainedIsOldest).length,
      duplicateCandidatesWithNonCreationAudit: items.filter((i) => !i.isRetained && i.hasNonCreationAudit).length,
      duplicateCandidatesWithSupersedesChild: items.filter((i) => !i.isRetained && i.hasSupersedesChild).length,
      duplicateCandidatesWithHumanActor: items.filter((i) => !i.isRetained && i.hasNonSystemActor).length,
      affectedLeadsWithActiveAttentionObligations: leads.filter((l) => l.activeAttentionObligations > 0).length,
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
    items,
  };
}

export async function runDryRun({ workspaceId, ruleKey }) {
  const { clientOptions, target } = resolveConnectionConfig();
  const client = new Client({
    ...clientOptions,
    connectionTimeoutMillis: 5_000,
    query_timeout: 15_000,
    options: '-c default_transaction_read_only=on -c statement_timeout=15000',
  });

  await client.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    const inventory = await loadReconciliationInventory(client, { workspaceId, ruleKey });
    await client.query('COMMIT');
    const { items: _omitFullItems, ...summary } = inventory;
    return {
      mode: 'DRY_RUN_READ_ONLY',
      executedAt: new Date().toISOString(),
      mutationPerformed: false,
      ownerAuthorizationRequiredForExecution: true,
      target,
      scope: { workspaceId, ruleKey },
      ...summary,
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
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
        + `fingerprint=${report.inventoryFingerprint} `
        + `matching=${report.totals.totalMatchingWorkItems} retained=${report.totals.retainedCanonicalWorkItems} `
        + `proposedCancellations=${report.totals.proposedGovernedCancellations} `
        + `excludedLegitimate=${report.totals.excludedLegitimateWorkItems}`,
      );
      for (const l of report.leads) {
        console.log(
          `  lead=${l.leadId} total=${l.totalMatchingWorkItems} retain=${l.retainedCanonicalWorkItemId} `
          + `cancel=${l.proposedGovernedCancellationCount} basis=${l.retainedSelectionBasis}`,
        );
      }
      console.log('NOTE: DRY-RUN ONLY — ZERO mutations executed. Separate explicit Owner authorization (OD-03) is required before any governed cancellation.');
    })
    .catch((err) => {
      console.error('Dry-run reconciliation failed:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
