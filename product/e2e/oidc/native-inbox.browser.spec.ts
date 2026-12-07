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

test('authorized J01 context is audited and cleared in React and the legacy operator after revocation', async ({ page, browser }) => {
  await signIn(page, 'admin');
  const nativeId = 'protected-j01';
  const pageId = 'protected-j01-page';
  const created = await api(page, '/v1/source-integrations/connections', {
    method: 'POST', body: JSON.stringify({ provider: 'pancake', route: 'pancake-synthetic', pageId }),
  });
  expect(created.status, 'create protected fixture connection').toBe(201);
  const connectionId = created.body.id as string;
  const example = await api(page, '/v1/source-integrations/connections/' + connectionId + '/example');
  expect(example.status, 'load the synthetic example').toBe(200);
  const fixture = example.body.fixture;
  fixture.displayName = 'Synthetic J01 Inbox evidence';
  fixture.receiptId = 'synthetic-j01-' + crypto.randomUUID();
  delete fixture.originalMeta;
  const protectedText = 'Synthetic Pancake protected text ' + crypto.randomUUID();
  fixture.payload.page_id = pageId;
  fixture.payload.data.conversation = { id: nativeId, type: 'INBOX' };
  fixture.payload.data.message = { ...fixture.payload.data.message, id: 'synthetic-j01-message', page_id: pageId, conversation_id: nativeId, message: protectedText };
  const intake = await api(page, '/v1/source-integrations/connections/' + connectionId + '/observations', {
    method: 'POST', body: JSON.stringify({ fixture, claimResponsibility: false }),
  });
  expect(intake.status, 'write protected fixture receipt').toBe(201);
  const contextRoute = '/v1/source-integrations/conversations/' + nativeId + '/context';
  const path = contextRoute + '?' + new URLSearchParams({ connectionId, pageId, provider: 'pancake' });
  const protectedContext = page.getByTestId('protected-conversation-context');
  const inspect = page.getByTestId('inspect-protected-context-' + nativeId);
  const baseURL = new URL('/v1/', page.url()).href;
  const db = new Client({ connectionString: process.env.QA_DATABASE_URL,
    connectionTimeoutMillis: 5_000, query_timeout: 5_000, options: '-c default_transaction_read_only=on' });
  const external: import('@playwright/test').BrowserContext[] = [];
  const legacy = await page.context().newPage();

  // Observe the exact request regardless of status, then assert the actual
  // result separately so unexpected responses fail at their source.
  const protectedRead = async (active: Page, click: () => Promise<void>, expectedStatus: number) => {
    const [response] = await Promise.all([
      active.waitForResponse(item => new URL(item.url()).pathname === contextRoute && item.request().method() === 'GET', { timeout: 8_000 }),
      click(),
    ]);
    expect(response.status(), 'protected context ' + active.url()).toBe(expectedStatus);
  };
  try {
    await test.step('React renders the signed-in protected context', async () => {
      await page.goto('app/#/inbox');
      await page.getByRole('button', { name: /Conversation native/ }).click();
      await protectedRead(page, () => inspect.click(), 200);
      await expect(protectedContext).toContainText(protectedText);
      await expect(protectedContext).toContainText('UNVERIFIED');
    });

    await test.step('Other workspace, unrelated Sales and wrong page fail closed', async () => {
      for (const account of ['foreign', 'owner']) {
        const context = await browser.newContext({ baseURL });
        external.push(context);
        const other = await context.newPage();
        await signIn(other, account);
        expect(await api(other, path), account).toEqual({ status: 404, body: { code: 'CONVERSATION_NOT_FOUND' } });
      }
      expect((await api(page, path.replace(pageId, 'foreign-page'))).status).toBe(404);
    });

    await test.step('Successful read audit contains scope metadata only', async () => {
      const admin = await api(page, '/v1/auth/session');
      await db.connect();
      const audit = await db.query(
        "SELECT workspace_id,actor,new_value FROM audit_record WHERE entity_id=$1 AND event_type='source.conversation_context.accessed'",
        [connectionId],
      );
      expect(audit.rows).toEqual([{
        workspace_id: 'qa-browser-a', actor: admin.body.context.userId,
        new_value: { conversationId: nativeId, pageId, provider: 'pancake', count: 1 },
      }]);
    });

    const legacyInspect = legacy.getByRole('button', { name: 'Inspect protected conversation context' });
    const legacyView = legacy.getByRole('region', { name: 'Evidence and audit' });
    await test.step('Legacy operator opens the same exact protected context', async () => {
      await legacy.goto('operator');
      await expect(legacy.locator('#session-status')).toHaveText('Signed in.');
      await expect(legacy.locator('#view')).toHaveValue('leads');
      await legacy.getByRole('button', { name: /Synthetic J01 Inbox evidence/ }).click();
      const sourceRead = legacy.getByRole('button', { name: 'Inspect source observations' });
      await sourceRead.click();
      await protectedRead(legacy, () => legacyInspect.click(), 200);
      await expect(legacyView.getByRole('heading', { name: /Protected conversation context/ })).toBeVisible();
      await expect(legacyView).toContainText(protectedText);
      await expect(legacyView).toContainText('Customer / Sender identity: UNKNOWN');
      await sourceRead.click();
      await expect(legacyInspect).toBeVisible();
      await expect(legacyView).toContainText(protectedText);
    });

    await test.step('Revocation clears React and legacy context and adds no success audit', async () => {
      expect((await api(page, '/v1/source-integrations/connections/' + connectionId + '/revoke', {
        method: 'POST', body: '{}',
      })).status).toBe(201);
      await protectedRead(page, () => inspect.click(), 404);
      await expect(protectedContext).not.toContainText(protectedText);
      await expect(protectedContext.getByRole('alert')).toBeVisible();
      await protectedRead(legacy, () => legacyInspect.click(), 404);
      await expect(legacy.locator('#context-status')).toContainText('CONVERSATION_NOT_FOUND');
      await expect(legacyView).toBeEmpty();
      const afterDenials = await db.query(
        "SELECT count(*)::int AS count FROM audit_record WHERE entity_id=$1 AND event_type='source.conversation_context.accessed'",
        [connectionId],
      );
      expect(afterDenials.rows[0].count).toBe(2);
    });
  } finally {
    await db.end();
    await Promise.allSettled([legacy.close(), ...external.map(context => context.close())]);
  }
});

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
  async function intake(conversationId: string, messageId: string) {
    const fixture = JSON.parse(JSON.stringify(baseFixture));
    fixture.receiptId = `react-native-${crypto.randomUUID()}`;
    delete fixture.originalMeta;
    fixture.payload.page_id = 'react-native-page';
    fixture.payload.data.conversation = { id: conversationId, type: 'INBOX' };
    fixture.payload.data.message = {
      ...fixture.payload.data.message, id: messageId, page_id: 'react-native-page', conversation_id: conversationId,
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

});
