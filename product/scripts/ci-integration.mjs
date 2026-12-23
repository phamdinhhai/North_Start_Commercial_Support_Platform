import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const productRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const requiredSuites = [
  'src/infra/integration/hybrid-receipts.integration.spec.ts',
  'src/infra/integration/meta-messenger.integration.spec.ts',
  'src/infra/integration/pancake-webhook.integration.spec.ts',
  'src/infra/integration/managed-provider-read.integration.spec.ts',
  'src/infra/integration/pancake-pos-mcp.integration.spec.ts',
  'src/infra/sync/fabricated-delivery.integration.spec.ts',
  'src/infra/observability/operator-health.qa.integration.spec.ts',
  'src/infra/sync/sync-checkpoint.integration.spec.ts',
  'src/infra/sync/pg-runtime-restart-sync.integration.spec.ts',
  'src/infra/sync/pg-ads-sync.integration.spec.ts',
  'src/infra/sync/managed-pancake-schedule.integration.spec.ts',
  'src/infra/sync/pancake-technical-schedule.integration.spec.ts',
  'src/infra/source-continuity/linked-evidence-reader.integration.spec.ts',
  'src/infra/source-continuity/source-link-guard.integration.spec.ts',
  'src/infra/source-continuity/source-continuity.integration.spec.ts',
  'src/infra/source-integration/source-performance.integration.spec.ts',
  'src/infra/source-integration/source-intake.integration.spec.ts',
  'src/infra/source-integration/conversation-head-readmodel.integration.spec.ts',
  'src/infra/source-integration/pancake-conversation-projection.integration.spec.ts',
  'src/infra/source-integration/human-outbound-reply.integration.spec.ts',
  'src/infra/postgres/pg-manager-exceptions.integration.spec.ts',
  'src/infra/postgres/pilot-resilience.integration.spec.ts',
  'src/infra/data-lifecycle/data-lifecycle.integration.spec.ts',
  'src/infra/postgres/contact-attempt.integration.spec.ts',
  'src/infra/postgres/completion-provenance.integration.spec.ts',
  'src/infra/postgres/lead-access.integration.spec.ts',
  'src/infra/integration/receipts.integration.spec.ts',
  'src/infra/observability/connector-health.integration.spec.ts',
  'src/infra/postgres/postgres.integration.spec.ts',
  'src/infra/postgres/migration-004.integration.spec.ts',
  'src/infra/postgres/migration-005.integration.spec.ts',
  'src/infra/postgres/migration-lifecycle.integration.spec.ts',
  'src/infra/postgres/pilot-loop.integration.spec.ts',
  'src/infra/postgres/pilot-closure.integration.spec.ts',
  'src/infra/postgres/lead-export.integration.spec.ts',
  'src/infra/crypto/content-digest.integration.spec.ts',
  'src/infra/membership/pg-membership.store.integration.spec.ts',
  'src/infra/membership/pg-membership.tenancy.integration.spec.ts',
  'src/infra/governed-action/governed-action.integration.spec.ts',
  'src/infra/governed-action/governed-action.review-fixes.integration.spec.ts',
  'src/infra/governed-action/governed-action.adr005.integration.spec.ts',
  'src/infra/governed-action/assertion-delivery.integration.spec.ts',
  'src/infra/research-capture/research-receipt.integration.spec.ts',
  'src/infra/attention/attention-pg.integration.spec.ts',
  'src/infra/attention/attention-exact-600s-lifecycle-pg.integration.spec.ts',
  'src/infra/attention/attention-receipt-intake-wiring.integration.spec.ts',
  'src/infra/attention/attention-source-link-reconciliation.integration.spec.ts',
  'src/infra/attention/attention-reconciliation-resolution.integration.spec.ts',
  'src/infra/distribution/distribution-pg.integration.spec.ts',
  'src/infra/distribution/distribution-lifecycle-pg.integration.spec.ts',
  'src/infra/distribution/distribution-authority-pg.integration.spec.ts',
  'src/infra/distribution/distribution-lead-toctou-pg.integration.spec.ts',
  'src/infra/distribution/distribution-lead-boundary-pg.integration.spec.ts',
  'src/infra/distribution/distribution-capacity-pg.integration.spec.ts',
  'src/infra/distribution/distribution-idempotency-pg.integration.spec.ts',
  'src/infra/distribution/distribution-idempotency-edges-pg.integration.spec.ts',
  'src/infra/distribution/distribution-routing-consistency-pg.integration.spec.ts',
  'src/infra/postgres/qualification.integration.spec.ts',
  'src/infra/postgres/meta-observation-admission.integration.spec.ts',
  'src/infra/postgres/ads-reporting.integration.spec.ts',
  'src/adapters/hybrid-sdk/google-ads-managed.integration.spec.ts',
  'src/infra/integration/google-ads-acquisition.integration.spec.ts',
  'src/infra/integration/ads-binding-lifecycle.integration.spec.ts',
  'src/adapters/hybrid-sdk/meta-ads-managed.integration.spec.ts',
  'src/infra/integration/meta-ads-acquisition.integration.spec.ts',
  'src/adapters/hybrid-sdk/tiktok-ads-managed.integration.spec.ts',
  'src/infra/integration/tiktok-ads-acquisition.integration.spec.ts',
  'src/infra/source-integration/zalo-personal.integration.spec.ts',
  'src/infra/knowledge/knowledge-pg.integration.spec.ts',
  'src/infra/auth/browser-session-pg.integration.spec.ts',
  'src/infra/integration/pg-credential-broker.integration.spec.ts',
  'src/infra/integration/pg-workspace-integration-app-config.integration.spec.ts',
  'src/infra/integration/pg-live-ads-authority.integration.spec.ts',
  'src/infra/sync/pg-integration-sync-job.integration.spec.ts',
  'src/infra/sync/pg-integration-sync-schedule.integration.spec.ts',
  'src/infra/crm/pg-native-crm.store.integration.spec.ts',
  'src/infra/dashboard/pg-dashboard-summary.reader.integration.spec.ts',
  'src/infra/automation/pg-workflow-automation.store.integration.spec.ts',
  'src/infra/revenue/pg-revenue-continuity.store.integration.spec.ts',
  'src/infra/security/multi-tenant-isolation.integration.spec.ts',
  'src/infra/identity/pg-identity-graph.store.integration.spec.ts',
  'src/infra/crm/pg-crm-operations.store.integration.spec.ts',
  'src/infra/sync/pg-connector-checkpoint.integration.spec.ts',
  'src/infra/crm/pg-pos-order-observation.integration.spec.ts',
  'src/infra/membership/pg-workspace-invitation.integration.spec.ts',
  'src/infra/automation/pg-native-crm-automation-workitem.integration.spec.ts',
  'src/infra/workflow/duplicate-workitem-reconciliation-pg.integration.spec.ts',
  'src/infra/integration/pg-exchanged-oauth-grant.store.integration.spec.ts',
  'src/infra/assist/pg-model-budget-ledger.integration.spec.ts',
  'src/infra/assist/durable-agent-runtime-pg.integration.spec.ts',
  'src/infra/assist/pg-copilot-thread.store.integration.spec.ts',
  'src/infra/acquisition/pg-adaptive-acquisition.integration.spec.ts',
  'src/infra/acquisition/pg-adaptive-governance.integration.spec.ts',
  'src/infra/acquisition/composed-adaptive-runtime.integration.spec.ts',
  'src/infra/acquisition/adaptive-connector-dispatch.integration.spec.ts',
  'src/infra/media/pg-media-and-lead-forms.integration.spec.ts',
  'src/infra/media/media-rbac-and-transport.integration.spec.ts',
  'src/infra/source-continuity/od03-rehearsal.integration.spec.ts',
  'src/infra/integration/pg-pancake-native-webhook.integration.spec.ts',
  'src/infra/acquisition/native-ads-dispatcher-parity.integration.spec.ts',
  'src/infra/source-continuity/od03-effective-readmodel-parity.integration.spec.ts',
  'src/infra/assist/pg-ai-model-runtime-and-rag.integration.spec.ts',
  'src/infra/acquisition/pancake-executable-parity.integration.spec.ts',
  'src/infra/acquisition/p02-preflight-and-extended-streams.integration.spec.ts',
  'src/infra/acquisition/w01-w02-native-parity-and-privacy.integration.spec.ts',
  'src/infra/acquisition/w03-w05-ads-async-and-commercial-integrity.integration.spec.ts',
  'src/infra/acquisition/w01-w04-runtime-extensions-and-reconciliation.integration.spec.ts',
  'src/infra/revenue/w08-w09-governed-actions-and-commerce-rehearsal.integration.spec.ts',
  'src/infra/assist/w07-w08-core-brain-and-marketing-agent.integration.spec.ts',
  'src/infra/assist/wave-b-c-product-and-workforce.integration.spec.ts',
  'src/infra/postgres/ads-product-closure.integration.spec.ts',
  'src/infra/integration/connected-platform-multiroute.integration.spec.ts',
  'src/infra/postgres/business-depth-waves-a-to-e.integration.spec.ts',
  'src/infra/assist/eval06-unseen-pg16.integration.spec.ts',
  'src/infra/postgres/commercial-integrity-seams.integration.spec.ts',
  'src/infra/assist/eval07-composed-qualification.integration.spec.ts',
  'src/infra/assist/eval08-multidomain-qualification.integration.spec.ts',
  'src/infra/assist/eval09-blinded-qualification.integration.spec.ts',
  'src/application/governance/enterprise-governance.integration.spec.ts',
  'src/infra/assist/p09-workforce-and-dlq.integration.spec.ts',
  'src/infra/assist/pg-workforce-automation-ops.integration.spec.ts',
  'src/infra/assist/eval10-holdout-qualification.integration.spec.ts',
  'src/infra/assist/eval11-generative-comparison.integration.spec.ts',
  'src/infra/assist/ultimate-ai-core-cognitive-loop.integration.spec.ts',
  'src/infra/auth/effective-permission-enforcement.integration.spec.ts',
  'src/infra/revenue/pg-connected-intelligence-continuity.integration.spec.ts',
  'src/infra/sync/pg-integration-sync-lease-fencing.integration.spec.ts',
  'src/infra/assist/ultimate-ai-complete.integration.spec.ts',
];

