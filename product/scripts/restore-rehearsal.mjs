import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID, randomBytes, createHash, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { seedFixtureCredentialArchive, verifyFixtureCredentialArchive } from './restore-fixture-credentials.mjs';
import {
  buildAttentionRestoreObservation,
  seedAttentionFixtures,
  verifyRestoredAttention,
  seedDistributionFixtures,
  verifyRestoredDistribution,
} from './restore-rehearsal.r4164.mjs';
export {
  buildAttentionRestoreObservation,
  seedAttentionFixtures,
  verifyRestoredAttention,
  seedDistributionFixtures,
  verifyRestoredDistribution,
};

export const RESTORE_TABLES = Object.freeze([
  // Migrations 001–029: core domain, pilot loop, governance, lifecycle, source integration, sync, attention, distribution
  'schema_migrations', 'workspace', 'platform_user', 'memberships', 'external_identity', 'membership_audit',
  'customer', 'lead', 'handoff', 'commercial_event', 'assertion_envelope', 'outcome',
  'product_event', 'feedback', 'pilot_work_item', 'pilot_ingest_command', 'pilot_context_revision',
  'pilot_closure_command', 'pilot_contact_attempt', 'audit_record',
  'commercial_envelope', 'commercial_envelope_quarantine', 'workspace_consistency_quarantine',
  'governed_action_proposal', 'governed_action_event', 'governed_action_refusal', 'governed_action_propose_refusal',
  'assertion_outbox', 'assertion_inbox', 'assertion_delivery_audit',
  'data_lifecycle_policy', 'data_lifecycle_preview',
  'integration_enrollment', 'integration_receipt', 'integration_audit', 'synthetic_provider_credential',
  'source_connection', 'source_native_message', 'source_receipt', 'source_episode_link',
  'sync_stream', 'sync_page_commit', 'fabricated_delivery', 'fabricated_delivery_attempt',
  'research_capture_receipt', 'research_capture_audit', 'research_capture_failure',
  'attention_obligation', 'attention_event', 'attention_command', 'attention_sla_policy_revision', 'attention_sla_policy',
  'distribution_policy_revision', 'distribution_policy_active', 'distribution_capacity_bucket',
  'distribution_proposal', 'distribution_audit',
  // Migrations 030–035: lead qualification, Meta admission, typed ads reporting, knowledge base
  'pilot_lead_qualification', 'pilot_meta_observation_admission',
  'ads_reporting_observation', 'ads_reporting_delivery', 'ads_reporting_metric_revision', 'ads_reporting_context_conflict',
  'ads_provider_binding',
  'knowledge_document', 'knowledge_revision', 'knowledge_chunk',
  // Migrations 039–044: operational custody, live ads authority, sync jobs & schedules
  'browser_session', 'browser_login_transaction', 'connector_credential',
  'integration_sync_job', 'live_ads_provider_binding', 'integration_sync_schedule',
  // Migration 045: native CRM core & education profile
  'crm_workspace_profile', 'crm_product_catalog', 'crm_customer', 'crm_contact_point',
  'crm_customer_lead_link', 'crm_lead_extension', 'crm_deal', 'crm_deal_stage_history',
  // Migration 048: workflow automation & copilot
  'workflow_automation_workspace_state', 'workflow_automation_rule', 'workflow_automation_run', 'workflow_automation_finding',
  // Migration 049: revenue orders, payment evidence & attribution
  'crm_order', 'crm_payment_evidence', 'attribution_record',
  // Migration 051: ADR-012 organization & identity graph
  'crm_organization', 'crm_customer_organization_link', 'crm_identity_candidate',
  'crm_identity_link_record', 'crm_identity_unlink_record',
  // Migration 052: Wave 7 CRM flexibility & governance
  'crm_workspace_config_version', 'crm_branch', 'crm_smart_view',
  // Migration 053: Wave 8 Batch 3 durable checkpoints, invitations & typed POS order context
  'connector_sync_checkpoint', 'workspace_invitation', 'pos_order_observation',
  // Migration 054: workspace OAuth app custody and single-use authorization state
  'workspace_integration_app_config', 'oauth_mcp_pending_state',
  // Migration 055–056: alters attention_sla_policy_revision & pilot_work_item (both covered above)
  // Migrations 057 & 059: append-only product price revision history
  'crm_product_price_revision',
  // Migrations 060, 061 & 065: encrypted exchanged OAuth grant custody, hardening & crash fence
  'oauth_exchanged_grant',
  // Migration 064: CCX W1 direct order line items & versioned quotes
  'crm_order_line_item', 'crm_quote', 'crm_quote_line_item',
  // Migration 067: Long-Run H0 durable AI budget ledger & indexed governed automation action state
  'ai_model_budget_reservation', 'workflow_governed_action_state',
  // Migration 068: H2 Durable Agent Runtime (AIP-05) & Governed ActionProposal lifecycle (AUT-T03 / AG-06)
  'agent_run', 'agent_step', 'agent_action_proposal',
  // Migration 069: External Platform V2 Account-First parent accounts, discovered resources & bindings
  'integration_parent_account', 'integration_discovered_resource', 'integration_resource_binding',
  // Migration 070: Durable private Copilot thread history
  'copilot_thread_history',
  // Migration 071–072: Durable adaptive acquisition, grants, proposals, media & lead forms
  'adaptive_acquisition_route', 'adaptive_acquisition_job', 'adaptive_route_receipt', 'adaptive_reconciled_record',
  'media_asset_record', 'lead_form_schema_revision', 'lead_form_submission_receipt',
  'adaptive_acquisition_grant', 'adaptive_kill_switch', 'adaptive_repair_proposal',
  // Migration 090–102: AI, memory, schedules, NL drafts, closure, conversation-head & Business Depth Waves A–F
  'ai_model_connection', 'ai_model_definition', 'ai_model_assignment', 'crm_customer_note', 'crm_customer_tag', 'ai_memory_entry', 'agent_schedule_state', 'workflow_automation_draft', 'ads_entity_metadata', 'pancake_webhook_binding', 'conversation_head_projection', 'conversation_mutable_context', 'conversation_assignment', 'crm_import_batch', 'crm_import_batch_row', 'workspace_resource_assignment', 'crm_customer_consent_preference', 'knowledge_chunk_index', 'commercial_qualification_candidate', 'handoff_lifecycle_event', 'lead_assignment_history', 'lead_reclaim_state', 'lead_nurture_enrollment', 'workflow_template_version', 'workflow_instance', 'workflow_step_execution', 'business_approval_request', 'operational_exception', 'crm_workspace_config_draft', 'crm_pricing_policy', 'crm_product_relation', 'crm_payment_schedule', 'crm_onboarding_plan', 'crm_onboarding_step', 'crm_service_case', 'crm_retention_schedule', 'marketing_initiative', 'crm_forecast_snapshot', 'optimization_experiment',
  // Migration 103–104: Wave G–J enterprise identity, org, permission bundles, capability overrides, RACI, escalation & AI/automation persistence
  'browser_pre_membership_session', 'workspace_onboarding_checklist', 'org_unit', 'job_position', 'employee_profile', 'employee_availability_window', 'workspace_resource_assignment_audit', 'user_permission_bundle', 'user_capability_override', 'authority_delegation', 'approval_policy_rule', 'responsibility_raci_template', 'sla_escalation_event', 'ai_workspace_runtime_policy', 'automation_dead_letter',
  // Migration 106: Ultimate AI Agent Studio, Custom Skill Registry & Governed Self-Improvement
  'ai_custom_agent_profile', 'ai_custom_skill_definition', 'ai_improvement_proposal',
  // Migration 107: Durable Human Outbound Reply Journal (Pancake Chat, I-03 human-only)
  'outbound_message_dispatch', 'outbound_message_dispatch_event',
]);

