/** Read-only Pancake pilot probe. Secrets are process environment variables only. */
const pageId = process.env.PANCAKE_PAGE_ID?.trim();
const token = process.env.PANCAKE_PAGE_ACCESS_TOKEN?.trim();
const baseUrl = process.env.PANCAKE_BASE_URL?.trim() || 'https://pages.fm';
if (!pageId || !token) {
  console.error(JSON.stringify({ status: 'BLOCKED', blocker: 'OWNER_SECRET_NOT_IN_PROCESS_ENV', required: ['PANCAKE_PAGE_ID', 'PANCAKE_PAGE_ACCESS_TOKEN'] }));
  process.exitCode = 2;
} else {
  const origin = new URL(baseUrl);
  if (origin.protocol !== 'https:' || !['pages.fm', 'pos.pages.fm', 'api.pancake.vn'].includes(origin.hostname)) throw new Error('PANCAKE_BASE_URL must be allowlisted Pancake HTTPS');
  const url = new URL(`/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations`, origin);
  url.searchParams.set('page_access_token', token); url.searchParams.set('current_count', '1');
  const response = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'error' });
  const body = await response.json().catch(() => null);
  const record = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const conversations = Array.isArray(record.conversations) ? record.conversations : Array.isArray(record.data) ? record.data : [];
  console.log(JSON.stringify({ status: response.ok && record.success !== false ? 'LIVE_READ_CONFIRMED' : 'LIVE_READ_FAILED', httpStatus: response.status, pageId, responseKeys: Object.keys(record).sort(), conversationCount: conversations.length, writeAttempted: false }));
}