/** Every PostgreSQL suite on disk must be required, so a new suite can never be silently skipped. */
export function unregisteredSuites(root = productRoot, required = requiredSuites) {
  return readdirSync(join(root, 'src'), { recursive: true })
    .map((p) => `src/${String(p).replaceAll('\\', '/')}`)
    .filter((p) => p.endsWith('.integration.spec.ts') && !required.includes(p))
    .sort();
}

async function main() {
  const missing = unregisteredSuites();
  if (missing.length) throw new Error(`Unregistered PostgreSQL suites: ${missing.join(', ')}`);
  if (process.argv.includes('--check-registration')) {
    console.log(`PostgreSQL suite registration: ${requiredSuites.length} required suites`);
    return;
  }
  if (process.env.CI !== 'true') throw new Error('This gate requires CI=true');
  if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required');
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/north_start_ci' || url.search || url.hash) {
    throw new Error('CI PostgreSQL suites require a local, isolated /north_start_ci database');
  }
  if (process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be unset for the CI integration gate');
  }

  const client = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 5_000 });
  try {
    await client.connect();
    const result = await client.query('SELECT current_database() AS name');
    if (result.rows[0]?.name !== 'north_start_ci') throw new Error('Connected to the wrong database');
    const schema = await client.query(
      "SELECT count(*)::integer AS objects FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm')",
    );
    if (schema.rows[0]?.objects !== 0) {
      throw new Error('CI integration gate requires a fresh, empty PostgreSQL database');
    }
  } finally {
    await client.end().catch(() => undefined);
  }

  const directory = mkdtempSync(join(tmpdir(), 'north-ci-integration-'));
  const adminUrl = new URL(url.toString());
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 5_000 });
  const vitest = resolve(productRoot, 'node_modules/vitest/vitest.mjs');
  // Per-run names: concurrent runs on a shared server never drop each other's databases.
  const runId = randomBytes(6).toString('hex');
  let currentDatabase;
  try {
    await admin.connect();
    let totalPassed = 0;
    for (const [index, suite] of requiredSuites.entries()) {
      const database = `north_start_ci_${runId}_${index}`;
      await admin.query(`CREATE DATABASE ${database}`);
      currentDatabase = database;
      const suiteUrl = new URL(url.toString());
      suiteUrl.pathname = `/${database}`;
      const output = join(directory, `results-${index}.json`);
      const run = spawnSync(process.execPath, [vitest, 'run', suite, '--no-file-parallelism',
        '--reporter=default', '--reporter=json', `--outputFile.json=${output}`], {
        cwd: productRoot,
        env: { ...process.env, TEST_DATABASE_URL: suiteUrl.toString() },
        stdio: 'inherit',
        timeout: 300_000,
      });
      if (run.error) throw run.error;
      if (run.status !== 0) throw new Error(`Integration runner failed for ${suite} (exit ${run.status ?? run.signal})`);
      const report = JSON.parse(readFileSync(output, 'utf8'));
      const results = report.testResults ?? [];
      if (results.length !== 1 || !report.success || results.some((result) =>
        !result.assertionResults?.length || result.assertionResults.some((test) => test.status !== 'passed'))) {
        throw new Error(`Integration gate requires every test in ${suite} to pass without skips`);
      }
      totalPassed += report.numPassedTests;
      await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      currentDatabase = undefined;
    }
    console.log(`Integration gate: ${requiredSuites.length} suites, ${totalPassed} tests passed without skips`);
  } finally {
    if (currentDatabase) {
      await admin.query(`DROP DATABASE IF EXISTS ${currentDatabase} WITH (FORCE)`).catch(() => undefined);
    }
    await admin.end().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