export const RESEARCH_CAPTURE_SCOPE = Object.freeze({
  workspaceId: 'restore-synthetic',
  connectionId: 'restore-pos-conn',
  accountId: 'restore-pos-shop',
  providerSurface: 'pancake-pos',
});

export function validateRestoreTarget(env = process.env) {
  // Explicit disposable target only. Never infer a production connection.
  const target = new URL(env.TEST_DATABASE_URL ?? 'invalid:');
  if (!['postgres:', 'postgresql:'].includes(target.protocol) ||
      !['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/(north_start_ci|r412_root)$/.test(target.pathname) ||
      target.search || target.hash || env.DATABASE_URL) {
    throw new Error('Restore rehearsal requires explicit local TEST_DATABASE_URL /north_start_ci and no DATABASE_URL');
  }
  return target;
}

export async function seedResearchCaptureFixtures(db, { digester, cipher, scope = RESEARCH_CAPTURE_SCOPE }) {
  const { PgResearchReceiptStore } = createRequire(import.meta.url)('../dist/infra/research-capture/pg-research-receipt.store.js');
  const store = new PgResearchReceiptStore(db, {
    enabled: true, deploymentMode: 'test', authorizedWorkspaceIds: [scope.workspaceId], digester, cipher,
  });
  const livePayload = Buffer.from(JSON.stringify({ synthetic: true, kind: 'restore-live-receipt' }), 'utf8');
  const liveDigest = digester.digest(scope.workspaceId, 'receipt', livePayload);
  const liveReceipt = {
    ...scope, receiptId: 'restore-research-live', receivedAt: new Date().toISOString(), retentionDays: 3,
    payloadDigest: liveDigest, payloadHash: `hmac-sha256:${liveDigest.kid}:${liveDigest.value}`,
    rawBody: livePayload, evidenceType: 'synthetic', schemaStatus: 'uninterpreted',
  };
  if ((await store.append(liveReceipt)) !== 'stored') throw new Error('Expected live research receipt to store');

  // Insert one backdated expired synthetic receipt to verify quarantined post-restore purge.
  const clock = (await db.query(
    `SELECT (transaction_timestamp() - interval '8 days') AS accepted_at,
            (transaction_timestamp() - interval '1 day') AS expires_at`,
  )).rows[0];
  const acceptedAt = clock.accepted_at.toISOString();
  const expiresAt = clock.expires_at.toISOString();
  const expiredPayload = Buffer.from(JSON.stringify({ synthetic: true, kind: 'restore-expired-receipt' }), 'utf8');
  const expiredDigest = digester.digest(scope.workspaceId, 'receipt', expiredPayload);
  const sealedExpired = cipher.encrypt({
    ...scope, receiptId: 'restore-research-expired', acceptedAt, expiresAt, retentionDays: 7,
    payloadDigestKid: expiredDigest.kid, payloadDigestValue: expiredDigest.value,
  }, expiredPayload);
  await db.query(
    `INSERT INTO research_capture_receipt (
       workspace_id, connection_id, account_id, provider_surface, receipt_id,
       received_at, accepted_at, retention_days, expires_at,
       payload_digest, encryption_meta, ciphertext, evidence_type, schema_status
     ) VALUES (
       $1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz, 7, $7::timestamptz,
       $8::jsonb, $9::jsonb, $10, 'synthetic', 'uninterpreted'
     )`,
    [scope.workspaceId, scope.connectionId, scope.accountId, scope.providerSurface, 'restore-research-expired',
      acceptedAt, expiresAt, JSON.stringify(expiredDigest), JSON.stringify(sealedExpired.metadata), Buffer.from(sealedExpired.ciphertext)],
  );
  return { livePayload, liveSelector: { ...scope, receiptId: 'restore-research-live' }, expiredSelector: { ...scope, receiptId: 'restore-research-expired' } };
}

export async function verifyRestoredResearchCapture(restoredDb, { digester, cipher, livePayload, liveSelector, expiredSelector, scope = RESEARCH_CAPTURE_SCOPE }) {
  const { PgResearchReceiptStore } = createRequire(import.meta.url)('../dist/infra/research-capture/pg-research-receipt.store.js');
  const store = new PgResearchReceiptStore(restoredDb, {
    enabled: true, deploymentMode: 'test', authorizedWorkspaceIds: [scope.workspaceId], digester, cipher,
  });
  // 1. Live encrypted receipt still decrypts and verifies HMAC digest with restored metadata/AAD.
  const liveRead = await store.read(liveSelector, 'synthetic-restore-auditor');
  if (liveRead.status !== 'ok' || !Buffer.from(liveRead.rawBody).equals(livePayload)) {
    throw new Error('Restored live research capture receipt failed authenticated decrypt');
  }
  // 2. Restored expired receipt is denied before decrypt and audited as EXPIRED_READ_DENIED.
  const expiredRead = await store.read(expiredSelector, 'synthetic-restore-auditor');
  if (expiredRead.status !== 'expired_denied') {
    throw new Error('Restored expired research capture receipt was not denied before decrypt');
  }
  // 3. Restored DB triggers still forbid direct unexpired DELETE and unaudited expired DELETE.
  try {
    await restoredDb.query('DELETE FROM research_capture_receipt WHERE workspace_id = $1 AND receipt_id = $2', [scope.workspaceId, liveSelector.receiptId]);
    throw new Error('Restored unexpired research capture deletion guard was not enforced');
  } catch (error) { if (error.code !== '23001') throw error; }
  try {
    await restoredDb.withTransaction((tx) => tx.query('DELETE FROM research_capture_receipt WHERE workspace_id = $1 AND receipt_id = $2', [scope.workspaceId, expiredSelector.receiptId]));
    throw new Error('Restored expired research capture purge-audit trigger was not enforced');
  } catch (error) { if (error.code !== '23001') throw error; }
  // 4. Quarantined post-restore purge drains expired ciphertext atomically with PURGED audit while keeping live receipt intact.
  const purge = await store.purgeExpired('system:restore-quarantine-purge', 50);
  if (purge.purgedCount !== 1 || purge.remainingExpiredCount !== 0) {
    throw new Error('Restored research capture quarantine purge did not drain expired row');
  }
  const purgedAudit = await restoredDb.query(
    `SELECT count(*)::int AS count FROM research_capture_audit WHERE workspace_id = $1 AND receipt_id = $2 AND operation = 'PURGED'`,
    [scope.workspaceId, expiredSelector.receiptId],
  );
  if (purgedAudit.rows[0]?.count !== 1) throw new Error('Restored research capture PURGED audit row missing');
  const postPurgeRead = await store.read(expiredSelector, 'synthetic-restore-auditor');
  if (postPurgeRead.status !== 'not_found') throw new Error('Restored expired research capture row survived purge');
  return { liveDecrypted: true, expiredReadDenied: true, triggersEnforced: true, purgedCount: purge.purgedCount, remainingExpiredCount: purge.remainingExpiredCount };
}

/** Seeds §10 operational custody & sync fixtures (browser_session, connector_credential, sync job, sync schedule). */
export async function seedOperationalRestoreFixtures(db, { workspaceId = RESEARCH_CAPTURE_SCOPE.workspaceId, actor, nowMs = Date.now() }) {
  const require = createRequire(import.meta.url);
  const { PgSourceIntegrationStore } = require('../dist/infra/source-integration/pg-source-integration.store.js');
  const { PgBrowserSessionStore } = require('../dist/infra/auth/pg-browser-session.store.js');
  const { PgCredentialBroker } = require('../dist/infra/integration/pg-credential-broker.js');
  const { PgIntegrationSyncJobStore } = require('../dist/infra/sync/pg-integration-sync-job.store.js');
  const { PgIntegrationSyncScheduleStore } = require('../dist/infra/sync/pg-integration-sync-schedule.store.js');

  const sessionKey = randomBytes(32), k1KeyB64 = randomBytes(32).toString('base64'), k2KeyB64 = randomBytes(32).toString('base64');
  const accessToken = `restore-oidc-access-${randomBytes(18).toString('hex')}`, csrfToken = `restore-csrf-${randomBytes(12).toString('hex')}`;
  const pkceVerifier = `restore-pkce-${randomBytes(18).toString('hex')}`, activePageToken = `restore-page-tok-k1-${randomBytes(18).toString('hex')}`;
  const revokedPageToken = `restore-page-tok-rev-${randomBytes(18).toString('hex')}`;
  const idDigest = createHash('sha256').update(`sid:${randomUUID()}`).digest('hex');
  const stateDigest = createHash('sha256').update(`st:${randomUUID()}`).digest('hex');
  const bindingDigest = createHash('sha256').update(`bd:${randomUUID()}`).digest('hex');

  const browserStore = new PgBrowserSessionStore(db, sessionKey);
  await browserStore.saveSession({ idDigest, workspaceId, accessToken, csrfToken, expiresAt: nowMs + 3_600_000 }, nowMs, 50);
  await browserStore.saveTransaction({ stateDigest, bindingDigest, verifier: pkceVerifier, nonce: 'restore-nonce', workspaceId, returnTo: '/v1/app/', expiresAt: nowMs + 600_000 }, nowMs, 50);

  const sourceStore = new PgSourceIntegrationStore(db);
  const activeConn = await sourceStore.createConnection(actor, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'restore-op-active-page' });
  const revokedConn = await sourceStore.createConnection(actor, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'restore-op-revoked-page' });

  const brokerK1 = new PgCredentialBroker(db, { CREDENTIAL_CUSTODY_KEYRING: `k1:${k1KeyB64}` }, () => new Date(nowMs));
  await brokerK1.store(actor, { workspaceId, connectionId: activeConn.id, connectorId: 'pancake-page-token-api', resourceId: activeConn.pageId, bundle: { strategy: 'page-access-token', pageId: activeConn.pageId, pageAccessToken: activePageToken, baseUrl: 'http://127.0.0.1:49999' }, allowedCapabilities: ['read', 'validate', 'sync'], allowedExecutionModes: ['synthetic'] });
  await brokerK1.store(actor, { workspaceId, connectionId: revokedConn.id, connectorId: 'pancake-page-token-api', resourceId: revokedConn.pageId, bundle: { strategy: 'page-access-token', pageId: revokedConn.pageId, pageAccessToken: revokedPageToken, baseUrl: 'http://127.0.0.1:49999' }, allowedCapabilities: ['read', 'sync'], allowedExecutionModes: ['synthetic'] });
  await brokerK1.revoke(actor, revokedConn.id);

  const jobStore = new PgIntegrationSyncJobStore(db, () => new Date(nowMs));
  const completedJob = await jobStore.createOrReplayJob({ workspaceId, connectionId: activeConn.id, provider: 'pancake', connectorId: 'pancake-page-token-api', mode: 'initial', executionMode: 'synthetic', idempotencyKey: 'restore-op-idem-1', requestFingerprint: 'fp-restore-initial', requestedBy: actor.userId });
  const lease1 = await jobStore.claimLease(workspaceId, completedJob.job.syncJobId, 'restore-seed-worker', 30_000);
  await jobStore.completeJob(workspaceId, completedJob.job.syncJobId, lease1.leaseToken, { state: 'COMPLETED', connectorId: 'pancake-page-token-api', credentialVersion: 1, counts: { pagesProcessed: 1, recordsAcquired: 2, recordsPersisted: 2, newlyAdmitted: 2, duplicates: 0, failedRecords: 0 }, completeness: 'UNKNOWN', nextAction: 'Restore fixture sync completed.' });
  const expiredJob = await jobStore.createOrReplayJob({ workspaceId, connectionId: revokedConn.id, provider: 'pancake', connectorId: 'pancake-page-token-api', mode: 'scheduled', executionMode: 'synthetic', idempotencyKey: 'restore-op-expired-1', requestFingerprint: 'fp-restore-expired', requestedBy: 'worker:crashed' });
  await jobStore.claimLease(workspaceId, expiredJob.job.syncJobId, 'worker:crashed', 5_000);

  const scheduleStore = new PgIntegrationSyncScheduleStore(db, () => new Date(nowMs));
  await scheduleStore.upsertSchedule({ workspaceId, connectionId: activeConn.id, connectorId: 'pancake-page-token-api', intervalSeconds: 300, maxBackoffSeconds: 1800, managedActorId: actor.userId, actorId: actor.userId, nextRunAt: new Date(nowMs - 60_000).toISOString() });
  await scheduleStore.pauseSchedule(workspaceId, activeConn.id, 'RESTORE_RECOVERY_HOLD', 'system:restore-quarantine');

  return {
    workspaceId, actor, nowMs, sessionKey, k1KeyB64, k2KeyB64, idDigest, stateDigest, accessToken, csrfToken, pkceVerifier,
    activeConn, revokedConn, activePageToken, completedJobId: completedJob.job.syncJobId, expiredJobId: expiredJob.job.syncJobId,
    sensitive: [accessToken, csrfToken, pkceVerifier, activePageToken, revokedPageToken, k1KeyB64, k2KeyB64],
  };
}

