/**
 * Playwright-side adapter for one explicitly enrolled synthetic Meta Lead Forms
 * page. It copies the date range only, and never reads form submissions,
 * credentials, cookies, storage, or arbitrary DOM.
 */
const day = 86_400_000;
const dateOnly = /^\d{4}-\d{2}-\d{2}$/u;
const nativeId = /^[1-9]\d{0,19}$/u;

function dayTimestamp(value) {
  if (!dateOnly.test(value ?? '')) throw new Error('META_BROWSER_DATE_INVALID');
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error('META_BROWSER_DATE_INVALID');
  }
  return time;
}

export function metaFixtureUrl(origin, scope) {
  const url = new URL(origin);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.origin !== origin ||
      !nativeId.test(scope?.pageId ?? '') || !nativeId.test(scope?.formId ?? '')) {
    throw new Error('META_BROWSER_SCOPE_INVALID');
  }
  return new URL('/fixture/meta/lead-forms/' + scope.pageId + '/' + scope.formId, origin).href;
}

export async function captureMetaLeadFormWindow(page, origin, scope) {
  const allowed = metaFixtureUrl(origin, scope);
  if (page.url() !== allowed) throw new Error('META_BROWSER_SCOPE_MISMATCH');
  const result = await page.locator('[data-north-star-meta-fixture]').evaluateAll((roots, expectedUrl) => {
    if (window.location.href !== expectedUrl || roots.length !== 1) return null;
    const root = roots[0];
    return {
      pageId: root.getAttribute('data-page-id'), formId: root.getAttribute('data-form-id'),
      since: root.getAttribute('data-since'), until: root.getAttribute('data-until'),
    };
  }, allowed);
  if (!result || page.url() !== allowed || result.pageId !== scope.pageId || result.formId !== scope.formId) {
    throw new Error('META_BROWSER_SCOPE_MISMATCH');
  }
  const span = dayTimestamp(result.until) - dayTimestamp(result.since);
  if (span < day || span > 7 * day) throw new Error('META_BROWSER_WINDOW_INVALID');
  return Object.freeze(result);
}
