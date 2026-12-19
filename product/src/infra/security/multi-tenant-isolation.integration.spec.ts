import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDefaultEducationProfile } from '../../domain/crm/education-profile';
import type { LeadId } from '../../domain/lead/lead';
import { PgWorkflowAutomationStore } from '../automation/pg-workflow-automation.store';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { PgKnowledgeStore } from '../knowledge/pg-knowledge.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgRevenueContinuityStore } from '../revenue/pg-revenue-continuity.store';
import { PgDurableAgentRuntimeStore } from '../assist/pg-durable-agent-runtime.store';
import { PgCopilotThreadStore } from '../assist/pg-copilot-thread.store';
import { PgAdaptiveAcquisitionStore } from '../acquisition/pg-adaptive-acquisition.store';
import { PgAdaptiveGovernanceStore } from '../acquisition/pg-adaptive-governance.store';
import { PgCrossRouteReconcilerStore } from '../acquisition/pg-cross-route-reconciler.store';
import { PgLeadFormIntakeStore } from '../integration/pg-lead-form-intake.store';
import { PgMediaAssetStore } from '../media/pg-media-asset.store';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { AccountFirstRepository } from '../../application/integration/account-first-store';
import { PgCustomerTimelineStore } from '../crm/pg-customer-timeline.store';
import { PgDurableMemoryStore } from '../assist/pg-durable-memory.store';
import { PgWorkforceGovernanceStore } from '../assist/pg-workforce-governance.store';
import { PgAutomationDraftStore } from '../automation/pg-automation-draft.store';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import { ModelManagementService } from '../../application/assist/model-management.service';
import type { ModelManagementStore } from '../../ports/model-management-store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/**
 * Cross-workspace PostgreSQL isolation verification suite (Wave 5 GA hardening).
 * Proves Workspace B receives empty lists / null / errors when attempting to read
 * or mutate Workspace A records across Wave 3 & Wave 4 tables (Native CRM,
 * Approved Knowledge Base, Workflow Automation, and Revenue Continuity).
 */
