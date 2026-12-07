import { expect, test, type Page } from '@playwright/test';
import { Client } from 'pg';

async function signIn(page: Page, account: string) {
  await page.goto('operator');
  await page.locator('#signin').click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3411\/authorize/);
  await page.getByLabel('Account').selectOption(account);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#session-status')).toHaveText('Signed in.');
}

async function api(page: Page, path: string, init: RequestInit = {}) {
  return page.evaluate(async ({ path, init }) => {
    const session = await (await fetch('/v1/auth/session')).json();
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { ...(init.body ? { 'content-type': 'application/json', 'X-CSRF-Token': session.csrfToken } : {}), ...(init.headers ?? {}) },
    });
    return { status: response.status, body: await response.json() };
  }, { path, init });
}

test.skip(!process.env.NATIVE_INBOX_E2E, 'run with playwright.native-inbox.config.ts');

test('React Native Inbox renders persisted synthetic intake with canonical identity and bounded history', async ({ page }) => {
  await signIn(page, 'admin');
  const connection = await api(page, '/v1/source-integrations/connections', {
    method: 'POST', body: JSON.stringify({ provider: 'pancake', route: 'pancake-synthetic', pageId: 'react-native-page' }),
  });
  expect(connection.status).toBe(201);
  const connectionId = connection.body.id as string;
  const example = await api(page, `/v1/source-integrations/connections/${connectionId}/example`);
  expect(example.status).toBe(200);
  const baseFixture = example.body.fixture as Record<string, any>;
  const protectedText = 'Synthetic Pancake protected text ' + crypto.randomUUID();
  async function intake(conversationId: string, messageId: string) {
    const fixture = JSON.parse(JSON.stringify(baseFixture));
    if (conversationId === 'react-conversation-1') fixture.displayName = 'Synthetic J01 Inbox evidence';
    fixture.receiptId = `react-native-${crypto.randomUUID()}`;
    delete fixture.originalMeta;
    fixture.payload.page_id = 'react-native-page';
    fixture.payload.data.conversation = { id: conversationId, type: 'INBOX' };
    fixture.payload.data.message = {
      ...fixture.payload.data.message, id: messageId, page_id: 'react-native-page', conversation_id: conversationId,
      ...(conversationId === 'react-conversation-1' ? { message: protectedText } : {}),
    };
    return api(page, `/v1/source-integrations/connections/${connectionId}/observations`, { method: 'POST', body: JSON.stringify({ fixture, claimResponsibility: false }) });
  }
  expect((await intake('react-conversation-1', `react-message-${crypto.randomUUID()}`)).status).toBe(201);
  const conversationIds = Array.from({ length: 54 }, (_, i) => `react-conversation-${i + 2}`);
  for (let i = 0; i < conversationIds.length; i += 10) {
    const results = await Promise.all(conversationIds.slice(i, i + 10).map(id => intake(id, `react-message-${crypto.randomUUID()}`)));
    expect(results.every(result => result.status === 201)).toBe(true);
  }
  const longMessages = await Promise.all(Array.from({ length: 101 }, () => intake('react-long-history', `react-message-${crypto.randomUUID()}`)));
  expect(longMessages.every(result => result.status === 201)).toBe(true);
  const projection = await api(page, '/v1/source-integrations/conversations?limit=100');
  expect(projection.status).toBe(200);
  expect(projection.body.items.map((item: any) => item.conversationId)).toContain('react-conversation-1');
  const long = projection.body.items.find((item: any) => item.conversationId === 'react-long-history');
  expect(long.messages).toHaveLength(100);
  expect(long.messageHistoryLimit).toBe(100);
  expect(long.messageHistoryTruncated).toBe(true);

  await page.goto('app/');
  await page.getByText('Hộp thư đa kênh', { exact: true }).click();
  await expect(page.getByTestId('inbox-page')).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: /Conversation native/ }).click();
  await expect(page.getByRole('heading', { name: 'react-conversation-1', exact: true })).toBeVisible();
  await expect(page.locator('[data-testid="inbox-page"] article')).toHaveCount(50);
  await page.getByRole('button', { name: /Tải thêm conversation/ }).click();
  await expect(page.locator('[data-testid="inbox-page"] article')).toHaveCount(56);
  await expect(page.getByText(/Authority UNVERIFIED.*completeness UNKNOWN/).first()).toBeVisible();
  await expect(page.getByText(/completeness vẫn UNKNOWN/).first()).toBeVisible();
  await expect(page.locator('[data-testid="inbox-page"] article')).toHaveCount(56);

  const path = '/v1/source-integrations/conversations/react-conversation-1/context?' + new URLSearchParams({
    connectionId, pageId: 'react-native-page', provider: 'pancake',
  });
  const protectedContext = page.getByTestId('protected-conversation-context');
  const inspect = page.getByTestId('inspect-protected-context-react-conversation-1');
  await inspect.click();
  await expect(protectedContext).toContainText(protectedText);
  await expect(protectedContext).toContainText('UNVERIFIED');

  const browser = page.context().browser()!;
  const baseURL = new URL('/v1/', page.url()).href;
  const foreign = await browser.newContext({ baseURL });
  const unrelated = await browser.newContext({ baseURL });
  const legacy = await page.context().newPage();
  const db = new Client({ connectionString: process.env.QA_DATABASE_URL });
  try {
    const foreignPage = await foreign.newPage();
    const unrelatedPage = await unrelated.newPage();
    await signIn(foreignPage, 'foreign');
    await signIn(unrelatedPage, 'owner');
    for (const other of [foreignPage, unrelatedPage]) {
      expect(await api(other, path)).toEqual({ status: 404, body: { code: 'CONVERSATION_NOT_FOUND' } });
    }
    expect((await api(page, path.replace('react-native-page', 'foreign-page'))).status).toBe(404);
    const admin = await api(page, '/v1/auth/session');

    await db.connect();
    const audit = await db.query(
      "SELECT workspace_id,actor,new_value FROM audit_record WHERE entity_id=$1 AND event_type='source.conversation_context.accessed'",
      [connectionId],
    );
    expect(audit.rows).toEqual([{
      workspace_id: 'qa-browser-a', actor: admin.body.context.userId,
      new_value: { conversationId: 'react-conversation-1', pageId: 'react-native-page', provider: 'pancake', count: 1 },
    }]);

    // Revoke in the existing application while an authenticated React tab and
    // the legacy operator still have the old conversation in their read views.
    await legacy.goto('operator');
    await legacy.locator('#view').selectOption('leads');
    const open = legacy.getByRole('button', { name: /Synthetic J01 Inbox evidence/ });
    await legacy.locator('#limit').selectOption('50');
    const loadLeadPage = (id: string) => Promise.all([
      legacy.waitForResponse(response => new URL(response.url()).pathname === '/v1/pilot/leads' && response.status() === 200),
      legacy.locator(id).click(),
    ]);
    await loadLeadPage('#load');
    await expect(legacy.locator('#queue-status')).toContainText('50 accessible leads loaded.');
    if (await open.count() === 0) await loadLeadPage('#next');
    await open.click();
    const sourceRead = legacy.getByRole('button', { name: 'Inspect source observations' });
    const legacyInspect = legacy.getByRole('button', { name: 'Inspect protected conversation context' });
    const legacyView = legacy.getByRole('region', { name: 'Evidence and audit' });
    await sourceRead.click();
    await legacyInspect.click();
    await expect(legacyView.getByRole('heading', { name: /Protected conversation context/ })).toBeVisible();
    await expect(legacyView).toContainText(protectedText);
    await expect(legacyView).toContainText('Customer / Sender identity: UNKNOWN');
    await sourceRead.click();
    await expect(legacyView).toContainText(protectedText);
    expect((await api(page, '/v1/source-integrations/connections/' + connectionId + '/revoke', {
      method: 'POST', body: '{}',
    })).status).toBe(201);
    const denied = page.waitForResponse(response => response.url().includes('/react-conversation-1/context') && response.status() === 404);
    await inspect.click();
    await denied;
    await expect(protectedContext).not.toContainText(protectedText);
    await expect(protectedContext.getByRole('alert')).toBeVisible();

    const legacyDenied = legacy.waitForResponse(response => response.url().includes('/react-conversation-1/context') && response.status() === 404);
    await legacyInspect.click();
    await legacyDenied;
    await expect(legacy.locator('#context-status')).toContainText('404');
    await expect(legacyView).toBeEmpty();
    const afterDenials = await db.query(
      "SELECT count(*)::int AS count FROM audit_record WHERE entity_id=$1 AND event_type='source.conversation_context.accessed'",
      [connectionId],
    );
    expect(afterDenials.rows[0].count).toBe(2);
  } finally {
    await db.end();
    await legacy.close();
    await foreign.close();
    await unrelated.close();
  }
});
