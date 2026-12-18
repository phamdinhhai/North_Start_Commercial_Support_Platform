import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyReply } from 'fastify';
import { PostgresService } from '../postgres/postgres.service';
import { Migrator, loadMigrations } from '../postgres/migrator';
import type { AuthContext } from '../../ports/auth';
import { MediaAssetController } from '../../api/media-asset.controller';
import {
  createPinnedIpMediaFetcher,
  fetchMediaWithRedirectGuard,
  isPrivateOrReservedIp,
  PgMediaAssetStore,
} from './pg-media-asset.store';
import { PgSourceIntegrationStore } from '../source-integration/pg-source-integration.store';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const describeIfPg = DATABASE_URL ? describe : describe.skip;

/** Builds a real valid multi-object readable PDF (> 550 bytes) with /Catalog, /Pages, /Page, /Font, /Contents, xref, trailer. */
function buildReadablePdfBytes(text: string): Buffer {
  const stream = `BT /F1 12 Tf 40 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += o;
  }
  const xrefPos = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body, 'utf8');
}

/** Builds a minimal valid MP4 container (ftypisom + moov/mvhd + mdat) for magic-byte & Range seek verification. */
function buildMinimalMp4Bytes(): Buffer {
  const ftyp = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32]);
  const moov = Buffer.alloc(32);
  moov.writeUInt32BE(32, 0);
  moov.write('moov', 4, 'ascii');
  moov.writeUInt32BE(24, 8);
  moov.write('mvhd', 12, 'ascii');
  const mdat = Buffer.alloc(128, 0x41);
  mdat.writeUInt32BE(128, 0);
  mdat.write('mdat', 4, 'ascii');
  return Buffer.concat([ftyp, moov, mdat]);
}

function makeFakeReply() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let payload: unknown = null;
  const reply = {
    code(c: number) { statusCode = c; return reply; },
    header(k: string, v: string) { headers[k.toLowerCase()] = v; return reply; },
    send(body: unknown) { payload = body; return reply; },
  };
  return { reply: reply as unknown as FastifyReply, read: () => ({ statusCode, headers, payload }) };
}

describeIfPg('B.4 Media Server-Side RBAC, Pinned-IP Transport, HTTP Range & Upstream Refresh (PG16)', () => {
  let db: PostgresService;
  let store: PgMediaAssetStore;
  let sourceStore: PgSourceIntegrationStore;
  let server: http.Server;
  let baseUrl = '';
  let nowDate = new Date('2026-12-18T08:00:00.000Z');
  const wsA = `ws-media-rbac-a-${randomUUID().slice(0, 8)}`;
  const wsB = `ws-media-rbac-b-${randomUUID().slice(0, 8)}`;
  const pdfBytes = buildReadablePdfBytes('North Start Course Brochure 2026');
  const mp4Bytes = buildMinimalMp4Bytes();
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=', 'base64');

  beforeAll(async () => {
    db = new PostgresService({ connectionString: DATABASE_URL! });
    await new Migrator(db, loadMigrations()).up();
    await db.query(`INSERT INTO workspace (id, name, created_at) VALUES ($1,'WS Media A',now()),($2,'WS Media B',now()) ON CONFLICT (id) DO NOTHING`, [wsA, wsB]);
    store = new PgMediaAssetStore(db, () => nowDate, 1024 * 1024);
    sourceStore = new PgSourceIntegrationStore(db);

    server = http.createServer((req, res) => {
      if (req.url === '/brochure.pdf') {
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': String(pdfBytes.byteLength) });
        res.end(pdfBytes);
        return;
      }
      if (req.url === '/clip.mp4') {
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(mp4Bytes.byteLength) });
        res.end(mp4Bytes);
        return;
      }
      if (req.url === '/fresh-avatar.png') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) });
        res.end(pngBytes);
        return;
      }
      if (req.url === '/oversized.bin') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' });
        res.write(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(6000, 0x20)]));
        res.end();
        return;
      }
      res.writeHead(410);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.onModuleDestroy();
  });

  it('blocks private IPv4, IPv6, IPv4-mapped IPv6, and DNS-rebind redirect hops via pinned-IP transport', async () => {
    for (const badIp of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '172.16.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:a9fe:a9fe']) {
      expect(isPrivateOrReservedIp(badIp)).toBe(true);
    }
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);

    let capturedPinnedIp: string | null = null;
    const pinnedSpy = async (url: string, init: { readonly redirect: 'manual'; readonly pinnedIp?: { readonly address: string; readonly family: 4 | 6 } | null }) => {
      capturedPinnedIp = init.pinnedIp?.address ?? null;
      if (url.includes('hop1')) {
        return { status: 302, headers: { get: (k: string) => (k === 'location' ? 'https://cdn.pages.fm/hop2.png' : null) } };
      }
      return { status: 200, headers: { get: (k: string) => (k === 'content-type' ? 'image/png' : null) }, arrayBuffer: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength) };
    };

    // Valid DNS returns public IP and pins it into transport init.pinnedIp
    const okRes = await fetchMediaWithRedirectGuard('https://cdn.pages.fm/ok.png', pinnedSpy, {
      maxBytes: 10_000,
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(capturedPinnedIp).toBe('93.184.216.34');
    expect(okRes.pinnedIp).toBe('93.184.216.34');

    // Redirect hop rebinding to IPv4-mapped IPv6 loopback is blocked BEFORE connecting!
    let calls = 0;
    await expect(
      fetchMediaWithRedirectGuard('https://cdn.pages.fm/hop1', pinnedSpy, {
        maxBytes: 10_000,
        dnsLookup: async () => {
          calls += 1;
          return calls === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '::ffff:127.0.0.1', family: 6 }];
        },
      }),
    ).rejects.toMatchObject({ code: 'SSRF_DNS_REBIND_PRIVATE_IP_BLOCKED' });

    // Streaming cap aborts oversized loopback response without buffering > maxBytes
    await expect(
      fetchMediaWithRedirectGuard(`${baseUrl}/oversized.bin`, createPinnedIpMediaFetcher(), {
        maxBytes: 512,
        allowLoopbackForSynthetic: true,
      }),
    ).rejects.toMatchObject({ code: 'MEDIA_SIZE_EXCEEDED', status: 413 });
  });

  it('enforces server-side canonical RBAC on GET /v1/media/:id/stream for assigned/unassigned sales, viewer, leadless conversation & revocation', async () => {
    const adminA: AuthContext = { workspaceId: wsA, userId: 'admin-a', role: 'admin', isDemo: false };
    const adminB: AuthContext = { workspaceId: wsB, userId: 'admin-b', role: 'admin', isDemo: false };
    const salesOwner: AuthContext = { workspaceId: wsA, userId: 'sales-owner', role: 'sales', isDemo: false };
    const salesWorker: AuthContext = { workspaceId: wsA, userId: 'sales-worker', role: 'sales', isDemo: false };
    const salesOther: AuthContext = { workspaceId: wsA, userId: 'sales-other', role: 'sales', isDemo: false };
    const viewerA: AuthContext = { workspaceId: wsA, userId: 'viewer-a', role: 'viewer', isDemo: false };

    const leadId = randomUUID();
    await db.query(
      `INSERT INTO lead (id, workspace_id, display_name, conversation_source, attribution, status, owner_user_id)
       VALUES ($1, $2, 'Lead Media Owner', 'pancake:page', 'unknown', 'New', 'sales-owner')`,
      [leadId, wsA],
    );
    await db.query(
      `INSERT INTO pilot_work_item (id, lead_id, workspace_id, action, responsible_party, origin, status, completion_evidence, actor)
       VALUES ($1, $2, $3, 'Follow up media', 'internal', 'explicit-request', 'open', 'observed', 'sales-worker')`,
      [randomUUID(), leadId, wsA],
    );

    // Provider-linked retrieval over HTTP (NOT base64!) for readable PDF & MP4
    const pdfRec = await store.registerOrFetch(adminA, {
      domain: 'conversation_attachment',
      storageMode: 'temporary_cache',
      provider: 'pancake',
      sourceObjectRef: 'conv-lead-pdf',
      sourceUrl: `${baseUrl}/brochure.pdf`,
      allowLoopbackForSynthetic: true,
      ownerLeadId: leadId,
      ttlSeconds: 300,
    });
    expect(pdfRec.detectedMimeType).toBe('application/pdf');
    expect(pdfRec.sizeBytes).toBe(pdfBytes.byteLength);
    expect(pdfRec.sizeBytes!).toBeGreaterThan(500);
    expect(pdfRec.sha256).toBe(createHash('sha256').update(pdfBytes).digest('hex'));

    const mp4Rec = await store.registerOrFetch(adminA, {
      domain: 'conversation_attachment',
      storageMode: 'temporary_cache',
      provider: 'pancake',
      sourceObjectRef: 'conv-lead-mp4',
      sourceUrl: `${baseUrl}/clip.mp4`,
      allowLoopbackForSynthetic: true,
      ownerLeadId: leadId,
      ttlSeconds: 300,
    });
    expect(mp4Rec.detectedMimeType).toBe('video/mp4');

    const ctrl = new MediaAssetController(
      { resolve: ({ headers }) => JSON.parse(headers['x-test-auth']!) as AuthContext },
      store,
    );
    const streamAs = async (actor: AuthContext, assetId: string, range?: string) => {
      const f = makeFakeReply();
      await ctrl.stream({ 'x-test-auth': JSON.stringify(actor), ...(range ? { range } : {}) }, assetId, f.reply);
      return f.read();
    };

    // Assigned Lead owner & active WorkItem actor succeed WITHOUT caller-supplied authorizedLeadIds!
    const rOwner = await streamAs(salesOwner, pdfRec.assetId);
    expect(rOwner.statusCode).toBe(200);
    expect(Buffer.isBuffer(rOwner.payload) && (rOwner.payload as Buffer).equals(pdfBytes)).toBe(true);
    expect(rOwner.headers['x-content-type-options']).toBe('nosniff');
    expect(rOwner.headers['accept-ranges']).toBe('bytes');

    const rWorker = await streamAs(salesWorker, pdfRec.assetId);
    expect(rWorker.statusCode).toBe(200);

    // Unassigned sales, viewer, and cross-workspace admin are DENIED!
    expect((await streamAs(salesOther, pdfRec.assetId)).statusCode).toBe(403);
    expect((await streamAs(viewerA, pdfRec.assetId)).statusCode).toBe(403);
    expect((await streamAs(adminB, pdfRec.assetId)).statusCode).toBe(404);

    // HTTP Range 206 Partial Content on MP4 + 416 on out-of-range!
    const rRange = await streamAs(salesOwner, mp4Rec.assetId, 'bytes=0-31');
    expect(rRange.statusCode).toBe(206);
    expect(rRange.headers['content-range']).toBe(`bytes 0-31/${mp4Bytes.byteLength}`);
    expect((rRange.payload as Buffer).byteLength).toBe(32);
    expect((await streamAs(salesOwner, mp4Rec.assetId, 'bytes=9999-10000')).statusCode).toBe(416);

    // Role / ownership revocation takes effect immediately!
    await db.query(`UPDATE lead SET owner_user_id='sales-other' WHERE workspace_id=$1 AND id=$2`, [wsA, leadId]);
    expect((await streamAs(salesOwner, pdfRec.assetId)).statusCode).toBe(403);
    expect((await streamAs(salesOther, pdfRec.assetId)).statusCode).toBe(200);

    // Leadless support conversation media RBAC (assigned vs unassigned)
    const conn = await sourceStore.createConnection(adminA, { provider: 'pancake', route: 'pancake-synthetic', pageId: 'pg-leadless' });
    await sourceStore.intake(adminA, conn.id, {
      schemaVersion: 1, receiptId: `rcpt-leadless-${randomUUID()}`, provider: 'pancake', route: 'pancake-synthetic',
      accountId: 'pg-leadless', sourceAuthority: 'synthetic_fixture', displayName: 'Support User',
      lifecycle: 'upsert-observed', occurredAt: '2026-12-18T07:00:00.000Z', observedAt: '2026-12-18T07:00:01.000Z',
      completeness: 'UNKNOWN', verification: 'UNVERIFIED', synthetic: true,
      native: { system: 'pancake', pageId: 'pg-leadless', conversationId: 'conv-support-assigned', messageId: 'msg-s1', eventId: null, revision: null },
      rawPayload: { utterance: 'Help with password', speaker: 'customer', original: { commercialIntakePolicy: 'strict', interactionCategory: 'customer_service', assigneeUserId: 'sales-owner' } },
    });
    const leadlessAsset = await store.registerOrFetch(adminA, {
      domain: 'conversation_attachment', storageMode: 'temporary_cache', provider: 'pancake',
      sourceObjectRef: 'conv-support-assigned', sourceUrl: `${baseUrl}/fresh-avatar.png`,
      allowLoopbackForSynthetic: true, ownerLeadId: null, ttlSeconds: 300,
    });
    expect((await streamAs(salesOwner, leadlessAsset.assetId)).statusCode).toBe(200);
    expect((await streamAs(salesOther, leadlessAsset.assetId)).statusCode).toBe(403);
    expect((await streamAs(viewerA, leadlessAsset.assetId)).statusCode).toBe(403);

    // Upstream refresh replaces expired asset + proactive TTL cleanup purges expired cache without user access!
    const refreshed = await store.refreshFromUpstream(adminA, pdfRec.assetId, async () => `${baseUrl}/fresh-avatar.png`, {
      allowLoopbackForSynthetic: true, ttlSeconds: 60,
    });
    expect(refreshed.detectedMimeType).toBe('image/png');
    expect(refreshed.state).toBe('available');

    nowDate = new Date('2026-12-18T09:30:00.000Z');
    const purged = await store.purgeExpiredTemporaryCache(wsA);
    expect(purged).toBeGreaterThanOrEqual(2);
    expect((await streamAs(adminA, refreshed.assetId)).statusCode).toBe(410);
  });
});
