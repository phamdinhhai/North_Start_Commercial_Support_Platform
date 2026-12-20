import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../ports/auth';
import type { MediaAssetStorePort, MediaAssetView } from '../ports/adaptive-runtime-ports';
import { MediaTransportError } from '../infra/media/pinned-ip-media-fetcher';
import { MediaAssetController } from './media-asset.controller';

const ASSET_AVATAR = '11111111-1111-4111-8111-111111111101';
const ASSET_IMAGE = '11111111-1111-4111-8111-111111111102';
const ASSET_AUDIO = '11111111-1111-4111-8111-111111111103';
const ASSET_VIDEO = '11111111-1111-4111-8111-111111111104';
const ASSET_PDF = '11111111-1111-4111-8111-111111111105';
const ASSET_REF_ONLY = '11111111-1111-4111-8111-111111111106';

function makeReply() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let sentBody: unknown = null;
  const reply = {
    code(c: number) { statusCode = c; return reply; },
    header(k: string, v: string) { headers[k.toLowerCase()] = v; return reply; },
    send(body: unknown) { sentBody = body; return reply; },
  };
  return { reply, get status() { return statusCode; }, headers, get body() { return sentBody; } };
}

function makeAssetView(assetId: string, domain: MediaAssetView['domain'], mimeType: string, state: MediaAssetView['state'] = 'available'): MediaAssetView {
  return {
    assetId, workspaceId: 'ws-media', domain, provider: 'pancake', sourceObjectRef: `ref:${assetId}`,
    redactedSourceUrl: 'https://content.pancake.vn/redacted', mimeType, detectedMimeType: mimeType,
    sizeBytes: 64, sha256: 'a'.repeat(64), storageMode: state === 'available' ? 'temporary_cache' : 'reference_only',
    retentionExpiresAt: '2026-12-27T00:00:00.000Z', state, ownerLeadId: null,
  };
}

