import { describe, expect, it, vi } from 'vitest';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../domain/content-digest/content-digester';
import { KnowledgeService } from '../application/knowledge/knowledge.service';
import { InMemoryKnowledgeStore } from '../infra/knowledge/in-memory-knowledge.store';
import type { AuthContext } from '../ports/auth';
import { KnowledgeController } from './knowledge.controller';

function createController(ctx: AuthContext | null, enabled = true, allowRealDocuments = false) {
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate('ws-alpha', 'kid-1', Buffer.alloc(32, 7));
  const store = new InMemoryKnowledgeStore(() => new Date('2026-12-06T04:00:00.000Z'));
  const service = new KnowledgeService(
    store,
    createHmacContentDigester(keyring),
    { enabled, syntheticOnly: true, ...(allowRealDocuments ? { allowRealDocuments: true } : {}) },
    () => new Date('2026-12-06T04:00:00.000Z'),
  );
  return {
    controller: new KnowledgeController({ resolve: () => ctx }, service),
    service,
  };
}

const admin: AuthContext = { workspaceId: 'ws-alpha', userId: 'u-admin', role: 'admin', isDemo: false };

describe('KB-01 KnowledgeController HTTP boundary', () => {
  it('returns 404 when disabled and 401 when unauthenticated', async () => {
    const disabled = createController(admin, false);
    await expect(disabled.controller.list({}, {})).rejects.toMatchObject({ status: 404, response: { code: 'KNOWLEDGE_DISABLED' } });

    const anon = createController(null, true);
    await expect(anon.controller.list({}, {})).rejects.toMatchObject({ status: 401, response: { code: 'UNAUTHORIZED' } });
  });

  it('rejects unknown/forged query params (e.g. workspaceId) and malformed bodies', async () => {
    const { controller } = createController(admin, true);
    await expect(controller.list({}, { workspaceId: 'ws-foreign' })).rejects.toMatchObject({ status: 400, response: { code: 'INPUT_INVALID' } });
    await expect(controller.search({}, { q: 'refund', workspaceId: 'ws-foreign' })).rejects.toMatchObject({ status: 400, response: { code: 'INPUT_INVALID' } });
    await expect(controller.search({}, {})).rejects.toMatchObject({ status: 400, response: { code: 'INPUT_INVALID' } });
    await expect(controller.purgeExpired({}, { asOf: '2099-01-01T00:00:00Z' })).rejects.toMatchObject({ status: 400, response: { code: 'INPUT_INVALID' } });
  });

  it('masks unexpected internal errors as 503 KNOWLEDGE_UNAVAILABLE', async () => {
    const failingService = {
      listDocuments: vi.fn().mockRejectedValue(new Error('raw database secret connection string')),
    } as unknown as KnowledgeService;
    const controller = new KnowledgeController({ resolve: () => admin }, failingService);
    await expect(controller.list({}, {})).rejects.toMatchObject({ status: 503, response: { code: 'KNOWLEDGE_UNAVAILABLE' } });
  });

  it('executes authorized synthetic ingest, list, revision inspection, search, and tombstone end-to-end', async () => {
    const { controller } = createController(admin, true);
    const ingested = await controller.ingest({}, {
      externalKey: 'kb/http-fixture',
      title: 'Synthetic Tuition FAQ',
      content: 'Synthetic FAQ explaining tuition installment schedules for English courses.',
      isSynthetic: true,
      expectedRevision: 0,
      provenance: {
        sourceKind: 'synthetic_fixture',
        sourceSystem: 'http-test',
        sourceRef: 'faq-1',
        capturedAt: '2026-12-06T03:00:00.000Z',
      },
    });
    expect(ingested.created).toBe(true);
    // GR02-G-04: Default ingestion is 'draft' and hidden from search until explicitly approved
    expect(ingested.document.approvalStatus).toBe('draft');
    expect((await controller.search({}, { q: 'installment schedules', limit: '5' })).hits).toHaveLength(0);
    await controller.approve({}, ingested.document.documentId, { expectedRevision: 1 });

    const listed = await controller.list({}, { status: 'active', limit: '10' });
    expect(listed.items).toHaveLength(1);

    const searched = await controller.search({}, { q: 'installment schedules', limit: '5' });
    expect(searched.hits).toHaveLength(1);
    expect(searched.hits[0].documentId).toBe(ingested.document.documentId);

    const revisions = await controller.revisions({}, ingested.document.documentId);
    expect(revisions.revisions).toHaveLength(1);

    const tombstoned = await controller.tombstone({}, ingested.document.documentId, { reason: 'cleanup fixture' });
    expect(tombstoned.document.status).toBe('tombstoned');
    expect((await controller.search({}, { q: 'installment schedules' })).hits).toHaveLength(0);
  });

  it('supports KB-02 real document draft ingest, category/approvalStatus list filters, and POST /documents/:id/approve', async () => {
    const { controller } = createController(admin, true, true);
    const created = await controller.ingest({}, {
      externalKey: 'kb/real-tuition-guide',
      title: 'Tuition Policy 2026',
      content: 'Official tuition policy covers installment plan TuitionRealToken88.',
      isSynthetic: false,
      expectedRevision: 0,
      category: 'tuition_policy',
      approvalStatus: 'draft',
      effectiveFrom: '2026-12-06T00:00:00.000Z',
      effectiveUntil: '2026-12-31T00:00:00.000Z',
      provenance: {
        sourceKind: 'workspace_authored',
        sourceSystem: 'admin-portal',
        sourceRef: 'policy-2026',
        capturedAt: '2026-12-06T03:00:00.000Z',
      },
    });
    expect(created.document.approvalStatus).toBe('draft');
    expect(created.document.category).toBe('tuition_policy');

    // Draft hidden from search, visible when filtering by approvalStatus=draft
    expect((await controller.search({}, { q: 'TuitionRealToken88' })).hits).toHaveLength(0);
    const drafts = await controller.list({}, { category: 'tuition_policy', approvalStatus: 'draft' });
    expect(drafts.items).toHaveLength(1);

    // Approve via HTTP endpoint -> now visible in grounded search
    const approved = await controller.approve({}, created.document.documentId, {
      expectedRevision: 1,
      note: 'Approved by ops admin',
    });
    expect(approved.transitioned).toBe(true);
    expect(approved.document.approvalStatus).toBe('approved');
    expect(approved.document.approvedBy).toBe(admin.userId);
    expect((await controller.search({}, { q: 'TuitionRealToken88' })).hits).toHaveLength(1);

    // Reject unknown query param on list
    await expect(controller.list({}, { approvalStatus: 'invalid_state' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'INPUT_INVALID' },
    });
  });
});