/** Verifies §10 restored ciphertext, rotated k2,k1 decrypt, revocation, job idempotency/recovery, and paused schedule hold. */
export async function verifyOperationalRestoreFixtures(db, fixture, { archiveBytes = null, decodedArchive = null } = {}) {
  for (const secret of fixture.sensitive) {
    if (archiveBytes?.includes(secret) || decodedArchive?.includes(secret)) throw new Error('Unexpected operational plaintext secret found in backup archive');
  }
  const require = createRequire(import.meta.url);
  const { PgBrowserSessionStore } = require('../dist/infra/auth/pg-browser-session.store.js');
  const { PgCredentialBroker } = require('../dist/infra/integration/pg-credential-broker.js');
  const { PgIntegrationSyncJobStore } = require('../dist/infra/sync/pg-integration-sync-job.store.js');
  const { PgIntegrationSyncScheduleStore } = require('../dist/infra/sync/pg-integration-sync-schedule.store.js');
  const checkTimeMs = fixture.nowMs + 30_000;
  const sessionStore = new PgBrowserSessionStore(db, fixture.sessionKey);
  const restoredSession = await sessionStore.getSession(fixture.idDigest, checkTimeMs);
  if (!restoredSession || restoredSession.accessToken !== fixture.accessToken || restoredSession.csrfToken !== fixture.csrfToken) throw new Error('Restored browser_session failed authenticated decryption');
  let wrongKeyDenied = false;
  try { await new PgBrowserSessionStore(db, randomBytes(32)).getSession(fixture.idDigest, checkTimeMs); } catch { wrongKeyDenied = true; }
  if (!wrongKeyDenied) throw new Error('Restored browser_session accepted wrong encryption key');
  const tx = await sessionStore.consumeTransaction(fixture.stateDigest, checkTimeMs);
  if (!tx || tx.verifier !== fixture.pkceVerifier) throw new Error('Restored browser_login_transaction failed PKCE decrypt');

  const rotatedBroker = new PgCredentialBroker(db, { CREDENTIAL_CUSTODY_KEYRING: `k2:${fixture.k2KeyB64},k1:${fixture.k1KeyB64}` }, () => new Date(checkTimeMs));
  const resolved = await rotatedBroker.resolve({ workspaceId: fixture.workspaceId, connectionId: fixture.activeConn.id, connectorId: 'pancake-page-token-api', resourceId: fixture.activeConn.pageId, capability: 'sync', executionMode: 'synthetic', connectionStatus: 'active' });
  if (resolved.bundle.pageAccessToken !== fixture.activePageToken || resolved.metadata.keyId !== 'k1') throw new Error('Historical k1 connector_credential failed decryption under rotated k2,k1 keyring');

  const revRow = (await db.query('SELECT state, revoked_at, ciphertext FROM connector_credential WHERE workspace_id = $1 AND connection_id = $2::uuid', [fixture.workspaceId, fixture.revokedConn.id])).rows[0];
  if (!revRow || revRow.state !== 'revoked' || !revRow.revoked_at || revRow.ciphertext !== null) throw new Error('Restored connector_credential did not preserve revoked tombstone');
  let revokedDenied = false;
  try { await rotatedBroker.resolve({ workspaceId: fixture.workspaceId, connectionId: fixture.revokedConn.id, connectorId: 'pancake-page-token-api', resourceId: fixture.revokedConn.pageId, capability: 'sync', executionMode: 'synthetic', connectionStatus: 'active' }); }
  catch (err) { revokedDenied = err?.code === 'CREDENTIAL_REVOKED'; }
  if (!revokedDenied) throw new Error('Restored revoked connector_credential did not deny resolve');

  const jobStore = new PgIntegrationSyncJobStore(db, () => new Date(checkTimeMs));
  const replayed = await jobStore.createOrReplayJob({ workspaceId: fixture.workspaceId, connectionId: fixture.activeConn.id, provider: 'pancake', connectorId: 'pancake-page-token-api', mode: 'initial', executionMode: 'synthetic', idempotencyKey: 'restore-op-idem-1', requestFingerprint: 'fp-restore-initial', requestedBy: fixture.actor.userId });
  if (!replayed.replay || replayed.job.syncJobId !== fixture.completedJobId) throw new Error('Restored integration_sync_job idempotency replay failed');
  let conflict409 = false;
  try { await jobStore.createOrReplayJob({ workspaceId: fixture.workspaceId, connectionId: fixture.activeConn.id, provider: 'pancake', connectorId: 'pancake-page-token-api', mode: 'manual', executionMode: 'synthetic', idempotencyKey: 'restore-op-idem-1', requestFingerprint: 'fp-restore-conflicting', requestedBy: fixture.actor.userId }); }
  catch (err) { conflict409 = err?.code === 'IDEMPOTENCY_CONFLICT' && err?.status === 409; }
  if (!conflict409) throw new Error('Restored integration_sync_job did not enforce 409 IDEMPOTENCY_CONFLICT');
  const recovered = await jobStore.recoverExpiredLeases(new Date(checkTimeMs));
  if (!recovered.some((j) => j.syncJobId === fixture.expiredJobId && j.state === 'RETRY_SCHEDULED' && j.errorCode === 'LEASE_EXPIRED')) throw new Error('Restored integration_sync_job failed expired-lease recovery');

  const scheduleStore = new PgIntegrationSyncScheduleStore(db, () => new Date(checkTimeMs));
  const sched = await scheduleStore.getSchedule(fixture.workspaceId, fixture.activeConn.id);
  const due = await scheduleStore.claimDueSchedules(new Date(checkTimeMs + 86_400_000), 20);
  if (!sched?.paused || sched.pauseReason !== 'RESTORE_RECOVERY_HOLD' || due.some((s) => s.connectionId === fixture.activeConn.id)) throw new Error('Restored integration_sync_schedule was not held in paused state post-restore');

  return {
    browserSessionDecrypted: true, wrongSessionKeyDenied: true, historicalK1DecryptedUnderK2K1: true,
    revokedCredentialPreserved: true, syncJobIdempotencyAndConflictPreserved: true, syncJobExpiredLeaseRecovered: true,
    syncScheduleHeldPausedPostRestore: true, plaintextAbsentFromArchive: true,
  };
}