suite('Multi-Tenant Workspace Isolation PostgreSQL integration (Wave 3 + Wave 4 stores)', () => {
  const wsA = `mt-ws-a-${randomUUID()}`;
  const wsB = `mt-ws-b-${randomUUID()}`;
  let db: PostgresService;
  let crmStore: PgNativeCrmStore;
  let knowledgeStore: PgKnowledgeStore;
  let workflowStore: PgWorkflowAutomationStore;
  let revenueStore: PgRevenueContinuityStore;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [wsA, wsB]);
    crmStore = new PgNativeCrmStore(db);
    knowledgeStore = new PgKnowledgeStore(db);
    workflowStore = new PgWorkflowAutomationStore(db);
    revenueStore = new PgRevenueContinuityStore(db);
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('blocks all cross-tenant reads and mutations across CRM, Knowledge, Automation, and Revenue stores', async () => {
    const actorA = 'admin-ws-a';
    const actorB = 'admin-ws-b';
    const nowIso = '2026-12-08T06:00:00.000Z';

    // 1. Native CRM: profile, catalog, customer, lead, deal
    const defaultsA = createDefaultEducationProfile(wsA);
    await crmStore.saveWorkspaceProfile({
      workspaceId: wsA,
      profileKey: defaultsA.profileKey,
      displayName: 'Tenant A Academy',
      operatingMode: 'native_crm',
      customFields: defaultsA.customFields,
      pipelines: defaultsA.pipelines,
      actorId: actorA,
    });
    await crmStore.seedEducationCatalog(wsA, actorA);

    const customerA = await crmStore.createCustomer({
      workspaceId: wsA,
      displayName: 'Tenant A Learner',
      notes: 'Confidential tenant A record',
      customFields: {},
      contactPoints: [
        { kind: 'phone', normalizedValue: '+84901112233', maskedValue: '+8490***233', isPrimary: true },
      ],
      actorId: actorA,
    });

    const leadAId = randomUUID() as LeadId;
    await db.query(
      `INSERT INTO lead (id, workspace_id, display_name, status, owner_user_id, created_at, updated_at)
       VALUES ($1, $2, 'Lead Tenant A', 'New', $3, $4::timestamptz, $4::timestamptz)`,
      [leadAId, wsA, actorA, nowIso],
    );

    const dealA = await crmStore.createDeal({
      workspaceId: wsA,
      leadId: leadAId,
      customerId: customerA.customer.id,
      productId: null,
      pipelineId: 'edu-admissions-default',
      stageKey: 'inquiry_received',
      title: 'Tenant A JLPT N3',
      expectedValueMinor: 6_500_000,
      currency: 'VND',
      customFieldValues: {},
      actorId: actorA,
    });
    await crmStore.linkCustomerLead({
      workspaceId: wsA,
      customerId: customerA.customer.id,
      leadId: leadAId,
      reason: 'Tenant isolation fixture association',
      evidenceRef: 'tenant-isolation-fixture',
      actorId: actorA,
    });

    expect(await crmStore.getWorkspaceProfile(wsB)).toBeNull();
    expect(await crmStore.listCatalog(wsB)).toEqual([]);
    expect(await crmStore.listCustomers(wsB)).toEqual([]);
    expect(await crmStore.getCustomerDetail(wsB, customerA.customer.id)).toBeNull();
    expect(await crmStore.listDeals(wsB, {})).toEqual([]);
    await expect(
      crmStore.moveDealStage({
        workspaceId: wsB,
        dealId: dealA.id,
        stageKey: 'enrolled_won',
        reason: 'Cross-tenant probe',
        actorId: actorB,
      }),
    ).rejects.toThrow();

    // 2. Real Knowledge Base (KB-02)
    const body = 'Tenant A private scholarship policy details.';
    const kbIngest = await knowledgeStore.ingestRevision({
      workspaceId: wsA,
      actorId: actorA,
      externalKey: 'tuition-policy-a',
      title: 'Tenant A Tuition Policy',
      content: body,
      contentDigest: {
        alg: 'HMAC-SHA256',
        kid: 'test-key-v1',
        value: 'a'.repeat(64),
      },
      isSynthetic: false,
      category: 'tuition_policy',
      approvalStatus: 'draft',
      approvedBy: null,
      approvedAt: null,
      effectiveFrom: null,
      effectiveUntil: null,
      provenance: {
        sourceKind: 'workspace_authored',
        sourceSystem: 'manual',
        sourceRef: 'doc-a',
        capturedAt: nowIso,
      },
      retention: { mode: 'retain_indefinitely' },
      chunks: [
        {
          chunkIndex: 0,
          startOffset: 0,
          endOffset: body.length,
          content: body,
          normalizedTokens: ['tenant', 'private', 'scholarship', 'policy', 'details'],
          tokenCount: 5,
        },
      ],
    });

    expect(await knowledgeStore.getDocument(wsB, kbIngest.document.documentId)).toBeNull();
    expect(await knowledgeStore.listDocuments(wsB)).toEqual([]);
    const kbCandidatesB = await knowledgeStore.loadActiveLexicalCandidates(wsB, { asOfIso: nowIso });
    expect(kbCandidatesB.candidates).toEqual([]);
    await expect(
      knowledgeStore.approveDocument({
        workspaceId: wsB,
        documentId: kbIngest.document.documentId,
        actorId: actorB,
        expectedRevision: 1,
        approvedAtIso: nowIso,
      }),
    ).rejects.toThrow();

    // 3. Workflow Automation (NCB-WF-01)
    await workflowStore.saveWorkspaceRules({
      workspaceId: wsA,
      actorId: actorA,
      killSwitchActive: true,
      rules: [
        { ruleKey: 'UNASSIGNED_LEAD_ALERT', enabled: true, thresholdMinutes: 15, severity: 'critical' },
      ],
      updatedAtIso: nowIso,
    });
    await workflowStore.recordRun({
      workspaceId: wsA,
      triggeredBy: actorA,
      dryRun: false,
      killSwitchActive: true,
      evaluatedRules: 0,
      findings: [],
      startedAtIso: nowIso,
      completedAtIso: nowIso,
    });

    const wfRulesB = await workflowStore.getWorkspaceRules(wsB);
    expect(wfRulesB.killSwitchActive).toBe(false);
    expect(wfRulesB.rules.every((r) => !r.isCustomized)).toBe(true);
    expect(await workflowStore.listRuns(wsB, 20)).toEqual([]);

    // 4. Revenue Continuity (orders, payments)
    const orderA = await revenueStore.createOrder({
      workspaceId: wsA,
      leadId: leadAId,
      dealId: dealA.id,
      customerId: customerA.customer.id,
      externalOrderRef: 'ORD-A-900',
      sourceSystem: 'native_crm',
      grossAmountMinor: 6_500_000,
      currency: 'VND',
      notes: 'Tenant A order',
      actorId: actorA,
    });

    expect(await revenueStore.getOrder(wsB, orderA.id)).toBeNull();
    expect(await revenueStore.listOrders(wsB, { leadId: leadAId })).toEqual([]);
    await expect(
      revenueStore.recordPaymentEvidence({
        workspaceId: wsB,
        orderId: orderA.id,
        entryKind: 'payment',
        amountMinor: 6_500_000,
        currency: 'VND',
        paymentMethod: 'bank_transfer',
        evidenceRef: 'cross-tenant-slip',
        occurredAt: nowIso,
        actorId: actorB,
      }),
    ).rejects.toThrow();

    // 5. W10-01 ALL 20 tenant-scoped tables from migrations 068..090:
    // 068: agent_run, agent_step, agent_action_proposal
    const membershipStore = new PgMembershipStore(db);
    const memA = await membershipStore.grant({ workspaceId: wsA, issuer: 'https://mt.invalid', subject: `adm-a-${randomUUID()}`, baseRole: 'admin' });
    const memB = await membershipStore.grant({ workspaceId: wsB, issuer: 'https://mt.invalid', subject: `adm-b-${randomUUID()}`, baseRole: 'admin' });
    const ctxA = { workspaceId: wsA, userId: memA.userId, role: 'admin' as const, isDemo: false };
    const ctxB = { workspaceId: wsB, userId: memB.userId, role: 'admin' as const, isDemo: false };
    const agentStore = new PgDurableAgentRuntimeStore(db);
    const runA = await agentStore.createRun({
      workspaceId: wsA, agentId: 'AG-06_SALES_FOLLOWUP_AGENT', agentVersion: '1.0', triggerKind: 'manual',
      generationMode: 'DETERMINISTIC_RULES', actorUserId: ctxA.userId, actorRole: 'admin',
      inputSummary: { scope: 'wsA' }, budgetTokensMax: 0, timeoutMs: 10_000,
    });
    await agentStore.appendStep({ workspaceId: wsA, runId: runA.id, stepIndex: 1, stepKind: 'tool_call', toolId: 'list_leads', status: 'completed', provenanceJson: {}, durationMs: 5 });
    const { proposal: actionPropA } = await agentStore.upsertProposal({
      workspaceId: wsA, runId: runA.id, agentId: 'AG-06_SALES_FOLLOWUP_AGENT', templateId: 'tpl-followup',
      proposalKind: 'follow_up_work_item', targetEntityType: 'lead', targetEntityId: leadAId,
      title: 'Tenant A follow-up', rationale: 'Isolated', payloadJson: {},
      idempotencyKey: `mt-prop-${randomUUID()}`, createdBy: ctxA.userId,
    });
    expect(await agentStore.listRuns(wsB, { limit: 20 })).toEqual([]);
    expect(await agentStore.getRun(wsB, runA.id)).toBeNull();
    expect(await agentStore.listProposals(wsB, { limit: 20 })).toEqual([]);
    expect(await agentStore.getProposal(wsB, actionPropA.id)).toBeNull();
    await expect(agentStore.reviewProposal({ workspaceId: wsB, proposalId: actionPropA.id, nextStatus: 'approved', expectedVersion: 1, actorUserId: ctxB.userId, reviewNote: null })).rejects.toThrow();

    // 069: integration_parent_account, integration_discovered_resource, integration_resource_binding
    const accountFirstRepo = new AccountFirstRepository(db, () => Date.parse(nowIso));
    const parentAccId = randomUUID();
    await accountFirstRepo.saveAccountWithResources({
      account: {
        id: parentAccId, workspaceId: wsA, providerFamily: 'meta-ads', connectorId: 'meta-system-user-token',
        authStrategy: 'system-user-token', principalLabel: 'Tenant A BM', lifecycleState: 'ACTIVE',
        executionMode: 'synthetic', endpointUrl: null, lastDiscoveredAt: nowIso, lastSyncedAt: null,
        lastErrorCode: null, metadata: {}, createdBy: ctxA.userId,
      },
      resources: [{
        resourceId: 'act_tenant_a_1', resourceType: 'ad_account', displayName: 'Tenant A Ad Account',
        parentOrgName: 'Tenant A BM', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', status: 'ACTIVE',
        isQueryable: true, unavailableReason: null, capabilities: ['reporting'], metadata: {},
      }],
    });
    await accountFirstRepo.saveBindings({
      workspaceId: wsA, parentAccountId: parentAccId, connectorId: 'meta-system-user-token', createdBy: ctxA.userId,
      bindings: [{ sourceConnectionId: randomUUID(), resourceId: 'act_tenant_a_1', resourceType: 'ad_account', displayName: 'Tenant A Ad Account', selectedDatasets: ['campaigns'], syncWindowDays: 30 }],
    });
    expect(await accountFirstRepo.listAccounts(wsB)).toEqual([]);
    expect(await accountFirstRepo.getAccount(wsB, parentAccId)).toBeNull();
    expect(await accountFirstRepo.getAccountResources(wsB, parentAccId)).toEqual([]);

    // 070: copilot_thread_history
    const threadStore = new PgCopilotThreadStore(db);
    const grantMemA = await threadStore.begin(ctxA);
    expect(grantMemA).toBeTruthy();
    const threadAId = randomUUID();
    const turn1 = {
      turnId: `t-${randomUUID()}`, turnNumber: 1, question: 'Tenant A question', answer: 'Tenant A answer',
      intent: 'daily_priorities' as const, sufficiencyStatus: 'SUFFICIENT', skillsUsed: [],
      traceId: null, routeProvider: 'deterministic', suggestedActions: [], citations: [], createdAt: nowIso,
    };
    expect(await threadStore.append(ctxA, grantMemA!, {
      threadId: threadAId, workspaceId: wsA, userId: ctxA.userId, ownerRole: 'admin',
      title: 'Private A', route: '/ai-center', entityType: null, entityId: null, archived: false,
      createdAt: nowIso, updatedAt: nowIso, turns: [],
    }, turn1)).toBe(true);
    expect(await threadStore.list(ctxB)).toEqual([]);
    expect(await threadStore.load(ctxB, threadAId)).toBeUndefined();
    expect(await threadStore.delete(ctxB, threadAId)).toBe(false);

    // 071 & 072: adaptive_acquisition_route, adaptive_acquisition_job, adaptive_route_receipt, adaptive_reconciled_record,
    //            media_asset_record, lead_form_schema_revision, lead_form_submission_receipt,
    //            adaptive_acquisition_grant, adaptive_kill_switch, adaptive_repair_proposal
    const govStore = new PgAdaptiveGovernanceStore(db);
    const grantA = await govStore.createGrant(ctxA, {
      provider: 'pancake', accountOrResource: 'pg-tenant-a', grantKind: 'bounded_live_qualification',
      allowedOperations: ['read'], allowedDataCategories: ['conversation_metadata'],
      dateWindowStart: '2026-12-01', dateWindowEnd: '2026-12-18',
      maxRequests: 10, maxBytes: 100_000, startsAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-31T23:59:59Z',
    });
    expect(await govStore.getGrant(ctxB, grantA.grantId)).toBeNull();
    const acqStore = new PgAdaptiveAcquisitionStore(db, () => new Date(), 8, govStore);
    await acqStore.upsertRoute(ctxA, {
      routeId: 'rt-tenant-a', provider: 'pancake', accountOrResource: 'pg-tenant-a',
      objectType: 'conversation_message', routeFamily: 'official_rest_sdk_mcp', acquisitionModes: ['backfill'],
      authorityPrecedence: 100, fieldCoverage: ['id'], allowedScope: ['messages.read'],
      credentialId: null, retentionPolicy: 'immutable', costEstimate: 'low_api_quota',
      rateLimitBehavior: 'backoff', replaySupport: 'cursor', contentPrivacyBoundary: 'full_authorized_content',
      lastSuccessAt: null, lastFailureReason: null, qualificationState: 'QUALIFIED_OFFLINE',
      freshnessTargetMinutes: 15, unavailableReason: null, connectionId: null, authorizationGrantRef: null,
    });
    const jobA = await acqStore.enqueueJob(ctxA, {
      routeId: 'rt-tenant-a', mode: 'backfill', requiredScopes: ['messages.read'],
      executionMode: 'offline_fixture', requestedBy: 'human_operator',
    });
    expect(await acqStore.listRoutes(ctxB)).toEqual([]);
    expect(await acqStore.listJobs(ctxB, 20)).toEqual([]);
    await expect(acqStore.claimLease(ctxB, jobA.job.jobId, 'w-b')).rejects.toThrow();
    await govStore.setKillSwitch(ctxA, 'pancake', true, 'Tenant A emergency stop');
    const ksB = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM adaptive_kill_switch WHERE workspace_id = $1 AND killed = true', [wsB]);
    expect(Number(ksB.rows[0]?.count ?? 0)).toBe(0);

    const recStore = new PgCrossRouteReconcilerStore(db);
    const recRes = await recStore.ingest(ctxA, {
      routeId: 'rt-tenant-a', routeFamily: 'official_rest_sdk_mcp', authorityPrecedence: 100,
      provider: 'pancake', accountOrResource: 'pg-tenant-a', objectType: 'conversation_message',
      nativeKey: 'msg-tenant-a-1', partitionDay: '2026-12-18', occurredAt: nowIso, effectiveAt: nowIso,
      sourceVersion: 'v1', lifecycleAction: 'upsert', fields: { body: 'secret-a' }, rawPayload: {},
    });
    expect(await recStore.listCanonical(ctxB, 'pancake')).toEqual([]);
    expect(await recStore.getRecord(ctxB, recRes.record.canonicalKey)).toBeNull();
    expect(await recStore.countReceipts(ctxB, recRes.record.canonicalKey)).toBe(0);

    const propA = await govStore.createRepairProposal(ctxA, {
      routeId: 'rt-tenant-a', provider: 'pancake', objectType: 'conversation_message',
      requestedScope: {}, evidenceSummary: 'Tenant A gap', riskLevel: 'low',
    });
    expect(await govStore.listRepairProposals(ctxB)).toEqual([]);
    await expect(govStore.approveRepairProposal(ctxB, propA.proposalId)).rejects.toThrow();

    const mediaStore = new PgMediaAssetStore(db);
    const mediaA = await mediaStore.registerOrFetch(ctxA, {
      domain: 'conversation_attachment', storageMode: 'temporary_cache', provider: 'pancake',
      sourceObjectRef: 'tenant-a-media-1', mimeType: 'image/png', contentBytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    await expect(mediaStore.streamAuthorized(ctxB, mediaA.assetId)).rejects.toThrow();

    const leadFormStore = new PgLeadFormIntakeStore(db);
    await leadFormStore.registerSchema(ctxA, {
      provider: 'meta-lead-ads', accountId: 'act_a', formId: 'form_a', revision: 'rev-1',
      formName: 'Tenant A Form', questions: [{ key: 'full_name', label: 'Name', canonicalField: 'full_name' }],
    });
    await leadFormStore.ingestSubmission(ctxA, {
      provider: 'meta-lead-ads', accountId: 'act_a', formId: 'form_a', submissionId: 'sub-a-1',
      submittedAt: nowIso, deliveryMode: 'polling_backfill', answers: { full_name: 'Tenant A Lead' },
    });
    const lfSchemaB = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM lead_form_schema_revision WHERE workspace_id = $1', [wsB]);
    const lfSubB = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM lead_form_submission_receipt WHERE workspace_id = $1', [wsB]);
    expect(Number(lfSchemaB.rows[0]?.count ?? 0)).toBe(0);
    expect(Number(lfSubB.rows[0]?.count ?? 0)).toBe(0);

    // 090: ai_model_connection, ai_model_definition, ai_model_assignment
    const modelMgmt = new ModelManagementService(db as unknown as ModelManagementStore);
    const connA = await modelMgmt.addConnection(ctxA, { provider: 'deterministic', displayName: 'Tenant A Det' });
    await modelMgmt.registerModel(ctxA, connA.connectionId, { modelId: 'det-v1', displayName: 'Det v1' });
    await modelMgmt.qualifyModel(ctxA, connA.connectionId, 'det-v1', { capability: 'structured_output' });
    await modelMgmt.assign(ctxA, { task: 'copilot_drafting', connectionId: connA.connectionId, modelId: 'det-v1' });
    const snapB = await modelMgmt.snapshot(ctxB);
    expect(snapB.connections).toEqual([]);
    expect(snapB.assignments).toEqual({});
    await expect(modelMgmt.registerModel(ctxB, connA.connectionId, { modelId: 'evil-m', displayName: 'Evil' })).rejects.toThrow();
    await expect(modelMgmt.assign(ctxB, { task: 'copilot_drafting', connectionId: connA.connectionId, modelId: 'det-v1' })).rejects.toThrow();
    await modelMgmt.disable(ctxB, connA.connectionId);
    expect((await modelMgmt.snapshot(ctxA)).connections.find((c) => c.connectionId === connA.connectionId)?.status).toBe('configured_untested');

    // 091..094: crm_customer_note, crm_customer_tag, ai_memory_entry, agent_schedule_state, workflow_automation_draft
    const timelineStore = new PgCustomerTimelineStore(db);
    await timelineStore.addNote(ctxA, customerA.customer.id, 'Tenant A private note');
    await timelineStore.upsertTag(ctxA, customerA.customer.id, 'vip-a', 'VIP A');
    const tlB = await timelineStore.getTimeline(ctxB, customerA.customer.id);
    expect(tlB.notes).toEqual([]);
    expect(tlB.tags).toEqual([]);

    const memStore = new PgDurableMemoryStore(db);
    const memEntryA = await memStore.upsert(ctxA, {
      tier: 'semantic', scopeKind: 'workspace', scopeId: wsA, memoryKey: 'secret_rule',
      factKind: 'verified_fact', content: 'Tenant A confidential policy',
    });
    expect(await memStore.list(ctxB)).toEqual([]);
    expect(await memStore.revoke(ctxB, memEntryA.entry.id)).toBeNull();

    const wfGovStore = new PgWorkforceGovernanceStore(db);
    await wfGovStore.upsertAgentSchedule(ctxA, 'AG-05_MARKETING_INTELLIGENCE', { paused: true, scheduleCron: '0 9 * * *' });
    expect(await wfGovStore.listAgentSchedules(wsB)).toEqual([]);
    expect(await wfGovStore.isAgentPaused(wsB, 'AG-05_MARKETING_INTELLIGENCE')).toBe(false);

    const draftStore = new PgAutomationDraftStore(db);
    const draftA = await draftStore.save(ctxA, {
      matchedRuleKey: 'UNASSIGNED_LEAD_ALERT', displayName: 'Tenant A Rule',
      thresholdMinutes: 15, severity: 'critical', prompt: 'Alert A', triggerSummary: '15m',
    }, nowIso);
    expect(await draftStore.list(wsB)).toEqual([]);
    expect(await draftStore.find(wsB, draftA.draftId)).toBeNull();

    // 096: ads_entity_metadata, pancake_webhook_binding
    const adsStore = new PgAdsReportingStore(db);
    await adsStore.upsertEntityMetadata([{
      workspaceId: wsA, provider: 'meta-ads', advertiserScope: 'act_mt_a', entityLevel: 'campaign',
      entityId: 'cmp_mt_a', nativeResourceId: 'act_mt_a/campaigns/cmp_mt_a', entityName: 'Tenant A Campaign',
      status: 'ACTIVE', objective: 'OUTCOME_LEADS', currency: 'VND', accountTimezone: 'Asia/Ho_Chi_Minh',
    }]);
    const adsMetaB = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM ads_entity_metadata WHERE workspace_id = $1', [wsB]);
    expect(Number(adsMetaB.rows[0]?.count ?? 0)).toBe(0);
    expect((await adsStore.listEntitiesPage(wsB, { entityLevel: 'campaign' })).items).toEqual([]);

    const whConnA = randomUUID();
    await db.query(
      `INSERT INTO pancake_webhook_binding (workspace_id, connection_id, page_id, callback_secret_hash, created_by)
       VALUES ($1, $2::uuid, 'pg-mt-a', 'sha256-secret-a', $3)`,
      [wsA, whConnA, ctxA.userId],
    );
    const whB = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM pancake_webhook_binding WHERE workspace_id = $1', [wsB]);
    expect(Number(whB.rows[0]?.count ?? 0)).toBe(0);
  }, 30_000);
});
