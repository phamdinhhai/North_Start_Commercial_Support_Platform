import { describe, expect, it } from 'vitest';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import { InMemoryKnowledgeStore } from '../../infra/knowledge/in-memory-knowledge.store';
import type { AuthContext } from '../../ports/auth';
import { KnowledgeService } from './knowledge.service';

function makeFixture(overrides: Record<string, unknown> = {}) {
  return {
    externalKey: 'kb/ielts-refund-policy',
    title: 'IELTS Refund Policy (Synthetic)',
    content: 'Synthetic fixture: students may request a full tuition refund within 7 days before class start.',
    isSynthetic: true,
    provenance: {
      sourceKind: 'synthetic_fixture',
      sourceSystem: 'kb-seed',
      sourceRef: 'synthetic://refund-v1',
      sourceUri: 'synthetic://kb/refund-v1',
      capturedAt: '2026-12-06T01:00:00.000Z',
      author: 'ops-seed',
    },
    ...overrides,
  };
}

function setup(options?: {
  enabled?: boolean;
  syntheticOnly?: boolean;
  allowRealDocuments?: boolean;
  nowMs?: number;
}) {
  let currentMs = options?.nowMs ?? Date.parse('2026-12-06T02:00:00.000Z');
  const clock = () => new Date(currentMs);
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate('ws-alpha', 'kid-alpha-1', Buffer.alloc(32, 1));
  keyring.rotate('ws-beta', 'kid-beta-1', Buffer.alloc(32, 2));
  const digester = createHmacContentDigester(keyring);
  const store = new InMemoryKnowledgeStore(clock);
  const service = new KnowledgeService(
    store,
    digester,
    {
      enabled: options?.enabled ?? true,
      syntheticOnly: options?.syntheticOnly ?? true,
      ...(options?.allowRealDocuments !== undefined ? { allowRealDocuments: options.allowRealDocuments } : {}),
    },
    clock,
  );
  return {
    store,
    service,
    advanceSeconds(seconds: number) {
      currentMs += seconds * 1000;
    },
  };
}

const alphaAdmin: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-alpha-admin', role: 'admin', isDemo: false };
const alphaManager: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-alpha-mgr', role: 'manager', isDemo: false };
const alphaSales: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-alpha-sales', role: 'sales', isDemo: false };
const alphaViewer: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-alpha-viewer', role: 'viewer', isDemo: false };
const betaAdmin: AuthContext = { workspaceId: 'ws-beta', userId: 'u-beta-admin', role: 'admin', isDemo: false };
const demoViewer: AuthContext = { workspaceId: 'demo:sandbox', userId: 'demo:sandbox:viewer', role: 'viewer', isDemo: true };