/** Single-call helper for seeding and verifying §10 operational restore fixtures. */
export async function seedAndVerifyOperationalRestoreFixtures(db, options) {
  return verifyOperationalRestoreFixtures(db, await seedOperationalRestoreFixtures(db, options));
}

export async function runRestoreRehearsal(env = process.env) {
  const target = validateRestoreTarget(env);
  const require = createRequire(import.meta.url);
  const { PostgresService } = require('../dist/infra/postgres/postgres.service.js');
  const { Migrator, loadMigrations } = require('../dist/infra/postgres/migrator.js');
  const { PgSourceIntegrationStore } = require('../dist/infra/source-integration/pg-source-integration.store.js');
  const { PgSourceEpisodeLinkStore } = require('../dist/infra/source-continuity/pg-source-episode-link.store.js');
  const { PgSyncCheckpointStore } = require('../dist/infra/sync/pg-sync-checkpoint.store.js');
  const { admitSyncObservation } = require('../dist/application/durable-sync/admission.js');
  const { PgFabricatedDeliveryStore } = require('../dist/infra/sync/pg-fabricated-delivery.store.js');
  const { TestOnlyProviderCredentialStore } = require('../dist/application/provider-credentials/test-only-credential-store.js');
  const { decodeMetaSynthetic, META_SYNTHETIC_FIXTURE } = require('../dist/adapters/meta-synthetic/meta-page-fixture.js');
  const { installContentDigester, contentDigester } = require('../dist/ports/content-digester-runtime.js');
  const { configuredContentDigester } = require('../dist/infra/crypto/configured-content-digester.js');
  const { configuredResearchCipher } = require('../dist/infra/crypto/configured-research-cipher.js');

  // Generated rehearsal-only keys (strictly separate digest vs research encryption), never printed or committed.
  const digestKeysJson = JSON.stringify([
    { workspaceId: 'restore-synthetic', activeKid: 'rehearsal-v1', keys: [{ kid: 'rehearsal-v1', secretBase64: randomBytes(32).toString('base64') }] },
  ]);
  const encryptionKeysJson = JSON.stringify([
    { workspaceId: 'restore-synthetic', activeKid: 'rehearsal-enc-v1', keys: [{ kid: 'rehearsal-enc-v1', secretBase64: randomBytes(32).toString('base64') }] },
  ]);
  installContentDigester(configuredContentDigester({ CONTENT_DIGEST_KEYS_JSON: digestKeysJson }));
  const researchCipher = configuredResearchCipher({
    CONTENT_DIGEST_KEYS_JSON: digestKeysJson,
    RESEARCH_CAPTURE_ENCRYPTION_KEYS_JSON: encryptionKeysJson,
  });

  const token = randomUUID().replaceAll('-', '');
  const sourceName = `disposable_restore_source_${token}`;
  const restoredName = `disposable_restore_target_${token}`;
  const urlFor = (name) => { const url = new URL(target); url.pathname = `/${name}`; return url.toString(); };
  const admin = new Client({ connectionString: urlFor('postgres'), connectionTimeoutMillis: 5000 });
  const directory = await mkdtemp(join(tmpdir(), 'north-restore-'));
  const archive = join(directory, 'synthetic.dump');
  const created = [];
  const snapshotKey = randomBytes(32);
  let source;
  let restored;

  async function snapshot(db) {
    const result = {};
    for (const table of RESTORE_TABLES) {
      const rows = (await db.query(`SELECT to_jsonb(t) AS data FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
      result[table] = { count: rows.length, hmacSha256: createHmac('sha256', snapshotKey).update(JSON.stringify(rows)).digest('hex') };
    }
    return result;
  }

  function runHelper(args) {
    const result = spawnSync(process.execPath, [resolve('scripts/backup-verify.mjs'), ...args, '--execute', '--json'], {
      encoding: 'utf8', windowsHide: true, timeout: 120000,
      env: { ...env, BACKUP_VERIFY_ACK: 'I_CREATED_THIS_DISPOSABLE_DATABASE' },
    });
    // Do not echo subprocess stderr or command arguments, which may contain credentials.
    if (result.error || result.status !== 0) throw new Error(`Backup helper ${args[0]} failed`);
    return JSON.parse(result.stdout);
  }

  try {
    await admin.connect();
    for (const name of [sourceName, restoredName]) {
      if (!/^disposable_restore_(source|target)_[a-f0-9]{32}$/.test(name)) throw new Error('Invalid disposable database name');
      await admin.query(`CREATE DATABASE ${name}`);
      created.push(name);
    }
    source = new PostgresService({ connectionString: urlFor(sourceName) });
    restored = new PostgresService({ connectionString: urlFor(restoredName) });
    await new Migrator(source, loadMigrations()).up();
    await source.query("INSERT INTO workspace(id,name) VALUES ('restore-synthetic','Synthetic restore rehearsal')");
    const enrollment = randomUUID();
    await source.query('INSERT INTO integration_enrollment(id,scope,expires_at,checkpoint) VALUES($1,$2,now()+interval \'1 hour\',1)',
      [enrollment, JSON.stringify({ workspaceId: 'restore-synthetic', providerSurface: 'pancake-conversations', connectionId: 'test', accountId: 'test', pageId: 'test' })]);
    await source.query('INSERT INTO integration_receipt(id,enrollment_id,capture_id,sequence,fingerprint,metadata) VALUES($1,$2,$3,1,$4,$5)',
      [randomUUID(), enrollment, 'synthetic-capture', 'a'.repeat(64), JSON.stringify({ synthetic: true, continuity: 'UNKNOWN' })]);
    await source.query("INSERT INTO integration_audit(enrollment_id,operation) VALUES($1,'receipt')", [enrollment]);
    const ctx = { workspaceId: 'restore-synthetic', userId: 'synthetic-restore-admin', role: 'admin', isDemo: false };
    const sourceStore = new PgSourceIntegrationStore(source);
    const connection = await sourceStore.createConnection(ctx, { provider: 'meta-page', route: 'meta-page-synthetic', pageId: 'synthetic-page' });
    const observation = decodeMetaSynthetic(META_SYNTHETIC_FIXTURE);
    const accepted = await sourceStore.intake(ctx, connection.id, observation, { claimResponsibility: true });
    const second = await sourceStore.intake(ctx, connection.id, { ...observation, receiptId: 'restore-second',
      native: { ...observation.native, messageId: 'restore-second' } }, { claimResponsibility: true });
    const linkInput = { connectionId: connection.id, receiptId: second.receiptId, evidenceEnvelopeId: second.envelopeId,
      expectedVersion: 0, idempotencyKey: 'restore-context-link', action: 'link', reason: 'Fabricated restore episode context' };
    const content = JSON.stringify(linkInput);
    const authorize = async (_ctx, _id, locked) => {
      if (locked && (locked.workspaceId !== ctx.workspaceId || locked.ownerUserId !== ctx.userId)) throw new Error('Restore fixture ownership mismatch');
    };
    const association = await new PgSourceEpisodeLinkStore(source).command(ctx, accepted.leadId, linkInput, content, contentDigester(), authorize);
    const syncStore = new PgSyncCheckpointStore(source, admitSyncObservation, async () => {});
    const stream = await syncStore.createStream(ctx.workspaceId, connection.id);
    const lease = await syncStore.claimLease(ctx.workspaceId, stream.id, 'restore-worker', 5000);
    const page = { pageKey: 'restore-page', expectedCursor: null, expectedVersion: 0, nextCursor: 'opaque-restored-next', completed: false, observations: [observation] };
    await syncStore.commitPage(ctx.workspaceId, stream.id, lease.token, page);
    // Fabricated custody is regenerated in memory only; no provider credential enters the archive.
    const credentials = new TestOnlyProviderCredentialStore('test', true);
    const metadata = await credentials.configure(ctx, { workspaceId: ctx.workspaceId, connectionId: connection.id, provider: 'meta-page', accountId: 'synthetic-page', scopes: ['messages.read'] }, randomBytes(48).toString('base64'));
    const principal = await credentials.issuePrincipal(ctx, metadata.credentialId);
    const delivery = { deliveryId: 'restore-delivery', observations: [observation] };
    await new PgFabricatedDeliveryStore(source, credentials, admitSyncObservation).accept(principal, delivery);
    const researchFixture = await seedResearchCaptureFixtures(source, { digester: contentDigester(), cipher: researchCipher });
    const attentionObservation = buildAttentionRestoreObservation(decodeMetaSynthetic, META_SYNTHETIC_FIXTURE);
    const attentionAccepted = await sourceStore.intake(ctx, connection.id, attentionObservation, { claimResponsibility: true });
    const attentionFixture = await seedAttentionFixtures(source, {
      ctx, connectionId: connection.id, receiptId: attentionAccepted.receiptId, envelopeId: attentionAccepted.envelopeId, digester: contentDigester(),
    });
    const distributionFixture = await seedDistributionFixtures(source, { digester: contentDigester(), workspaceId: ctx.workspaceId });
    const credentialFixture = await seedFixtureCredentialArchive(source, urlFor(sourceName));
    const operationalFixture = await seedOperationalRestoreFixtures(source, { workspaceId: ctx.workspaceId, actor: credentialFixture.actor });
    const copilotMember = await source.query('SELECT id FROM memberships WHERE workspace_id = $1 AND status = $2 LIMIT 1', [ctx.workspaceId, 'active']);
    if (copilotMember.rows[0]?.id) {
      await source.query(`INSERT INTO copilot_thread_history (id, membership_id, created_at, updated_at, archived, head_turn, content)
        VALUES ($1, $2, now(), now(), FALSE, 1, $3::jsonb)`,
        [randomUUID(), copilotMember.rows[0].id, JSON.stringify({ title: 'Restore Rehearsal Thread', route: '/overview', turns: [{ turnNumber: 1, question: 'Synthetic restore check' }] })]);
    }

    const expected = await snapshot(source);
    const began = performance.now();
    runHelper(['backup', '--target', urlFor(sourceName), '--output', archive]);
    runHelper(['verify', '--backup', archive]);
    const archiveBytes = await readFile(archive);
    const decoded = spawnSync(env.PG_RESTORE || 'pg_restore', ['--file=-', archive], {
      windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024,
    });
    if (decoded.error || decoded.status !== 0 || !Buffer.isBuffer(decoded.stdout)) throw new Error('Synthetic archive decoding failed');
    const allSensitive = [...credentialFixture.sensitive, ...operationalFixture.sensitive];
    if (allSensitive.some(value => archiveBytes.includes(value) || decoded.stdout.includes(value))) {
      throw new Error('Unexpected plaintext credential in synthetic archive');
    }
    decoded.stdout.fill(0);
    await credentialFixture.store.revoke(credentialFixture.actor, credentialFixture.active.credentialId);
    const restoreStarted = performance.now();
    runHelper(['restore-verify', '--backup', archive, '--restore-target', urlFor(restoredName)]);
    const restoreMs = Math.round(performance.now() - restoreStarted);
    const actual = await snapshot(restored);
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('Restored table content differs');

    const replay = await new PgSourceIntegrationStore(restored).intake(ctx, connection.id, observation);
    const linkReplay = await new PgSourceEpisodeLinkStore(restored).command(ctx, accepted.leadId, linkInput, content, contentDigester(), authorize);
    if (JSON.stringify(linkReplay) !== JSON.stringify(association)) throw new Error('Restored source association replay differs');
    if (replay.disposition !== 'receipt_duplicate' || replay.leadId !== accepted.leadId ||
        JSON.stringify(actual) !== JSON.stringify(await snapshot(restored))) throw new Error('Restored source replay changed durable history');
    const restoredSync = new PgSyncCheckpointStore(restored, admitSyncObservation, async () => {});
    const replayLease = await restoredSync.claimLease(ctx.workspaceId, stream.id, 'restored-worker', 5000);
    const syncReplay = await restoredSync.commitPage(ctx.workspaceId, stream.id, replayLease.token, { ...page, expectedVersion: 1, expectedCursor: 'opaque-restored-next' });
    if (!syncReplay.replay || syncReplay.version !== 1 || syncReplay.cursor !== 'opaque-restored-next') throw Error('Restored checkpoint replay regressed');
    const deliveryReplay = await new PgFabricatedDeliveryStore(restored, credentials, admitSyncObservation).accept(principal, delivery);
    if (!deliveryReplay.duplicate) throw Error('Restored delivery replay duplicated effect');
    const afterReplay = await snapshot(restored);
    for (const table of ['lead', 'commercial_envelope', 'source_receipt', 'source_native_message', 'source_episode_link', 'sync_page_commit', 'fabricated_delivery']) {
      if (JSON.stringify(afterReplay[table]) !== JSON.stringify(actual[table])) throw Error('Restored replay changed immutable ' + table);
    }
    if (afterReplay.fabricated_delivery_attempt.count !== actual.fabricated_delivery_attempt.count + 1) throw Error('Restored delivery attempt was not auditable');
    // The restored unique delivery contract must still reject duplicate source identity.
    try {
      await restored.query('INSERT INTO integration_receipt(id,enrollment_id,capture_id,sequence,fingerprint,metadata) VALUES($1,$2,$3,2,$4,$5)',
        [randomUUID(), enrollment, 'synthetic-capture', 'b'.repeat(64), '{}']);
      throw new Error('Restored receipt uniqueness was not enforced');
    } catch (error) { if (error.code !== '23505') throw error; }

    const researchCaptureAfterRestore = await verifyRestoredResearchCapture(restored, {
      digester: contentDigester(), cipher: researchCipher, ...researchFixture,
    });
    const attentionAfterRestore = await verifyRestoredAttention(restored, {
      ctx, digester: contentDigester(), ...attentionFixture,
    });
    const distributionAfterRestore = await verifyRestoredDistribution(restored, {
      digester: contentDigester(), ...distributionFixture,
    });
    const credentialAfterRestore = await verifyFixtureCredentialArchive(restored, urlFor(restoredName), credentialFixture);
    const operationalAfterRestore = await verifyOperationalRestoreFixtures(restored, operationalFixture, { archiveBytes });

    return {
      result: 'PASS',
      syntheticOnly: true,
      sourceReplayAfterRestore: true,
      associationReplayAfterRestore: true,
      syncCheckpointReplayAfterRestore: true,
      fabricatedDeliveryReplayAfterRestore: true,
      researchCaptureAfterRestore,
      attentionAfterRestore,
      distributionAfterRestore,
      credentialAfterRestore: { ...credentialAfterRestore, plaintextAbsentFromArchive: true },
      operationalAfterRestore,
      tables: actual,
      archiveSha256: createHash('sha256').update(archiveBytes).digest('hex'),
      restoreMs,
      rehearsalMs: Math.round(performance.now() - began),
      sla: 'NOT_ESTABLISHED',
    };
  } finally {
    await source?.onModuleDestroy();
    await restored?.onModuleDestroy();
    // Only names successfully created by this invocation are eligible for cleanup.
    for (const name of created.reverse()) await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const report = await runRestoreRehearsal(process.env);
  console.log(JSON.stringify(report));
}
