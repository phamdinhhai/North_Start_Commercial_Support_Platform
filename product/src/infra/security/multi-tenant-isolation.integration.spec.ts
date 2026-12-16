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
  });
});
