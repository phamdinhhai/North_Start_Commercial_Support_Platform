import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDENTITY_LINK_REVERSED_ALERT } from '../../domain/identity/identity-association-adr012';
import { PgNativeCrmStore } from '../crm/pg-native-crm.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgIdentityGraphStore } from './pg-identity-graph.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('PgIdentityGraphStore PostgreSQL integration (migration 051 — ADR-012)', () => {
  const wsA = `idg-a-${randomUUID()}`;
  const wsB = `idg-b-${randomUUID()}`;
  let db: PostgresService;
  let store: PgIdentityGraphStore;
  let crmStore: PgNativeCrmStore;

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace (id, name) VALUES ($1, $1), ($2, $2)', [wsA, wsB]);
    store = new PgIdentityGraphStore(db);
    crmStore = new PgNativeCrmStore(db);
  }, 60_000);

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists Organization, append-only Customer-Org role links, IdentityCandidates, reversible Links/Unlinks, DB triggers, and workspace isolation', async () => {
    const adminA = 'idg-admin-a';

    // 1. Separate Customer + Organization (never collapsed)
    const customer = await crmStore.createCustomer({
      workspaceId: wsA,
      displayName: 'Nguyễn Minh Anh',
      notes: 'Học viên lớp thiếu nhi',
      customFields: {},
      contactPoints: [
        { kind: 'phone', normalizedValue: '+84988777666', maskedValue: '+8498***666', isPrimary: true },
      ],
      actorId: adminA,
    });

    // Verify migration 051 added `is_shared_possible` defaulting to true on crm_contact_point
    const cpRow = await db.query<{ is_shared_possible: boolean }>(
      `SELECT is_shared_possible FROM crm_contact_point WHERE workspace_id = $1 AND customer_id = $2`,
      [wsA, customer.customer.id],
    );
    expect(cpRow.rows[0]?.is_shared_possible).toBe(true);

    const org = await store.createOrganization({
      workspaceId: wsA,
      displayName: 'Gia đình chị Lan (Phụ huynh)',
      organizationKind: 'household',
      notes: 'Chung số điện thoại phụ huynh cho 2 bé',
      customFields: { city: 'HN' },
      actorId: adminA,
    });
    expect(org.organizationKind).toBe('household');
    expect(await store.getOrganization(wsB, org.id)).toBeNull();
    expect(await store.listOrganizations(wsB)).toEqual([]);

    // 2. Append-only Customer <-> Organization link + unlink + DB trigger enforcement
    const orgLink1 = await store.appendCustomerOrgLink({
      workspaceId: wsA,
      organizationId: org.id,
      customerId: customer.customer.id,
      relationshipRole: 'student',
      action: 'link',
      reason: 'Confirmed student of household',
      evidenceRef: 'intake:001',
      actorId: adminA,
    });
    const orgLink2 = await store.appendCustomerOrgLink({
      workspaceId: wsA,
      organizationId: org.id,
      customerId: customer.customer.id,
      relationshipRole: 'student',
      action: 'unlink',
      reason: 'Graduated to independent account',
      evidenceRef: 'ticket:002',
      actorId: adminA,
    });
    expect(orgLink2.supersedesLinkId).toBe(orgLink1.id);
    expect(await store.listOrganizationLinks(wsA, org.id)).toHaveLength(2);
    await expect(
      db.query('DELETE FROM crm_customer_organization_link WHERE id = $1', [orgLink1.id]),
    ).rejects.toThrow(/append-only/);

    // 3. Observation-only IdentityCandidate & SHARED_GUARDIAN_PHONE dismissal
    const candidate = await store.recordCandidate({
      workspaceId: wsA,
      sourceEntityType: 'lead',
      sourceEntityId: randomUUID(),
      matchedEntityType: 'customer',
      matchedEntityId: customer.customer.id,
      matchSignal: 'phone_hmac_exact',
      windowDays: 7,
      confidence: 0.95,
      rationale: 'Same phone HMAC within 7-day Sashi repeat window',
      evidenceRefs: ['receipt:r-1'],
    });
    expect(candidate.autoMerged).toBe(false);
    expect(await store.listCandidates(wsB)).toEqual([]);

    const dismissed = await store.dismissCandidate({
      workspaceId: wsA,
      candidateId: candidate.id,
      dismissReasonCode: 'SHARED_GUARDIAN_PHONE',
      dismissNote: 'Parent inquiring for younger sibling',
      actorId: adminA,
    });
    expect(dismissed?.status).toBe('dismissed');
    expect(dismissed?.dismissReasonCode).toBe('SHARED_GUARDIAN_PHONE');

    // 4. Governed IdentityLinkRecord + append-only Unlink/Undo + NO-DELETE trigger + Reversal Alert
    const link = await store.createIdentityLink({
      workspaceId: wsA,
      linkType: 'customer_household_guardian_link',
      sourceEntityRef: `customer:${customer.customer.id}`,
      targetEntityRef: `organization:${org.id}`,
      evidenceRefs: ['receipt:r-1'],
      reason: 'Verified guardian household association',
      actorUserId: adminA,
    });
    expect(link.status).toBe('active');
    expect(link.hasDownstreamReference).toBe(false);
    expect(await store.getIdentityLink(wsB, link.id)).toBeNull();

    // Physical DELETE on crm_identity_link_record is strictly prohibited by DB trigger
    await expect(
      db.query('DELETE FROM crm_identity_link_record WHERE id = $1', [link.id]),
    ).rejects.toThrow(/never be deleted/);

    const undone = await store.unlinkIdentityLink({
      workspaceId: wsA,
      targetLinkId: link.id,
      actorUserId: adminA,
      reason: 'Reversing link after student registered own phone',
      evidenceRef: 'call:99',
      emittedAlertCode: IDENTITY_LINK_REVERSED_ALERT,
    });
    expect(undone?.link.status).toBe('unlinked');
    expect(undone?.unlinkRecord.emittedAlertCode).toBe(IDENTITY_LINK_REVERSED_ALERT);
    expect(undone?.unlinkRecord.physicalDeletionPerformed).toBe(false);

    // Physical UPDATE/DELETE on crm_identity_unlink_record is strictly prohibited by DB trigger
    await expect(
      db.query('DELETE FROM crm_identity_unlink_record WHERE id = $1', [undone!.unlinkRecord.id]),
    ).rejects.toThrow(/append-only/);
  });

  it('detects downstream organization/deal/external_identity refs and enforces atomic single-winner concurrent unlink across two PG connections (GR08-F07)', async () => {
    const adminA = 'idg-race-admin';
    const db2 = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    const store2 = new PgIdentityGraphStore(db2);

    try {
      const leadId = randomUUID();
      await db.query(
        `INSERT INTO lead (id, workspace_id, display_name, status, owner_user_id)
         VALUES ($1, $2, 'Concurrent Unlink Lead', 'New', $3)`,
        [leadId, wsA, adminA],
      );

      const customer = await crmStore.createCustomer({
        workspaceId: wsA,
        displayName: 'Trần Văn Hùng',
        notes: 'Customer for concurrent unlink race test',
        customFields: {},
        contactPoints: [
          { kind: 'phone', normalizedValue: '+84977111222', maskedValue: '+8497***222', isPrimary: true },
        ],
        actorId: adminA,
      });

      const org = await store.createOrganization({
        workspaceId: wsA,
        displayName: 'Công ty Cổ phần Alpha',
        organizationKind: 'corporate_sponsor',
        notes: null,
        customFields: {},
        actorId: adminA,
      });

      await store.appendCustomerOrgLink({
        workspaceId: wsA,
        organizationId: org.id,
        customerId: customer.customer.id,
        relationshipRole: 'employee',
        action: 'link',
        reason: 'Confirmed corporate sponsor employee',
        evidenceRef: 'contract:alpha-1',
        actorId: adminA,
      });

      // Bare org membership without deals/orders must NOT false-positive
      expect(await store.hasActiveDownstreamReferences(wsA, [`organization:${org.id}`])).toBe(false);

      // Create active IdentityLinkRecord BEFORE downstream deal exists (stored flag starts false)
      const activeLink = await store.createIdentityLink({
        workspaceId: wsA,
        linkType: 'customer_household_guardian_link',
        sourceEntityRef: `organization:${org.id}`,
        targetEntityRef: `customer:${customer.customer.id}`,
        evidenceRefs: ['contract:alpha-1'],
        reason: 'Initial verified sponsor association',
        actorUserId: adminA,
      });
      expect(activeLink.hasDownstreamReference).toBe(false);

      // Now attach a downstream crm_deal and conversation link to the customer/lead
      const deal = await crmStore.createDeal({
        workspaceId: wsA,
        leadId,
        customerId: customer.customer.id,
        productId: null,
        pipelineId: 'edu-admissions-default',
        stageKey: 'inquiry_received',
        title: 'Alpha Corporate Package',
        expectedValueMinor: 12_000_000,
        currency: 'VND',
        customFieldValues: {},
        actorId: adminA,
      });
      await crmStore.upsertLeadExtension({
        workspaceId: wsA,
        leadId,
        intakeMode: 'conversation_link',
        sourceChannel: 'pancake',
        conversationId: 'conv-alpha-race-75',
        connectionId: null,
        phoneNormalized: null,
        phoneMasked: null,
        emailNormalized: null,
        emailMasked: null,
        customFieldValues: {},
        isSynthetic: false,
        actorId: adminA,
      });

      expect(await store.hasActiveDownstreamReferences(wsA, [`organization:${org.id}`])).toBe(true);
      expect(await store.hasActiveDownstreamReferences(wsA, [`deal:${deal.id}`])).toBe(true);
      expect(await store.hasActiveDownstreamReferences(wsA, ['external_identity:conv-alpha-race-75'])).toBe(true);
      expect(await store.hasActiveDownstreamReferences(wsB, [`organization:${org.id}`])).toBe(false);

      // Race two independent PostgreSQL connections attempting to unlink the same active link simultaneously
      const [res1, res2] = await Promise.all([
        store.unlinkIdentityLink({
          workspaceId: wsA,
          targetLinkId: activeLink.id,
          actorUserId: 'manager-conn-1',
          reason: 'Concurrent reversal attempt 1',
          evidenceRef: 'ticket:race-1',
          emittedAlertCode: null,
        }),
        store2.unlinkIdentityLink({
          workspaceId: wsA,
          targetLinkId: activeLink.id,
          actorUserId: 'manager-conn-2',
          reason: 'Concurrent reversal attempt 2',
          evidenceRef: 'ticket:race-2',
          emittedAlertCode: null,
        }),
      ]);

      const winners = [res1, res2].filter((r): r is NonNullable<typeof r> => r !== null);
      const losers = [res1, res2].filter((r) => r === null);
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(1);
      expect(winners[0].link.status).toBe('unlinked');
      expect(winners[0].unlinkRecord.emittedAlertCode).toBe(IDENTITY_LINK_REVERSED_ALERT);
      expect(winners[0].unlinkRecord.physicalDeletionPerformed).toBe(false);

      // Verify exactly 1 unlink record and 1 audit record exist in PostgreSQL (zero double-unlink)
      const unlinkRows = await db.query<{ emitted_alert_code: string | null }>(
        `SELECT emitted_alert_code FROM crm_identity_unlink_record
          WHERE workspace_id = $1 AND target_link_id = $2`,
        [wsA, activeLink.id],
      );
      expect(unlinkRows.rows).toEqual([{ emitted_alert_code: IDENTITY_LINK_REVERSED_ALERT }]);

      const auditRows = await db.query<{ id: string }>(
        `SELECT id FROM audit_record
          WHERE workspace_id = $1 AND entity_id = $2 AND event_type = 'IDENTITY_LINK_UNLINKED'`,
        [wsA, activeLink.id],
      );
      expect(auditRows.rows).toHaveLength(1);
    } finally {
      await db2.onModuleDestroy();
    }
  });
});