describe('MediaAssetController multi-type authorized transport & O-MEDIA fail-closed guard (§5)', () => {
  const actor: AuthContext = { workspaceId: 'ws-media', userId: 'u-admin', role: 'admin', isDemo: false };

  function buildController(streamSpy: MediaAssetStorePort['streamAuthorized']) {
    const store = {
      streamAuthorized: streamSpy,
    } as unknown as MediaAssetStorePort;
    const auth = { resolve: () => actor } as any;
    return new MediaAssetController(auth, store);
  }

  it('streams avatar (JPEG), image (WebP), audio (MP3 Range 206), video (MP4 Range 206/416), and document (PDF attachment)', async () => {
    const bytesMap: Record<string, { record: MediaAssetView; bytes: Buffer | null }> = {
      [ASSET_AVATAR]: { record: makeAssetView(ASSET_AVATAR, 'avatar', 'image/jpeg'), bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) },
      [ASSET_IMAGE]: { record: makeAssetView(ASSET_IMAGE, 'conversation_attachment', 'image/webp'), bytes: Buffer.from('RIFF1234WEBPdata') },
      [ASSET_AUDIO]: { record: makeAssetView(ASSET_AUDIO, 'conversation_attachment', 'audio/mpeg'), bytes: Buffer.from('0123456789abcdefghij') },
      [ASSET_VIDEO]: { record: makeAssetView(ASSET_VIDEO, 'conversation_attachment', 'video/mp4'), bytes: Buffer.from('0123456789ABCDEFGHIJ') },
      [ASSET_PDF]: { record: makeAssetView(ASSET_PDF, 'conversation_attachment', 'application/pdf'), bytes: Buffer.from('%PDF-1.7 sample') },
    };
    const streamSpy = vi.fn(async (_ctx, id) => bytesMap[id]!);
    const ctrl = buildController(streamSpy);

    // 1. Avatar -> private cacheable inline image/jpeg
    const rAvatar = makeReply();
    await ctrl.stream({}, ASSET_AVATAR, rAvatar.reply as any);
    expect(rAvatar.status).toBe(200);
    expect(rAvatar.headers['content-type']).toBe('image/jpeg');
    expect(rAvatar.headers['cache-control']).toBe('private, max-age=3600');
    expect(rAvatar.headers['content-disposition']).toBe('inline');

    // 2. Image preview -> no-store inline image/webp
    const rImg = makeReply();
    await ctrl.stream({}, ASSET_IMAGE, rImg.reply as any);
    expect(rImg.status).toBe(200);
    expect(rImg.headers['content-type']).toBe('image/webp');
    expect(rImg.headers['cache-control']).toBe('private, no-store');

    // 3. Audio playback -> 206 Partial Content Range
    const rAudio = makeReply();
    await ctrl.stream({ range: 'bytes=0-9' }, ASSET_AUDIO, rAudio.reply as any);
    expect(rAudio.status).toBe(206);
    expect(rAudio.headers['content-type']).toBe('audio/mpeg');
    expect(rAudio.headers['content-range']).toBe('bytes 0-9/20');
    expect((rAudio.body as Buffer).toString()).toBe('0123456789');

    // 4. Video playback -> 206 Partial Content + 416 unsatisfiable range
    const rVid = makeReply();
    await ctrl.stream({ range: 'bytes=10-19' }, ASSET_VIDEO, rVid.reply as any);
    expect(rVid.status).toBe(206);
    expect(rVid.headers['content-type']).toBe('video/mp4');
    expect((rVid.body as Buffer).toString()).toBe('ABCDEFGHIJ');

    const rVid416 = makeReply();
    await ctrl.stream({ range: 'bytes=500-600' }, ASSET_VIDEO, rVid416.reply as any);
    expect(rVid416.status).toBe(416);

    // 5. Document PDF -> Content-Disposition: attachment + nosniff
    const rPdf = makeReply();
    await ctrl.stream({}, ASSET_PDF, rPdf.reply as any);
    expect(rPdf.status).toBe(200);
    expect(rPdf.headers['content-type']).toBe('application/pdf');
    expect(rPdf.headers['content-disposition']).toContain('attachment');
    expect(rPdf.headers['x-content-type-options']).toBe('nosniff');
  });

  it('enforces O-MEDIA fail-closed default (lazyFetchReference=false) when live binary fetch is not explicitly authorized', async () => {
    const prevLive = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH;
    const prevLoopback = process.env.NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK;
    delete process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH;
    delete process.env.NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK;
    try {
      const streamSpy = vi.fn(async (_ctx, _id, opts) => {
        expect(opts?.lazyFetchReference).toBe(false);
        return { record: makeAssetView(ASSET_REF_ONLY, 'conversation_attachment', 'image/jpeg', 'reference_only'), bytes: null };
      });
      const ctrl = buildController(streamSpy);
      const res = makeReply();
      await ctrl.stream({}, ASSET_REF_ONLY, res.reply as any);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ code: 'MEDIA_BYTES_NOT_CACHED', state: 'reference_only' });
    } finally {
      if (prevLive !== undefined) process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH = prevLive;
      if (prevLoopback !== undefined) process.env.NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK = prevLoopback;
    }
  });

  it('returns truthful 410/403 errors for expired, revoked, and RBAC-denied media assets', async () => {
    const expiredId = '11111111-1111-4111-8111-111111111107';
    const revokedId = '11111111-1111-4111-8111-111111111108';
    const deniedId = '11111111-1111-4111-8111-111111111109';
    const streamSpy = vi.fn(async (_ctx, id) => {
      if (id === expiredId) throw new MediaTransportError('MEDIA_EXPIRED', 410, 'Media retention expired');
      if (id === revokedId) throw new MediaTransportError('MEDIA_REVOKED', 410, 'Media access revoked by source');
      throw new MediaTransportError('MEDIA_ACCESS_DENIED', 403, 'Lead-scoped RBAC denial (I-09)');
    });
    const ctrl = buildController(streamSpy);

    const rExp = makeReply();
    await ctrl.stream({}, expiredId, rExp.reply as any);
    expect(rExp.status).toBe(410);
    expect(rExp.body).toEqual({ code: 'MEDIA_EXPIRED', message: 'MEDIA_EXPIRED: Media retention expired' });

    const rRev = makeReply();
    await ctrl.stream({}, revokedId, rRev.reply as any);
    expect(rRev.status).toBe(410);
    expect(rRev.body).toEqual({ code: 'MEDIA_REVOKED', message: 'MEDIA_REVOKED: Media access revoked by source' });

    const rDen = makeReply();
    await ctrl.stream({}, deniedId, rDen.reply as any);
    expect(rDen.status).toBe(403);
    expect(rDen.body).toEqual({ code: 'MEDIA_ACCESS_DENIED', message: 'MEDIA_ACCESS_DENIED: Lead-scoped RBAC denial (I-09)' });
  });
});
