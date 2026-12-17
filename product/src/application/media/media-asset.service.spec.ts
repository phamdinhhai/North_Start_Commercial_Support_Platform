import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { MediaAssetService, redactMediaUrl, validateExternalMediaUrl } from './media-asset.service';

const adminA: AuthContext = { workspaceId: 'ws-a', userId: 'u-admin-a', role: 'admin', isDemo: false };
const salesA: AuthContext = { workspaceId: 'ws-a', userId: 'u-sales-a', role: 'sales', isDemo: false };
const adminB: AuthContext = { workspaceId: 'ws-b', userId: 'u-admin-b', role: 'admin', isDemo: false };

describe('MediaAssetService (§6 / §16 / §21.D)', () => {
  it('blocks SSRF targets, private/metadata IPs, non-HTTPS, credentials-in-URL, untrusted hosts, and unsafe MIME types', () => {
    for (const bad of [
      'http://cdn.pages.fm/img.jpg',
      'https://127.0.0.1/secret',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/internal.png',
      'https://192.168.1.1/cam.jpg',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://user:pass@cdn.pages.fm/img.jpg',
      'https://cdn.pages.fm:8443/img.jpg',
      'https://evil.example.com/phish.jpg',
    ]) {
      expect(validateExternalMediaUrl(bad).ok).toBe(false);
    }
    expect(validateExternalMediaUrl('https://cdn.pages.fm/files/brochure.jpg?token=secret123').ok).toBe(true);
    expect(redactMediaUrl('https://cdn.pages.fm/files/brochure.jpg?token=secret123&oh=abc')).toBe(
      'https://cdn.pages.fm/files/brochure.jpg?[REDACTED]',
    );

    const svc = new MediaAssetService();
    expect(() =>
      svc.register(adminA, {
        domain: 'conversation_attachment',
        storageMode: 'reference_only',
        provider: 'pancake',
        sourceObjectRef: 'msg-1/att-1',
        sourceUrl: 'https://cdn.pages.fm/x.svg',
        mimeType: 'image/svg+xml',
      }),
    ).toThrow(/UNSUPPORTED_MIME_TYPE/);

    expect(() =>
      svc.register(adminA, {
        domain: 'conversation_attachment',
        storageMode: 'durable_storage',
        provider: 'pancake',
        sourceObjectRef: 'msg-1/att-big',
        mimeType: 'image/jpeg',
        sizeBytes: 99 * 1024 * 1024,
      }),
    ).toThrow(/MEDIA_SIZE_EXCEEDED/);
  });

  it('enforces workspace & Lead RBAC per access, redacts signed URLs in audit logs, handles temp-cache expiration & revocation, and gates multimodal inputs', () => {
    let clockMs = Date.parse('2026-12-18T00:00:00.000Z');
    const svc = new MediaAssetService(() => new Date(clockMs));

    const asset = svc.register(adminA, {
      domain: 'conversation_attachment',
      storageMode: 'temporary_cache',
      provider: 'pancake',
      sourceObjectRef: 'conv-1/msg-2/att-img',
      sourceUrl: 'https://cdn.pages.fm/private/sku-101.jpg?access_token=SUPER_SECRET_TOKEN&oe=999',
      mimeType: 'image/jpeg',
      contentBytes: Buffer.from('fake-jpeg-bytes'),
      ttlSeconds: 300,
      ownerLeadId: 'lead-1',
    });

    expect(asset.state).toBe('available');
    expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(asset.redactedSourceUrl).toBe('https://cdn.pages.fm/private/sku-101.jpg?[REDACTED]');

    // Audit log NEVER contains signed token query parameters
    expect(JSON.stringify(svc.getAuditLog())).not.toContain('SUPER_SECRET_TOKEN');

    // Cross-workspace denied
    expect(() => svc.getAuthorized(adminB, asset.assetId)).toThrow(/MEDIA_NOT_FOUND/);
    // Sales without Lead ownership denied; Sales WITH Lead ownership permitted
    expect(() => svc.getAuthorized(salesA, asset.assetId, { authorizedLeadIds: ['lead-other'] })).toThrow(/FORBIDDEN/);
    const salesRead = svc.getAuthorized(salesA, asset.assetId, { authorizedLeadIds: ['lead-1'] });
    expect(salesRead.state).toBe('available');

    // Multimodal gate succeeds while available
    const gatedOk = svc.prepareMultimodalEvidenceInput(salesA, asset.assetId, { authorizedLeadIds: ['lead-1'] });
    expect(gatedOk.ok).toBe(true);

    // Advance clock past TTL -> temporary cache expires -> multimodal gate refuses cleanly
    clockMs += 301_000;
    expect(svc.purgeExpiredTemporaryCache()).toBe(1);
    const gatedExpired = svc.prepareMultimodalEvidenceInput(adminA, asset.assetId);
    expect(gatedExpired).toEqual({ ok: false, state: 'expired', reason: 'MEDIA_ASSET_EXPIRED' });

    // Revocation transitions permanently to revoked and strips URL
    const durable = svc.register(adminA, {
      domain: 'ad_creative',
      storageMode: 'durable_storage',
      provider: 'meta-ads',
      sourceObjectRef: 'creative-88',
      sourceUrl: 'https://scontent.fbcdn.net/v/ad88.png?oh=secret',
      mimeType: 'image/png',
      contentBytes: Buffer.from('png-data'),
    });
    expect(() => svc.revoke(salesA, durable.assetId)).toThrow(/FORBIDDEN/);
    const revoked = svc.revoke(adminA, durable.assetId);
    expect(revoked.state).toBe('revoked');
    expect(revoked.sourceUrl).toBeNull();
    expect(svc.prepareMultimodalEvidenceInput(adminA, durable.assetId)).toEqual({
      ok: false,
      state: 'revoked',
      reason: 'MEDIA_ASSET_REVOKED',
    });
  });
});