describe('KB-01 KnowledgeService — RBAC, revisions, provenance, lexical search, cross-workspace isolation, retention', () => {
  it('stays disabled by default (fail-closed 404 KNOWLEDGE_DISABLED)', async () => {
    const { service } = setup({ enabled: false });
    await expect(service.listDocuments(alphaAdmin)).rejects.toMatchObject({ code: 'KNOWLEDGE_DISABLED', status: 404 });
    await expect(service.search(alphaAdmin, { query: 'refund' })).rejects.toMatchObject({ code: 'KNOWLEDGE_DISABLED', status: 404 });
    await expect(service.ingestDocument(alphaAdmin, makeFixture())).rejects.toMatchObject({ code: 'KNOWLEDGE_DISABLED', status: 404 });
  });

  it('enforces ADR-006 RBAC and denies unauthenticated and demo contexts', async () => {
    const { service } = setup();
    await expect(service.listDocuments(null)).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 401 });
    await expect(service.listDocuments(demoViewer)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Sales and viewer cannot ingest
    await expect(service.ingestDocument(alphaSales, makeFixture())).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.ingestDocument(alphaViewer, makeFixture())).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Manager can ingest (defaults to 'draft' per GR02-G-04), but only admin can tombstone or purge
    const ingested = await service.ingestDocument(alphaManager, makeFixture());
    expect(ingested.created).toBe(true);
    expect(ingested.document.approvalStatus).toBe('draft');
    expect((await service.search(alphaViewer, { query: 'tuition refund' })).hits).toHaveLength(0);
    await service.approveDocument(alphaManager, ingested.document.documentId, { expectedRevision: 1 });
    await expect(service.tombstoneDocument(alphaManager, ingested.document.documentId, { reason: 'cleanup' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.tombstoneDocument(alphaSales, ingested.document.documentId, { reason: 'cleanup' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(service.purgeExpiredSynthetic(alphaManager)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Sales and viewer in same workspace CAN read and search
    const found = await service.search(alphaViewer, { query: 'tuition refund' });
    expect(found.hits).toHaveLength(1);
    expect(found.hits[0].documentId).toBe(ingested.document.documentId);
    expect(found.retrievalMode).toBe('deterministic-lexical-v1');
    expect(found.completeness).toBe('UNKNOWN');
  });

  it('appends immutable revisions with supersedes pointer, keyed workspace digest, and provenance', async () => {
    const { service, store } = setup();
    const rev1 = await service.ingestDocument(alphaAdmin, makeFixture({ expectedRevision: 0 }));
    expect(rev1.created).toBe(true);
    expect(rev1.revision.revisionNumber).toBe(1);
    expect(rev1.revision.supersedesRevisionId).toBeNull();
    expect(rev1.revision.contentDigest.alg).toBe('HMAC-SHA256');
    expect(rev1.revision.contentDigest.kid).toBe('kid-alpha-1');

    // Optimistic concurrency conflict fails closed with 409
    await expect(service.ingestDocument(alphaAdmin, makeFixture({ expectedRevision: 0 })))
      .rejects.toMatchObject({ code: 'REVISION_CONFLICT', status: 409 });

    const rev2 = await service.ingestDocument(
      alphaAdmin,
      makeFixture({
        expectedRevision: 1,
        title: 'IELTS Refund Policy v2 (Synthetic)',
        content: 'Synthetic fixture updated: refunds require written confirmation within 14 days.',
        provenance: {
          sourceKind: 'synthetic_fixture',
          sourceSystem: 'kb-seed',
          sourceRef: 'synthetic://refund-v2',
          capturedAt: '2026-12-06T03:00:00.000Z',
        },
      }),
    );
    expect(rev2.created).toBe(false);
    expect(rev2.document.documentId).toBe(rev1.document.documentId);
    expect(rev2.revision.revisionNumber).toBe(2);
    expect(rev2.revision.supersedesRevisionId).toBe(rev1.revision.revisionId);
    expect(rev2.revision.contentDigest.value).not.toBe(rev1.revision.contentDigest.value);

    // Full immutable revision history is preserved
    const history = await service.listRevisions(alphaSales, rev1.document.documentId);
    expect(history.revisions.map((r) => r.revisionNumber)).toEqual([2, 1]);
    expect(history.revisions[1].provenance.sourceRef).toBe('synthetic://refund-v1');
    expect(history.revisions[0].provenance.sourceRef).toBe('synthetic://refund-v2');

    // Lexical search searches ONLY the latest active approved revision (rev2 mentions "written confirmation", not "tuition")
    expect((await service.search(alphaSales, { query: '14 days confirmation' })).hits).toHaveLength(0);
    await service.approveDocument(alphaAdmin, rev2.document.documentId, { expectedRevision: 2 });
    expect((await service.search(alphaSales, { query: '14 days confirmation' })).hits).toHaveLength(1);
    expect((await service.search(alphaSales, { query: 'tuition' })).hits).toHaveLength(0);

    // Audit records exist for ingest, revision append, and explicit approval
    const audits = store.listAuditForWorkspace('ws-alpha');
    expect(audits.map((a) => a.eventType)).toEqual([
      'KNOWLEDGE_DOCUMENT_INGESTED',
      'KNOWLEDGE_REVISION_APPENDED',
      'KNOWLEDGE_DOCUMENT_APPROVED',
    ]);
  });

  it('denies cross-workspace read, revision listing, search, and tombstone without leaking existence', async () => {
    const { service } = setup();
    const alphaDoc = await service.ingestDocument(alphaAdmin, makeFixture());
    const betaDoc = await service.ingestDocument(betaAdmin, makeFixture());

    // Identical content produces distinct keyed HMAC digests across workspaces (ADR-009)
    expect(alphaDoc.revision.contentDigest.value).not.toBe(betaDoc.revision.contentDigest.value);

    // Beta cannot read, inspect revisions, or tombstone Alpha's document (404, no existence oracle)
    await expect(service.getDocument(betaAdmin, alphaDoc.document.documentId))
      .rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(service.listRevisions(betaAdmin, alphaDoc.document.documentId))
      .rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(service.tombstoneDocument(betaAdmin, alphaDoc.document.documentId, { reason: 'cross-tenant probe' }))
      .rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

    // Search in ws-beta never returns ws-alpha documents
    await service.ingestDocument(
      alphaAdmin,
      makeFixture({ externalKey: 'kb/alpha-secret', content: 'AlphaUniqueToken998877 for workspace alpha only.' }),
    );
    const betaSearch = await service.search(betaAdmin, { query: 'AlphaUniqueToken998877' });
    expect(betaSearch.hits).toHaveLength(0);
  });

  it('enforces synthetic-only gate, tombstone history preservation, and synthetic TTL expiry purge', async () => {
    const { service, store, advanceSeconds } = setup({ syntheticOnly: true });

    // Non-synthetic blocked in syntheticOnly mode
    await expect(service.ingestDocument(alphaAdmin, makeFixture({ isSynthetic: false })))
      .rejects.toMatchObject({ code: 'SYNTHETIC_ONLY_REQUIRED', status: 422 });
    await expect(
      service.ingestDocument(
        alphaAdmin,
        makeFixture({
          provenance: {
            sourceKind: 'playbook',
            sourceSystem: 'manual',
            sourceRef: 'doc-1',
            capturedAt: '2026-12-06T01:00:00.000Z',
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'SYNTHETIC_ONLY_REQUIRED', status: 422 });

    // Synthetic TTL document expires cleanly and is excluded from search before and after explicit purge
    const expiring = await service.ingestDocument(
      alphaAdmin,
      makeFixture({
        externalKey: 'kb/expiring-fixture',
        content: 'EphemeralCouponCode42 valid only in synthetic TTL fixture.',
        approvalStatus: 'approved',
        retention: { mode: 'synthetic_ttl_tombstone', ttlSeconds: 60 },
      }),
    );
    expect((await service.search(alphaViewer, { query: 'EphemeralCouponCode42' })).hits).toHaveLength(1);

    advanceSeconds(61);
    // Already invisible to search once expired
    expect((await service.search(alphaViewer, { query: 'EphemeralCouponCode42' })).hits).toHaveLength(0);

    const purged = await service.purgeExpiredSynthetic(alphaAdmin);
    expect(purged.tombstonedCount).toBe(1);
    expect(purged.tombstonedDocumentIds).toEqual([expiring.document.documentId]);
    expect(purged.physicalDeletionPerformed).toBe(false);

    // Immutable revision history remains inspectable after tombstone
    const history = await service.listRevisions(alphaAdmin, expiring.document.documentId);
    expect(history.revisions).toHaveLength(1);
    const doc = await service.getDocument(alphaAdmin, expiring.document.documentId);
    expect(doc.status).toBe('tombstoned');

    // Manual tombstone also preserves history and blocks future revisions
    const manual = await service.ingestDocument(alphaAdmin, makeFixture({ externalKey: 'kb/manual-tombstone' }));
    const tombstoned = await service.tombstoneDocument(alphaAdmin, manual.document.documentId, {
      reason: 'superseded synthetic fixture',
      expectedRevision: 1,
    });
    expect(tombstoned.disposition).toBe('TOMBSTONED_HISTORY_RETAINED');
    expect(tombstoned.physicalDeletionPerformed).toBe(false);
    await expect(service.ingestDocument(alphaAdmin, makeFixture({ externalKey: 'kb/manual-tombstone', expectedRevision: 1 })))
      .rejects.toMatchObject({ code: 'REVISION_CONFLICT', status: 409 });

    expect(store.listAuditForWorkspace('ws-alpha').some((a) => a.eventType === 'KNOWLEDGE_DOCUMENT_TOMBSTONED')).toBe(true);
    expect(store.listAuditForWorkspace('ws-alpha').some((a) => a.eventType === 'KNOWLEDGE_SYNTHETIC_TTL_TOMBSTONED')).toBe(true);
  });

  it('blocks deletion/TTL policy on non-synthetic documents even when syntheticOnly is false', async () => {
    const { service } = setup({ syntheticOnly: false });
    await expect(
      service.ingestDocument(
        alphaAdmin,
        makeFixture({
          isSynthetic: false,
          provenance: {
            sourceKind: 'policy_doc',
            sourceSystem: 'internal-wiki',
            sourceRef: 'policy-1',
            capturedAt: '2026-12-06T01:00:00.000Z',
          },
          retention: { mode: 'synthetic_ttl_tombstone', ttlSeconds: 60 },
        }),
      ),
    ).rejects.toMatchObject({ code: 'DELETION_POLICY_BLOCKED', status: 422 });

    const realDoc = await service.ingestDocument(
      alphaAdmin,
      makeFixture({
        externalKey: 'kb/real-policy',
        isSynthetic: false,
        provenance: {
          sourceKind: 'policy_doc',
          sourceSystem: 'internal-wiki',
          sourceRef: 'policy-1',
          capturedAt: '2026-12-06T01:00:00.000Z',
        },
      }),
    );

    await expect(service.tombstoneDocument(alphaAdmin, realDoc.document.documentId, { reason: 'attempted delete' }))
      .rejects.toMatchObject({ code: 'DELETION_POLICY_BLOCKED', status: 422 });
  });

  it('enables KB-02 governed real business documents with approval lifecycle, effective window, and category/status filtering', async () => {
    const { service, store, advanceSeconds } = setup({
      syntheticOnly: true,
      allowRealDocuments: true,
      nowMs: Date.parse('2026-12-06T10:00:00.000Z'),
    });

    // Real docs still reject synthetic_ttl_tombstone and synthetic_fixture provenance
    await expect(
      service.ingestDocument(alphaAdmin, {
        externalKey: 'kb/real-ttl-blocked',
        title: 'Invalid TTL Real Doc',
        content: 'Real tuition policy cannot use synthetic TTL.',
        isSynthetic: false,
        category: 'tuition_policy',
        provenance: {
          sourceKind: 'workspace_authored',
          sourceSystem: 'ops-console',
          sourceRef: 'tuition-2026',
          capturedAt: '2026-12-06T09:00:00.000Z',
        },
        retention: { mode: 'synthetic_ttl_tombstone', ttlSeconds: 300 },
      }),
    ).rejects.toMatchObject({ code: 'DELETION_POLICY_BLOCKED', status: 422 });

    await expect(
      service.ingestDocument(alphaAdmin, {
        externalKey: 'kb/real-bad-source',
        title: 'Bad Provenance Real Doc',
        content: 'Real document cannot claim synthetic_fixture sourceKind.',
        isSynthetic: false,
        provenance: {
          sourceKind: 'synthetic_fixture',
          sourceSystem: 'ops-console',
          sourceRef: 'bad-1',
          capturedAt: '2026-12-06T09:00:00.000Z',
        },
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    // Invalid effective window (effectiveUntil <= effectiveFrom) rejected
    await expect(
      service.ingestDocument(alphaAdmin, {
        externalKey: 'kb/real-bad-window',
        title: 'Bad Window',
        content: 'Window end must be after start.',
        isSynthetic: false,
        category: 'course_catalog',
        effectiveFrom: '2026-12-10T00:00:00.000Z',
        effectiveUntil: '2026-12-09T00:00:00.000Z',
        provenance: {
          sourceKind: 'approved_manual',
          sourceSystem: 'handbook',
          sourceRef: 'cat-1',
          capturedAt: '2026-12-06T09:00:00.000Z',
        },
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    // Ingest draft real document with workspace_authored + retain_indefinitely + future effective window
    const draft = await service.ingestDocument(alphaManager, {
      externalKey: 'kb/real-ielts-catalog',
      title: 'IELTS 2026 Course Catalog',
      content: 'IELTS Intensive Cohort AlphaUniqueCatalogToken starts January with 12-week coaching.',
      isSynthetic: false,
      category: 'course_catalog',
      approvalStatus: 'draft',
      effectiveFrom: '2026-12-06T11:00:00.000Z',
      effectiveUntil: '2026-12-06T13:00:00.000Z',
      provenance: {
        sourceKind: 'workspace_authored',
        sourceSystem: 'ops-console',
        sourceRef: 'catalog-2026-v1',
        capturedAt: '2026-12-06T09:30:00.000Z',
      },
      retention: { mode: 'retain_indefinitely' },
    });
    expect(draft.document.category).toBe('course_catalog');
    expect(draft.document.approvalStatus).toBe('draft');
    expect(draft.document.approvedBy).toBeNull();
    expect(draft.document.approvedAt).toBeNull();

    // Draft is excluded from grounded search
    expect((await service.search(alphaSales, { query: 'AlphaUniqueCatalogToken' })).hits).toHaveLength(0);

    // Sales and viewer cannot approve (403); stale expectedRevision fails (409)
    await expect(
      service.approveDocument(alphaSales, draft.document.documentId, { expectedRevision: 1 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      service.approveDocument(alphaViewer, draft.document.documentId, { expectedRevision: 1 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(
      service.approveDocument(alphaAdmin, draft.document.documentId, { expectedRevision: 2 }),
    ).rejects.toMatchObject({ code: 'REVISION_CONFLICT', status: 409 });

    // Manager approves draft -> records approvedBy/approvedAt + append-only audit entry
    const approved = await service.approveDocument(alphaManager, draft.document.documentId, {
      expectedRevision: 1,
      note: 'Reviewed against 2026 academic schedule',
    });
    expect(approved.transitioned).toBe(true);
    expect(approved.document.approvalStatus).toBe('approved');
    expect(approved.document.approvedBy).toBe(alphaManager.userId);
    expect(approved.document.approvedAt).toBe('2026-12-06T10:00:00.000Z');
    expect(
      store.listAuditForWorkspace('ws-alpha').some(
        (a) => a.eventType === 'KNOWLEDGE_DOCUMENT_APPROVED' && a.reason === 'Reviewed against 2026 academic schedule',
      ),
    ).toBe(true);

    // Still excluded before effectiveFrom (10:00 < 11:00)
    expect((await service.search(alphaSales, { query: 'AlphaUniqueCatalogToken' })).hits).toHaveLength(0);

    // Advance into effective window (11:30) -> visible to search!
    advanceSeconds(90 * 60);
    const activeHits = await service.search(alphaSales, { query: 'AlphaUniqueCatalogToken' });
    expect(activeHits.hits).toHaveLength(1);
    expect(activeHits.hits[0].documentId).toBe(draft.document.documentId);

    // Advance past effectiveUntil (13:30) -> excluded from search!
    advanceSeconds(120 * 60);
    expect((await service.search(alphaSales, { query: 'AlphaUniqueCatalogToken' })).hits).toHaveLength(0);

    // Category and approvalStatus filtering on listDocuments
    await service.ingestDocument(alphaAdmin, {
      externalKey: 'kb/real-sales-sop',
      title: 'Sales Discovery SOP',
      content: 'Use structured qualification checklist before handoff.',
      isSynthetic: false,
      category: 'sop',
      approvalStatus: 'draft',
      provenance: {
        sourceKind: 'approved_manual',
        sourceSystem: 'sop-repo',
        sourceRef: 'sop-1',
        capturedAt: '2026-12-06T09:00:00.000Z',
      },
    });
    const catalogApproved = await service.listDocuments(alphaSales, {
      category: 'course_catalog',
      approvalStatus: 'approved',
    });
    expect(catalogApproved.items.map((d) => d.externalKey)).toEqual(['kb/real-ielts-catalog']);
    const draftSops = await service.listDocuments(alphaSales, {
      category: 'sop',
      approvalStatus: 'draft',
    });
    expect(draftSops.items.map((d) => d.externalKey)).toEqual(['kb/real-sales-sop']);
  });
});
