import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';

/** Run in the existing OIDC/CSRF browser app backed by its disposable PostgreSQL database. */
export async function verifyKnowledgeBrowser(admin, foreign, viewer) {
  const documentsPath = '/v1/knowledge/documents';
  const key = 'browser-knowledge-' + randomUUID();
  const title = 'Synthetic service playbook ' + key;
  const initialTerm = 'fixturefirstrevision';
  const latestTerm = 'fixturesecondrevision';
  await admin.getByRole('link', { name: 'Kho tri thức' }).click();
  await expect(admin.getByRole('heading', { name: 'Kho tri thức' })).toBeVisible();
  await admin.getByRole('button', { name: /Tạo tài liệu mới|Thêm tài liệu đầu tiên/i }).first().click();
  await admin.getByLabel('Tiêu đề').fill(title);
  await admin.getByLabel('Nội dung mới').fill('Synthetic reference: ' + initialTerm);
  await admin.getByText('Tùy chọn hiệu lực & mã tham chiếu').click();
  await admin.getByLabel('Mã tài liệu').fill(key);
  await admin.getByLabel('Tham chiếu nguồn').fill('browser-fixture/playbook');
  const save = async (expectedRevision) => {
    const [response] = await Promise.all([
      admin.waitForResponse((item) => new URL(item.url()).pathname === documentsPath && item.request().method() === 'POST'),
      admin.getByRole('button', { name: 'Lưu tài liệu' }).click(),
    ]);
    assert.equal(response.status(), 201);
    assert.equal(response.request().postDataJSON().expectedRevision, expectedRevision);
    assert.ok(response.request().headers()['x-csrf-token']);
    return response.json();
  };
  const first = await save(0);
  await expect(admin.getByRole('heading', { name: title })).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Lịch sử phiên bản' })).toBeVisible();
  await expect(admin.getByText('Phiên bản 1 · ' + title, { exact: true })).toBeVisible();
  await admin.getByLabel('Nội dung mới').fill('Synthetic updated reference: ' + latestTerm);
  const second = await save(1);
  assert.equal(second.document.documentId, first.document.documentId);
  assert.equal(second.revision.revisionNumber, 2);
  assert.equal(second.document.approvalStatus, 'draft');

  // GR02-G-04: Draft document must not surface in search until explicitly approved.
  const search = async (page, term) => {
    await page.getByRole('searchbox').fill(term);
    await page.getByRole('button', { name: 'Tìm kiếm', exact: true }).click();
  };
  await search(admin, latestTerm);
  await expect(admin.getByText('Không tìm thấy đoạn nội dung phù hợp.')).toBeVisible();

  await Promise.all([
    admin.waitForResponse((item) => new URL(item.url()).pathname === `${documentsPath}/${first.document.documentId}/approve` && item.request().method() === 'POST'),
    admin.getByTestId('approve-knowledge-doc').click(),
  ]);
  await expect(admin.getByText('Đã phê duyệt tài liệu tri thức', { exact: false })).toBeVisible();

  await admin.reload();
  await expect(admin.getByText('Phiên bản 2 · ' + title, { exact: true })).toBeVisible();
  await expect(admin.getByText('Phiên bản 1 · ' + title, { exact: true })).toBeVisible();

  await search(admin, initialTerm);
  await expect(admin.getByText('Không tìm thấy đoạn nội dung phù hợp.')).toBeVisible();
  await search(admin, latestTerm);
  const resultLink = admin.getByRole('link', { name: title + ' · Phiên bản 2' });
  await expect(resultLink).toBeVisible();
  await expect(admin.getByText('Synthetic updated reference: ' + latestTerm)).toBeVisible();
  await resultLink.click();
  await expect(admin.getByText('Nguồn kết quả', { exact: false })).toBeVisible();

  await foreign.getByRole('link', { name: 'Kho tri thức' }).click();
  await search(foreign, latestTerm);
  await expect(foreign.getByText('Không tìm thấy đoạn nội dung phù hợp.')).toBeVisible();
  const idPath = documentsPath + '/' + first.document.documentId;
  assert.equal(await foreign.evaluate(async (path) => (await fetch(path)).status, idPath), 404);

  if (viewer) {
    await viewer.getByRole('link', { name: 'Kho tri thức' }).click();
    await search(viewer, latestTerm);
    await expect(viewer.getByRole('link', { name: title + ' · Phiên bản 2' })).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Lưu tài liệu' })).toHaveCount(0);
    const denial = await viewer.evaluate(async ({ path, payload }) => {
      const session = await (await fetch('/v1/auth/session')).json();
      const response = await fetch(path, {
        method: 'POST', headers: { 'content-type': 'application/json', 'X-CSRF-Token': session.csrfToken },
        body: JSON.stringify(payload),
      });
      return response.status;
    }, { path: documentsPath, payload: first.document });
    assert.equal(denial, 403);
  }
}
