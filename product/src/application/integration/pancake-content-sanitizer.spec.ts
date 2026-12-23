import { describe, expect, it } from 'vitest';
import {
  classifyPancakeContentType,
  describePancakeAttachmentFallback,
  extractPancakeAttachments,
  extractPancakeConversationMetadata,
  sanitizePancakeHtmlContent,
} from './pancake-content-sanitizer';

describe('pancake-content-sanitizer (PAN-01 / PAN-04)', () => {
  it('decodes named, decimal, and hex HTML entities and preserves line breaks from <br>/<p>/<div>', () => {
    const raw = '<div>Xin ch&agrave;o&nbsp;anh &amp; ch&#7883;!<br/>Gi&aacute; &lt; 2.500.000&#x1F44D;</div><p>H&atilde;y g&#7885;i &quot;0901&quot;.</p>';
    const res = sanitizePancakeHtmlContent(raw);
    expect(res.hadHtml).toBe(true);
    expect(res.strippedUnsafeTags).toBe(false);
    expect(res.text).toContain('Xin ch&agrave;o anh & chị!');
    expect(res.text).toContain('Gi&aacute; < 2.500.000👍');
    expect(res.text).toContain('\n');
    expect(res.text).toContain('"0901"');
  });

  it('strips unsafe scripts, styles, iframes, svgs, and event handlers without executing or keeping script bodies', () => {
    const raw = '<div onclick="alert(1)">Chào bạn<script>fetch("https://evil.invalid")</script><style>body{display:none}</style><iframe src="https://evil.invalid"></iframe><img src="x" onerror="alert(2)"/></div>';
    const res = sanitizePancakeHtmlContent(raw);
    expect(res.hadHtml).toBe(true);
    expect(res.strippedUnsafeTags).toBe(true);
    expect(res.text).toBe('Chào bạn');
    expect(res.text).not.toContain('script');
    expect(res.text).not.toContain('evil.invalid');
    expect(res.text).not.toContain('alert');
  });

  it('decodes entity-escaped tags as literal text without re-parsing them as HTML', () => {
    const res = sanitizePancakeHtmlContent('&lt;script&gt;hello&lt;/script&gt; &amp; &quot;ok&quot;');
    expect(res.hadHtml).toBe(true);
    expect(res.text).toBe('<script>hello</script> & "ok"');
  });

  it('extracts image, video, audio, file, and sticker attachments and classifies expired/unavailable/unsupported states', () => {
    const attachments = extractPancakeAttachments({
      attachments: [
        { id: 'a1', type: 'image', image_data: { url: 'https://cdn.pages.fm/img1.jpg', preview_url: 'https://cdn.pages.fm/img1_s.jpg', width: 800, height: 600 } },
        { id: 'a2', type: 'file', file_data: { url: 'https://cdn.pages.fm/quote.pdf', name: 'bao-gia.pdf', size: 12345, mime_type: 'application/pdf' } },
        { id: 'a3', type: 'video', url: 'https://cdn.pages.fm/demo.mp4', is_expired: true },
        { id: 'a4', type: 'image', url: 'javascript:alert(1)' },
        { id: 'a5', type: 'audio' },
      ],
      sticker_id: 'stk-99',
    });

    expect(attachments).toHaveLength(6);
    expect(attachments[0]).toMatchObject({ kind: 'image', url: 'https://cdn.pages.fm/img1.jpg', width: 800, height: 600, assetState: 'reference_only' });
    expect(attachments[1]).toMatchObject({ kind: 'file', fileName: 'bao-gia.pdf', sizeBytes: 12345, assetState: 'reference_only' });
    expect(attachments[2]).toMatchObject({ kind: 'video', assetState: 'expired' });
    expect(attachments[3]).toMatchObject({ kind: 'image', url: null, assetState: 'unsupported' });
    expect(attachments[4]).toMatchObject({ kind: 'audio', url: null, assetState: 'unavailable' });
    expect(attachments[5]).toMatchObject({ kind: 'sticker', stickerId: 'stk-99', assetState: 'reference_only' });

    expect(describePancakeAttachmentFallback([attachments[0]!])).toBe('[Hình ảnh]');
    expect(describePancakeAttachmentFallback([attachments[1]!, attachments[2]!])).toBe('[Tệp đính kèm: bao-gia.pdf (+1)]');
    expect(classifyPancakeContentType('', [attachments[0]!])).toBe('attachment');
    expect(classifyPancakeContentType('', [attachments[5]!])).toBe('sticker');
    expect(classifyPancakeContentType('Xem giúp mình', [attachments[0]!])).toBe('mixed');
    expect(classifyPancakeContentType('', [], true)).toBe('deleted');
  });

  it('extracts channel, tags, avatarUrl, and ad/post referral metadata from Pancake conversation payload', () => {
    const meta = extractPancakeConversationMetadata({
      type: 'INBOX',
      tags: [{ id: '1', text: 'Quan tâm' }, { id: '2', text: 'IELTS' }, 'Quan tâm'],
      customers: [{ id: 'c1', name: 'Lan', avatar: 'https://cdn.pages.fm/avatar-lan.jpg' }],
      ad_ids: ['ad_238512345'],
      post_id: 'post_9988',
      referral: { source: 'ADS', ref: 'summer_promo', ctwa_clid: 'ctwa_abc123' },
    });

    expect(meta.channel).toBe('INBOX');
    expect(meta.tags).toEqual(['Quan tâm', 'IELTS']);
    expect(meta.customerAvatarUrl).toBe('https://cdn.pages.fm/avatar-lan.jpg');
    expect(meta.referral).toEqual({
      adId: 'ad_238512345',
      postId: 'post_9988',
      source: 'ADS',
      ref: 'summer_promo',
      ctwaClid: 'ctwa_abc123',
    });
  });

  it('extracts TikTok/Pancake native ad_click, come_from_tiktok_ads, reaction, replied_message, embed_ttm_video, link, address, and unsupported system_message', () => {
    const attachments = extractPancakeAttachments({
      attachments: [
        { type: 'reaction', emoji: '👍', reaction: '👍', user_id: 'u1' },
        {
          type: 'ad_click',
          ad_id: '1885264069291106',
          click_from: 'tiktok',
          embed_url: 'https://www.tiktok.com/player/v1/7686082555422199047?autoplay=1',
          post_attachments: [{ type: 'share', description: 'TIKTOK_mess_nhannv_P132' }],
        },
        { type: 'come_from_tiktok_ads', ad_id: '1885264069291106' },
        { type: 'replied_message', id: 'm-prev', message: '0362108503', from: { name: 'Lynh' } },
        { type: 'embed_ttm_video', id: '7698142756', video_data: { url: 'https://www.tiktok.com/player/v1/7698142756' } },
        {
          type: 'link',
          name: 'KHÓA KAIWA 1 KÈM 1',
          url: 'https://www.tiktok.com/@sensei/video/7712011',
          comment: { from: 'ku', content: '1 khóa bao nhiêu ạ' },
          post_attachments: [{ url: 'https://content.pancake.vn/thumb.webp', target: { url: 'https://www.tiktok.com/@sensei/video/7712011' } }],
        },
        { type: 'address', full_address: 'Mình ở á, Toyama' },
        { type: 'system_message', message: 'Unsupported message type: other', content_type: 'tiktok_unsupported_message' },
      ],
    });

    expect(attachments).toHaveLength(8);
    expect(attachments[0]).toMatchObject({ kind: 'reaction', emoji: '👍', assetState: 'reference_only' });
    expect(attachments[1]).toMatchObject({
      kind: 'ad_click',
      adId: '1885264069291106',
      clickFrom: 'tiktok',
      embedUrl: 'https://www.tiktok.com/player/v1/7686082555422199047?autoplay=1',
      description: 'TIKTOK_mess_nhannv_P132',
      assetState: 'reference_only',
    });
    expect(attachments[2]).toMatchObject({ kind: 'ad_referral', adId: '1885264069291106', assetState: 'reference_only' });
    expect(attachments[3]).toMatchObject({ kind: 'replied_message', id: 'm-prev', senderName: 'Lynh', message: '0362108503', assetState: 'reference_only' });
    expect(attachments[4]).toMatchObject({ kind: 'embed_video', id: '7698142756', embedUrl: 'https://www.tiktok.com/player/v1/7698142756', assetState: 'reference_only' });
    expect(attachments[5]).toMatchObject({ kind: 'link', title: 'KHÓA KAIWA 1 KÈM 1', senderName: 'ku', message: '1 khóa bao nhiêu ạ', link: 'https://www.tiktok.com/@sensei/video/7712011', assetState: 'reference_only' });
    expect(attachments[6]).toMatchObject({ kind: 'address', message: 'Mình ở á, Toyama', assetState: 'reference_only' });
    expect(attachments[7]).toMatchObject({ kind: 'system_message', contentType: 'tiktok_unsupported_message', message: 'Unsupported message type: other', assetState: 'reference_only' });
  });
});
