import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgLeadFormIntakeStore } from '../integration/pg-lead-form-intake.store';
import {
  PgMediaAssetError,
  PgMediaAssetStore,
  detectMimeTypeFromBytes,
  validateSsrfSafeMediaUrl,
  type SafeMediaFetcher,
} from './pg-media-asset.store';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

const FAKE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const FAKE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const FAKE_HTML_SPOOF = Buffer.from('<!doctype html><html><script>alert(1)</script></html>', 'utf8');
const FAKE_SVG_SPOOF = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>', 'utf8');

suite('Durable PostgreSQL Media Asset Service (§9) & Lead Form Intake Store (§10)', () => {
  let db: PostgresService;
  const wsA = `media-lf-a-${randomUUID()}`;
  const wsB = `media-lf-b-${randomUUID()}`;
  const adminA: AuthContext = { workspaceId: wsA, userId: 'u-admin-a', role: 'admin', isDemo: false };
  const salesA: AuthContext = { workspaceId: wsA, userId: 'u-sales-a', role: 'sales', isDemo: false };
  const adminB: AuthContext = { workspaceId: wsB, userId: 'u-admin-b', role: 'admin', isDemo: false };

  beforeAll(async () => {
    db = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    await new Migrator(db, loadMigrations()).up();
    await db.query('INSERT INTO workspace(id,name) VALUES($1,$1),($2,$2)', [wsA, wsB]);
  });

  afterAll(async () => {
    await db?.onModuleDestroy();
  });

  it('proves magic-byte verification, redirect SSRF defense, authorized restart-durable streaming, RBAC, refresh, TTL expiry & revocation (§9)', async () => {
    expect(detectMimeTypeFromBytes(FAKE_JPEG)).toBe('image/jpeg');
    expect(detectMimeTypeFromBytes(FAKE_PNG)).toBe('image/png');
    expect(detectMimeTypeFromBytes(FAKE_HTML_SPOOF)).toBe('text/html');
    expect(detectMimeTypeFromBytes(FAKE_SVG_SPOOF)).toBe('text/html');

    // SSRF & DNS-rebind blocks
    expect(() => validateSsrfSafeMediaUrl('http://content.pancake.vn/a.jpg')).toThrow(/PROTOCOL_NOT_HTTPS/);
    expect(() => validateSsrfSafeMediaUrl('https://127.0.0.1/secret.jpg')).toThrow(/SSRF_PRIVATE_HOST_BLOCKED/);
    expect(() => validateSsrfSafeMediaUrl('https://169.254.169.254/latest/meta-data')).toThrow(/SSRF_PRIVATE_HOST_BLOCKED/);
    expect(() => validateSsrfSafeMediaUrl('https://evil.example.com/a.jpg')).toThrow(/UNTRUSTED_MEDIA_HOST/);
    expect(() => validateSsrfSafeMediaUrl('https://content.pancake.vn/a.jpg', { resolvedIp: '10.0.0.5' })).toThrow(/SSRF_DNS_REBIND_PRIVATE_IP_BLOCKED/);

    let clockMs = Date.parse('2026-12-18T03:00:00.000Z');
    const now = () => new Date(clockMs);
    const store = new PgMediaAssetStore(db, now, 1024);

    // 1. Reject spoofed HTML disguised as image/jpeg via magic bytes!
    await expect(
      store.registerOrFetch(adminA, {
        domain: 'conversation_attachment',
        storageMode: 'durable_storage',
        provider: 'pancake',
        sourceObjectRef: 'msg-spoof-1',
        sourceUrl: 'https://content.pancake.vn/files/spoof.jpg?token=secret123',
        mimeType: 'image/jpeg',
        contentBytes: FAKE_HTML_SPOOF,
      }),
    ).rejects.toMatchObject({ code: 'MIME_MAGIC_BYTES_FORBIDDEN', status: 415 });

    // 2. Reject declared/detected mismatch (PNG bytes declared as image/jpeg)
    await expect(
      store.registerOrFetch(adminA, {
        domain: 'conversation_attachment',
        storageMode: 'durable_storage',
        provider: 'pancake',
        sourceObjectRef: 'msg-mismatch-1',
        mimeType: 'image/jpeg',
        contentBytes: FAKE_PNG,
      }),
    ).rejects.toMatchObject({ code: 'MIME_MAGIC_BYTES_MISMATCH', status: 415 });

    // 3. Reject SSRF redirect hop from trusted CDN to 169.254.169.254!
    const redirectAttackFetcher: SafeMediaFetcher = async () => ({
      status: 302,
      headers: { get: (n) => (n.toLowerCase() === 'location' ? 'https://169.254.169.254/latest/meta-data/' : null) },
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await expect(
      store.registerOrFetch(adminA, {
        domain: 'conversation_attachment',
        storageMode: 'durable_storage',
        provider: 'pancake',
        sourceObjectRef: 'msg-ssrf-redirect',
        sourceUrl: 'https://content.pancake.vn/redirect-me',
        fetcher: redirectAttackFetcher,
        dnsLookup: async () => [{ address: '104.21.10.20' }],
      }),
    ).rejects.toMatchObject({ code: 'SSRF_PRIVATE_HOST_BLOCKED', status: 400 });

    // 4. Reject oversized payload (> maxBytes=1024)
    await expect(
      store.registerOrFetch(adminA, {
        domain: 'conversation_attachment',
        storageMode: 'durable_storage',
        provider: 'pancake',
        sourceObjectRef: 'msg-big',
        mimeType: 'image/jpeg',
        contentBytes: Buffer.concat([FAKE_JPEG, Buffer.alloc(1200)]),
      }),
    ).rejects.toMatchObject({ code: 'MEDIA_SIZE_EXCEEDED', status: 413 });

    // 5. Valid redirect across two trusted Pancake/FB CDN hosts -> durable persistence + redaction
    let hops = 0;
    const goodFetcher: SafeMediaFetcher = async (url) => {
      hops += 1;
      if (hops === 1) {
        expect(url).toContain('content.pancake.vn');
        return {
          status: 302,
          headers: { get: (n) => (n.toLowerCase() === 'location' ? 'https://scontent.fbcdn.net/v/photo.jpg?sig=secret' : null) },
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }
      return {
        status: 200,
        headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'image/jpeg; charset=binary' : null) },
        arrayBuffer: async () => FAKE_JPEG.buffer.slice(FAKE_JPEG.byteOffset, FAKE_JPEG.byteOffset + FAKE_JPEG.byteLength),
      };
    };

    const thumb = await store.registerOrFetch(adminA, {
      domain: 'avatar',
      storageMode: 'durable_storage',
      provider: 'pancake',
      sourceObjectRef: 'cust-avatar-1',
      contentBytes: FAKE_PNG,
    });
    const asset = await store.registerOrFetch(adminA, {
      domain: 'conversation_attachment',
      storageMode: 'durable_storage',
      provider: 'pancake',
      sourceObjectRef: 'msg-photo-1',
      sourceUrl: 'https://content.pancake.vn/files/photo.jpg?access_token=abc',
      fetcher: goodFetcher,
      dnsLookup: async () => [{ address: '104.21.10.20' }],
      ownerLeadId: 'lead-owned-1',
      thumbnailAssetId: thumb.assetId,
    });
    expect(asset.state).toBe('available');
    expect(asset.detectedMimeType).toBe('image/jpeg');
    expect(asset.redactedSourceUrl).toBe('https://content.pancake.vn/files/photo.jpg?[REDACTED]');
    expect(asset.thumbnailAssetId).toBe(thumb.assetId);

    // 6. Full process restart (fresh PostgresService pool) -> bytes still streamable, workspace & Lead RBAC enforced!
    const freshDb = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      const restartedStore = new PgMediaAssetStore(freshDb, now, 1024);
      const streamed = await restartedStore.streamAuthorized(salesA, asset.assetId, { authorizedLeadIds: ['lead-owned-1'] });
      expect(streamed.bytes?.equals(FAKE_JPEG)).toBe(true);

      // Lead-scoped RBAC blocks unauthorized sales rep
      await expect(
        restartedStore.streamAuthorized(salesA, asset.assetId, { authorizedLeadIds: ['other-lead'] }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

      // Cross-workspace tenant isolation
      await expect(restartedStore.streamAuthorized(adminB, asset.assetId)).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND', status: 404 });

      // Refresh expired signed URL
      const refreshed = await restartedStore.refreshExpiredUrl(adminA, asset.assetId, 'https://content.pancake.vn/files/photo.jpg?sig=fresh2');
      expect(refreshed.redactedSourceUrl).toBe('https://content.pancake.vn/files/photo.jpg?[REDACTED]');

      // Temporary cache TTL expiry scrubs bytes & returns 410 MEDIA_EXPIRED
      const tempAsset = await restartedStore.registerOrFetch(adminA, {
        domain: 'ad_creative',
        storageMode: 'temporary_cache',
        provider: 'meta-ads',
        sourceObjectRef: 'creative-1',
        contentBytes: FAKE_PNG,
        ttlSeconds: 120,
      });
      clockMs += 180_000;
      await expect(restartedStore.streamAuthorized(adminA, tempAsset.assetId)).rejects.toBeInstanceOf(PgMediaAssetError);
      const expiredRow = (await freshDb.query<{ state: string; cached_content_b64: string | null }>(
        `SELECT state, cached_content_b64 FROM media_asset_record WHERE asset_id=$1`,
        [tempAsset.assetId],
      )).rows[0]!;
      expect(expiredRow.state).toBe('expired');
      expect(expiredRow.cached_content_b64).toBeNull();

      // Revocation permanently removes URL & bytes
      const revoked = await restartedStore.revoke(adminA, asset.assetId);
      expect(revoked.state).toBe('revoked');
      expect(revoked.revokedAt).toBeTruthy();
      await expect(restartedStore.streamAuthorized(adminA, asset.assetId)).rejects.toMatchObject({ code: 'MEDIA_REVOKED', status: 410 });
    } finally {
      await freshDb.onModuleDestroy();
    }
  });

  it('proves persistent Meta Lead Ads & TikTok Instant Forms schema revisions, idempotent webhook+backfill replay across restarts & canonical Lead seeding (§10)', async () => {
    const store = new PgLeadFormIntakeStore(db, () => new Date('2026-12-18T03:30:00.000Z'));

    await store.registerSchema(adminA, {
      provider: 'meta-lead-ads',
      accountId: 'act_1001',
      formId: 'form_ielts_2026',
      revision: 'rev-1',
      formName: 'IELTS Advisory Lead Form',
      questions: [
        { key: 'q_name', label: 'Họ và tên', canonicalField: 'full_name' },
        { key: 'q_phone', label: 'Số điện thoại', canonicalField: 'phone' },
        { key: 'q_course', label: 'Khóa quan tâm', canonicalField: 'product_interest' },
      ],
    });

    // 1. Ingest via webhook -> seeds 1 canonical Lead & preserves raw answers + exact attribution
    const first = await store.ingestSubmission(adminA, {
      provider: 'meta-lead-ads',
      accountId: 'act_1001',
      formId: 'form_ielts_2026',
      formRevision: 'rev-1',
      submissionId: 'sub_meta_001',
      submittedAt: '2026-12-18T03:25:00.000Z',
      deliveryMode: 'webhook',
      answers: { q_name: 'Nguyen Minh Chau', q_phone: '0901234567', q_course: 'IELTS 7.0', extra_q: ['Evening', 'Online'] },
      adId: 'ad_777',
      adsetId: 'adset_555',
      campaignId: 'camp_333',
    });
    expect(first.disposition).toBe('stored');
    expect(first.record.leadId).toBeTruthy();
    expect(first.record.mappedFields.full_name).toBe('Nguyen Minh Chau');
    expect(first.record.rawAnswersPreserved.extra_q).toEqual(['Evening', 'Online']);
    expect(first.record.attributionTier).toBe('exact_evidence');
    expect(first.record.platformConversionVsCrmRevenue).toBe('PLATFORM_SUBMISSION_ONLY_CRM_REVENUE_UNKNOWN');

    // 2. Restart fresh PG pool and replay same submission via polling_backfill -> idempotent, zero duplicate Lead!
    const freshDb = new PostgresService({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      const restartedStore = new PgLeadFormIntakeStore(freshDb, () => new Date('2026-12-18T03:35:00.000Z'));
      const replay = await restartedStore.ingestSubmission(adminA, {
        provider: 'meta-lead-ads',
        accountId: 'act_1001',
        formId: 'form_ielts_2026',
        submissionId: 'sub_meta_001',
        submittedAt: '2026-12-18T03:25:00.000Z',
        deliveryMode: 'polling_backfill',
        answers: { q_name: 'Nguyen Minh Chau', q_phone: '0901234567' },
      });
      expect(replay.disposition).toBe('duplicate');
      expect(replay.record.leadId).toBe(first.record.leadId);
      expect(replay.record.deliveryModesObserved).toEqual(['webhook', 'polling_backfill']);

      // 3. TikTok Instant Form with missing adId/campaignId -> UNKNOWN attribution & optional receipt-only non-commercial intake
      const tik = await restartedStore.ingestSubmission(adminA, {
        provider: 'tiktok-instant-forms',
        accountId: 'adv_999',
        formId: 'tt_form_1',
        submissionId: 'tt_sub_001',
        submittedAt: '2026-12-18T03:31:00.000Z',
        deliveryMode: 'polling_backfill',
        answers: { full_name: 'Tran Gia Huy', phone_number: '0912345678' },
        createCanonicalLead: false,
      });
      expect(tik.disposition).toBe('stored');
      expect(tik.record.leadId).toBeNull();
      expect(tik.record.intakeDecision).toBe('receipt_only_non_commercial');
      expect(tik.record.attributionTier).toBe('unknown');

      // Verify canonical `lead` table actually contains exactly 1 seeded Lead for this workspace
      const leadCount = await freshDb.query<{ c: string }>('SELECT count(*)::text AS c FROM lead WHERE workspace_id=$1', [wsA]);
      expect(Number(leadCount.rows[0]!.c)).toBe(1);
    } finally {
      await freshDb.onModuleDestroy();
    }
  });
});
