import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const pageOrigin = 'http://127.0.0.1:47683';
const queue = '/v1/pilot/meta-observation-admissions/observations';
const assets = new URL('../../../frontend/dist/', import.meta.url);
const baseRow = { firstReceiptId: 'first-receipt-id', firstSeenAt: '2026-11-03T11:00:00Z' };
const detail = {
  formId: '789', nativeLeadId: '123', nativeObservationId: 'native-a',
  sourceCapturedAt: '2026-11-03T10:30:00Z', firstSeenAt: '2026-11-03T11:00:00Z',
  contactFieldAvailability: { email: 'PRESENT', phone_number: 'EMPTY' },
  conflictingContactFields: ['phone_number'], timestampAgreement: 'CONFLICT_IN_INSPECTED_DELIVERIES',
  deliveryHistoryTruncated: true, identityResolution: 'UNKNOWN', completeness: 'UNKNOWN',
  deliveries: [
    { receiptId: 'signed-receipt', receivedAt: '2026-11-03T11:05:00Z', source: 'SIGNED_WEBHOOK', syntheticContactReferenceAvailable: true },
    { receiptId: 'discovery-receipt', receivedAt: '2026-11-03T11:06:00Z', source: 'FORM_DISCOVERY', syntheticContactReferenceAvailable: true },
  ],
};

test('Marketing review renders only scoped receipt metadata and clears it on a denial', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const requests = [];
    await page.route(pageOrigin + '/**', async route => {
      const { pathname } = new URL(route.request().url());
      const api = (json, status = 200) => route.fulfill({ status, json });
      if (pathname === '/v1/auth/session') return api({
        authenticated: true, csrfToken: 'fixture', sourceIntegration: true,
        context: { workspaceId: 'fixture-workspace', userId: 'm', role: 'manager' },
      });
      if (pathname === queue) {
        requests.push([route.request().method(), pathname]);
        return api({ formId: '789', completeness: 'UNKNOWN', items: [
          { ...baseRow, leadId: '123', nativeObservationId: 'native-a' },
          { ...baseRow, leadId: '456', nativeObservationId: 'native-b' },
        ] });
      }
      if (pathname === queue + '/123') {
        requests.push([route.request().method(), pathname]);
        return api({ ...detail, contactValue: 'private-must-not-render@example.invalid' });
      }
      if (pathname === queue + '/456') {
        requests.push([route.request().method(), pathname]);
        return api({ code: 'FORBIDDEN' }, 403);
      }
      if (pathname === '/v1/app/' || /^\/v1\/app\/assets\/[\w.-]+$/u.test(pathname)) {
        const file = pathname.slice('/v1/app/'.length) || 'index.html';
        const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };
        return route.fulfill({ body: await readFile(new URL(file, assets)), contentType: types[file.split('.').at(-1)] });
      }
      if (pathname.startsWith('/v1/')) return api({ workspaceId: 'fixture-workspace', items: [], enrollments: [] });
      return route.abort();
    });

    await page.goto(pageOrigin + '/v1/app/#/integrations');
    const review = page.getByRole('region', { name: 'Rà soát Meta trước khi có Lead' });
    await review.getByRole('button', { name: 'Tải hàng đợi rà soát' }).click();
    await review.getByRole('button', { name: 'Rà soát quan sát Meta 123' }).click();
    const facts = review.getByRole('region', { name: 'Bằng chứng trước khi có Lead' });
    await expect(facts).toContainText('2026-11-03T10:30:00Z');
    await expect(facts).toContainText('Có mâu thuẫn giữa các lần nhận');
    await expect(facts).toContainText('Trường có mâu thuẫn: Điện thoại');
    await expect(facts).toContainText('Chỉ hiển thị một phần lịch sử');
    const signed = facts.getByRole('listitem').filter({ hasText: 'signed-receipt' });
    await expect(signed).toContainText('Đủ điều kiện tham chiếu liên hệ giả lập');
    const discovered = facts.getByRole('listitem').filter({ hasText: 'discovery-receipt' });
    await expect(discovered).toContainText('Chưa đủ điều kiện tham chiếu liên hệ');
    await expect(facts).not.toContainText('private-must-not-render@example.invalid');
    await review.getByRole('button', { name: 'Rà soát quan sát Meta 456' }).click();
    await expect(review.getByRole('alert')).toHaveText('Bạn không có quyền rà soát quan sát.');
    await expect(facts).toHaveCount(0);
    assert.deepEqual(requests, [['GET', queue], ['GET', queue + '/123'], ['GET', queue + '/456']]);
  } finally {
    await browser.close();
  }
});
