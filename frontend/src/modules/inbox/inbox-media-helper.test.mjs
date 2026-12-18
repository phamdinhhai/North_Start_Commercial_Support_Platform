import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAttachmentBadge, isSafeRenderableMediaUrl } from './inbox-display-helpers.ts';

test('isSafeRenderableMediaUrl permits only https, 127.0.0.1 synthetic, /v1/media/, and data:image/ URLs', () => {
  assert.equal(isSafeRenderableMediaUrl('https://content.pancake.vn/img/brochure.jpg'), 'https://content.pancake.vn/img/brochure.jpg');
  assert.equal(isSafeRenderableMediaUrl('/v1/media/asset-123/stream'), '/v1/media/asset-123/stream');
  assert.equal(isSafeRenderableMediaUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(isSafeRenderableMediaUrl('http://127.0.0.1:3200/img.png'), 'http://127.0.0.1:3200/img.png');

  // Unsafe schemes blocked
  assert.equal(isSafeRenderableMediaUrl('javascript:alert(1)'), null);
  assert.equal(isSafeRenderableMediaUrl('http://evil.example.com/a.jpg'), null);
  assert.equal(isSafeRenderableMediaUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(isSafeRenderableMediaUrl('file:///etc/passwd'), null);
  assert.equal(isSafeRenderableMediaUrl(''), null);
});

test('formatAttachmentBadge preserves media kind, filename, and degraded state labels', () => {
  assert.equal(
    formatAttachmentBadge({ kind: 'image', fileName: 'brochure.jpg', assetState: 'expired' }),
    'Hình ảnh: brochure.jpg (hết hạn)',
  );
  assert.equal(
    formatAttachmentBadge({ kind: 'audio', fileName: 'voice.ogg', assetState: 'unavailable' }),
    'Âm thanh: voice.ogg (không khả dụng)',
  );
  assert.equal(
    formatAttachmentBadge({ kind: 'file', fileName: 'syllabus.pdf', assetState: 'reference_only' }),
    'Tệp: syllabus.pdf (tham chiếu)',
  );
});
