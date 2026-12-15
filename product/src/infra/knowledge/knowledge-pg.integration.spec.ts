import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../domain/content-digest/content-digester';
import { KnowledgeService } from '../../application/knowledge/knowledge.service';
import type { AuthContext } from '../../ports/auth';
import { loadMigrations, Migrator } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgKnowledgeStore } from './pg-knowledge.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('KB-01 workspace-scoped knowledge PostgreSQL integration', () => {
  let db: PostgresService;
  let store: PgKnowledgeStore;
  let service: KnowledgeService;
  let nowMs = Date.parse('2026-12-06T06:00:00.000Z');

  const wsAlpha = `kb-alpha-${randomUUID()}`;
  const wsBeta = `kb-beta-${randomUUID()}`;
  const alphaAdmin: AuthContext = { workspaceId: wsAlpha, userId: 'u-alpha-admin', role: 'admin', isDemo: false };
  const alphaSales: AuthContext = { workspaceId: wsAlpha, userId: 'u-alpha-sales', role: 'sales', isDemo: false };
  const betaAdmin: AuthContext = { workspaceId: wsBeta, userId: 'u-beta-admin', role: 'admin', isDemo: false };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id, name) VALUES ($1, $1), ($2, $2)', [wsAlpha, wsBeta]);

    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsAlpha, 'kb-alpha-k1', Buffer.alloc(32, 11));
    keyring.rotate(wsBeta, 'kb-beta-k1', Buffer.alloc(32, 22));

    store = new PgKnowledgeStore(db);
    service = new KnowledgeService(
      store,
      createHmacContentDigester(keyring),
      { enabled: true, syntheticOnly: true },
      () => new Date(nowMs),
    );
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('persists immutable revisions, keyed digests, provenance, audit rows, and enforces cross-workspace denial', async () => {
    const first = await service.ingestDocument(alphaAdmin, {
      externalKey: 'kb/pg-refund',
      title: 'Chinh sach hoan hoc phi',
      content: 'Hoc vien duoc hoan hoc phi trong 7 ngay dau tien truoc ngay khai giang.',
      isSynthetic: true,
      expectedRevision: 0,
      provenance: {
        sourceKind: 'synthetic_fixture',
        sourceSystem: 'pg-test',
        sourceRef: 'seed-1',
        sourceUri: 'synthetic://pg-test/seed-1',
        capturedAt: '2026-12-06T05:00:00.000Z',
        author: 'qa',
      },
    });
    expect(first.created).toBe(true);
    expect(first.revision.revisionNumber).toBe(1);

    // Concurrent revision race on expectedRevision=1 allows exactly one winner
    const race = await Promise.allSettled([
      service.ingestDocument(alphaAdmin, {
        externalKey: 'kb/pg-refund',
        title: 'Chinh sach hoan hoc phi v2A',
        content: 'Cap nhat v2A: hoan hoc phi 14 ngay voi xac nhan bang van ban.',
        isSynthetic: true,
        expectedRevision: 1,
        provenance: {
          sourceKind: 'synthetic_fixture',
          sourceSystem: 'pg-test',
          sourceRef: 'seed-2a',
          capturedAt: '2026-12-06T05:30:00.000Z',
        },
      }),
      service.ingestDocument(alphaAdmin, {
        externalKey: 'kb/pg-refund',
        title: 'Chinh sach hoan hoc phi v2B',
        content: 'Cap nhat v2B: hoan hoc phi 14 ngay voi xac nhan bang van ban.',
        isSynthetic: true,
        expectedRevision: 1,
        provenance: {
          sourceKind: 'synthetic_fixture',
          sourceSystem: 'pg-test',
          sourceRef: 'seed-2b',
          capturedAt: '2026-12-06T05:30:00.000Z',
        },
      }),
    ]);
    expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);

    // Default ingestion is 'draft' (GR02-G-04); must be explicitly approved before search surfaces it
    expect((await service.search(alphaSales, { query: 'hoàn học phí 14 ngày' })).hits).toHaveLength(0);
    await service.approveDocument(alphaAdmin, first.document.documentId, { expectedRevision: 2 });

    // Lexical search in wsAlpha finds latest revision; wsBeta sees nothing and gets 404 on direct lookup
    const alphaHits = await service.search(alphaSales, { query: 'hoàn học phí 14 ngày' });
    expect(alphaHits.hits).toHaveLength(1);
    expect(alphaHits.hits[0].revisionNumber).toBe(2);

    // Pre-limit `isSynthetic` filter excludes synthetic docs when searching for real docs
    const realOnlyHits = await service.search(alphaSales, { query: 'hoàn học phí 14 ngày', isSynthetic: false });
    expect(realOnlyHits.hits).toHaveLength(0);

    const betaHits = await service.search(betaAdmin, { query: 'hoàn học phí 14 ngày' });
    expect(betaHits.hits).toHaveLength(0);
    await expect(service.getDocument(betaAdmin, first.document.documentId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    // Audit records exist for ingest + revision append + approval
    const audits = await db.query<{ event_type: string }>(
      `SELECT event_type FROM audit_record WHERE workspace_id = $1 AND entity_type = 'knowledge-document' AND entity_id = $2 ORDER BY timestamp ASC`,
      [wsAlpha, first.document.documentId],
    );
    expect(audits.rows.map((r) => r.event_type)).toEqual([
      'KNOWLEDGE_DOCUMENT_INGESTED',
      'KNOWLEDGE_REVISION_APPENDED',
      'KNOWLEDGE_DOCUMENT_APPROVED',
    ]);
  });

  it('enforces synthetic TTL purge, preserves immutable history, rolls back on audit failure, and blocks destructive SQL/rollback', async () => {
    const ttlDoc = await service.ingestDocument(alphaAdmin, {
      externalKey: 'kb/pg-ttl',
      title: 'Temporary Synthetic Promo',
      content: 'PromoCodeXYZ999 valid for synthetic retention test.',
      isSynthetic: true,
      approvalStatus: 'approved',
      expectedRevision: 0,
      provenance: {
        sourceKind: 'synthetic_fixture',
        sourceSystem: 'pg-test',
        sourceRef: 'ttl-1',
        capturedAt: '2026-12-06T05:00:00.000Z',
      },
      retention: { mode: 'synthetic_ttl_tombstone', ttlSeconds: 30 },
    });

    expect((await service.search(alphaSales, { query: 'PromoCodeXYZ999' })).hits).toHaveLength(1);

    // Advance clock past TTL and purge
    nowMs += 31_000;
    const purged = await service.purgeExpiredSynthetic(alphaAdmin);
    expect(purged.tombstonedDocumentIds).toContain(ttlDoc.document.documentId);
    expect(purged.physicalDeletionPerformed).toBe(false);
    expect((await service.search(alphaSales, { query: 'PromoCodeXYZ999' })).hits).toHaveLength(0);
    expect((await service.listRevisions(alphaAdmin, ttlDoc.document.documentId)).revisions).toHaveLength(1);

    // Audit failure rolls back ingestion atomically (QA-35)
    await db.query(
      `CREATE FUNCTION fail_kb_audit_test() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF NEW.entity_type = 'knowledge-document' THEN RAISE EXCEPTION 'kb audit unavailable'; END IF;
         RETURN NEW;
       END $$`,
    );
    await db.query(
      'CREATE TRIGGER fail_kb_audit_test BEFORE INSERT ON audit_record FOR EACH ROW EXECUTE FUNCTION fail_kb_audit_test()',
    );
    try {
      await expect(
        service.ingestDocument(alphaAdmin, {
          externalKey: 'kb/rollback-doc',
          title: 'Must Roll Back',
          content: 'RollbackToken777 should never persist when audit fails.',
          isSynthetic: true,
          expectedRevision: 0,
          provenance: {
            sourceKind: 'synthetic_fixture',
            sourceSystem: 'pg-test',
            sourceRef: 'rollback-1',
            capturedAt: '2026-12-06T05:00:00.000Z',
          },
        }),
      ).rejects.toThrow('kb audit unavailable');
    } finally {
      await db.query('DROP TRIGGER fail_kb_audit_test ON audit_record');
      await db.query('DROP FUNCTION fail_kb_audit_test()');
    }
    expect((await service.search(alphaAdmin, { query: 'RollbackToken777' })).hits).toHaveLength(0);

    // Append-only triggers block UPDATE/DELETE/TRUNCATE on revisions, chunks, and document deletion
    await expect(db.query('UPDATE knowledge_revision SET title = $1 WHERE workspace_id = $2', ['tampered', wsAlpha]))
      .rejects.toMatchObject({ code: '23001' });
    await expect(db.query('DELETE FROM knowledge_chunk WHERE workspace_id = $1', [wsAlpha]))
      .rejects.toMatchObject({ code: '23001' });
    await expect(db.query('DELETE FROM knowledge_document WHERE workspace_id = $1', [wsAlpha]))
      .rejects.toMatchObject({ code: '23001' });
    await expect(db.query('TRUNCATE TABLE knowledge_revision CASCADE'))
      .rejects.toMatchObject({ code: '23001' });
    await expect(db.query('TRUNCATE TABLE knowledge_document CASCADE'))
      .rejects.toMatchObject({ code: '23001' });

    // Non-empty migration downgrade fails closed
    const down = loadMigrations().find((m) => m.version === '035_workspace_knowledge')!.down;
    await expect(db.withTransaction((tx) => tx.query(down))).rejects.toThrow('cannot roll back nonempty knowledge history');
  });

  it('persists KB-02 governed real documents, approval audit, effective-window SQL search gating, and append-only revisions', async () => {
    const keyring = new InMemoryWorkspaceKeyring();
    keyring.rotate(wsAlpha, 'kb-alpha-k2', Buffer.alloc(32, 33));
    const governedService = new KnowledgeService(
      store,
      createHmacContentDigester(keyring),
      { enabled: true, syntheticOnly: true, allowRealDocuments: true },
      () => new Date(nowMs),
    );

    const effectiveFrom = new Date(nowMs + 60_000).toISOString();
    const effectiveUntil = new Date(nowMs + 180_000).toISOString();
    const draft = await governedService.ingestDocument(alphaAdmin, {
      externalKey: 'kb/pg-real-tuition',
      title: 'Official IELTS Tuition Policy',
      content: 'Official policy token RealPgTuitionToken404 applies to 2026 enrollments.',
      isSynthetic: false,
      expectedRevision: 0,
      category: 'tuition_policy',
      approvalStatus: 'draft',
      effectiveFrom,
      effectiveUntil,
      provenance: {
        sourceKind: 'workspace_authored',
        sourceSystem: 'admin-portal',
        sourceRef: 'tuition-2026-v1',
        capturedAt: '2026-12-06T05:00:00.000Z',
      },
      retention: { mode: 'retain_indefinitely' },
    });
    expect(draft.document.approvalStatus).toBe('draft');
    expect((await governedService.search(alphaSales, { query: 'RealPgTuitionToken404' })).hits).toHaveLength(0);

    const approved = await governedService.approveDocument(alphaAdmin, draft.document.documentId, {
      expectedRevision: 1,
      note: 'Finance verified',
    });
    expect(approved.transitioned).toBe(true);
    expect(approved.document.approvalStatus).toBe('approved');
    expect(approved.document.approvedBy).toBe(alphaAdmin.userId);

    // Before effectiveFrom -> excluded
    expect((await governedService.search(alphaSales, { query: 'RealPgTuitionToken404' })).hits).toHaveLength(0);
    // Inside effective window -> included
    nowMs += 120_000;
    expect((await governedService.search(alphaSales, { query: 'RealPgTuitionToken404' })).hits).toHaveLength(1);
    // After effectiveUntil -> excluded
    nowMs += 120_000;
    expect((await governedService.search(alphaSales, { query: 'RealPgTuitionToken404' })).hits).toHaveLength(0);

    // Filter by category + approvalStatus in PostgreSQL
    const filtered = await governedService.listDocuments(alphaSales, {
      category: 'tuition_policy',
      approvalStatus: 'approved',
    });
    expect(filtered.items.some((d) => d.documentId === draft.document.documentId)).toBe(true);

    // Audit row exists for KNOWLEDGE_DOCUMENT_APPROVED
    const approvalAudit = await db.query<{ event_type: string; reason: string | null }>(
      `SELECT event_type, reason FROM audit_record
        WHERE workspace_id = $1 AND entity_type = 'knowledge-document' AND entity_id = $2 AND event_type = 'KNOWLEDGE_DOCUMENT_APPROVED'`,
      [wsAlpha, draft.document.documentId],
    );
    expect(approvalAudit.rows).toEqual([{ event_type: 'KNOWLEDGE_DOCUMENT_APPROVED', reason: 'Finance verified' }]);
  });
});
