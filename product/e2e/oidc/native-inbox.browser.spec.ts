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
  // Seed 1 explicitly claimed eligible Lead for legacy operator Lead-context path (§2.3)
  const intake = await api(page, '/v1/source-integrations/connections/' + connectionId + '/observations', {
    method: 'POST', body: JSON.stringify({ fixture, claimResponsibility: true }),
  });
  expect(intake.status, 'write protected fixture receipt').toBe(201);
  expect(intake.body.leadId, 'explicitly claimed J01 fixture links a Lead').toBeTruthy();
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
      await page.getByTestId('inbox-conversations').click();
      await protectedRead(page, () => inspect.click(), 200);
      await expect(protectedContext).toContainText(protectedText);
      await expect(page.getByTestId('inbox-human-reply-send-btn')).toBeDisabled();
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

    await test.step('Draft refuses sender inference from the Pancake receipt', async () => {
      const unverifiedDraft = await api(page, '/v1/assist/reply-draft', { method: 'POST',
        body: JSON.stringify({ connectionId, conversationId: nativeId, pageId }) });
      expect(unverifiedDraft).toMatchObject({
        status: 200, body: { status: 'INSUFFICIENT_CONTEXT', draft: null, sources: [] },
      });
    });

    await test.step('Leadless conversation is accessible to admin and denied to unassigned sales without fabricating a Lead', async () => {
      const leadlessId = 'protected-j01-leadless';
      const leadlessFix = JSON.parse(JSON.stringify(example.body.fixture));
      leadlessFix.displayName = 'Support Only Leadless';
      leadlessFix.receiptId = 'synthetic-j01-leadless-' + crypto.randomUUID();
      delete leadlessFix.originalMeta;
      leadlessFix.payload.page_id = pageId;
      leadlessFix.payload.data.conversation = { id: leadlessId, type: 'INBOX' };
      leadlessFix.payload.data.message = { ...leadlessFix.payload.data.message, id: 'synthetic-j01-leadless-msg', page_id: pageId, conversation_id: leadlessId, message: 'Hỗ trợ kỹ thuật không tạo Lead' };
      const leadlessIntake = await api(page, '/v1/source-integrations/connections/' + connectionId + '/observations', {
        method: 'POST', body: JSON.stringify({ fixture: leadlessFix, claimResponsibility: false, retainWithoutLead: true }),
      });
      expect(leadlessIntake.status).toBe(201);
      expect(leadlessIntake.body.leadId).toBeNull();
      expect(leadlessIntake.body.disposition).toBe('conversation_only');
      const leadlessPath = '/v1/source-integrations/conversations/' + leadlessId + '/context?' + new URLSearchParams({ connectionId, pageId, provider: 'pancake' });
      expect((await api(page, leadlessPath)).status).toBe(200);
      const salesCtx = await browser.newContext({ baseURL });
      external.push(salesCtx);
      const salesPage = await salesCtx.newPage();
      await signIn(salesPage, 'owner');
      expect(await api(salesPage, leadlessPath)).toEqual({ status: 404, body: { code: 'CONVERSATION_NOT_FOUND' } });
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
      expect(afterDenials.rows[0].count).toBe(4);
    });
  } finally {
    await api(page, '/v1/source-integrations/connections/' + connectionId + '/revoke', { method: 'POST', body: '{}' }).catch(() => undefined);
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
  async function intake(conversationId: string, messageId: string, insertedAt?: string) {
    const fixture = JSON.parse(JSON.stringify(baseFixture));
    fixture.receiptId = `react-native-${crypto.randomUUID()}`;
    delete fixture.originalMeta;
    fixture.payload.page_id = 'react-native-page';
    fixture.payload.data.conversation = { id: conversationId, type: 'INBOX' };
    fixture.payload.data.message = {
      ...fixture.payload.data.message,
      id: messageId,
      page_id: 'react-native-page',
      conversation_id: conversationId,
      ...(insertedAt ? { inserted_at: insertedAt } : {}),
    };
    return api(page, `/v1/source-integrations/connections/${connectionId}/observations`, { method: 'POST', body: JSON.stringify({ fixture, claimResponsibility: false }) });
  }
  expect((await intake('react-conversation-1', `react-message-${crypto.randomUUID()}`, '2026-12-18T12:00:00.000Z')).status).toBe(201);
  const conversationIds = Array.from({ length: 54 }, (_, i) => `react-conversation-${i + 2}`);
  for (let i = 0; i < conversationIds.length; i += 10) {
    const results = await Promise.all(
      conversationIds.slice(i, i + 10).map((id, offset) =>
        intake(id, `react-message-${crypto.randomUUID()}`, new Date(Date.UTC(2026, 11, 17, 10, 0, i + offset)).toISOString()),
      ),
    );
    expect(results.every(result => result.status === 201)).toBe(true);
  }
  const longMessages = await Promise.all(
    Array.from({ length: 101 }, (_, idx) =>
      intake('react-long-history', `react-message-${crypto.randomUUID()}`, new Date(Date.UTC(2026, 11, 18, 11, 0, idx)).toISOString()),
    ),
  );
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
  await page.getByTestId('inbox-conversations').click();
  await expect(page.getByTestId('inspect-protected-context-react-conversation-1')).toBeVisible();
  await expect(page.getByTestId('inspect-protected-context-react-conversation-1').getByRole('heading')).toBeVisible();
  await expect(page.locator('[data-testid="inbox-page"] article')).toHaveCount(50);
  await page.getByRole('button', { name: 'Tải thêm hội thoại', exact: true }).click();
  await expect(page.locator('[data-testid="inbox-page"] article')).toHaveCount(56);
  await page.getByRole('button', { name: 'Nguồn', exact: true }).click();
  await expect(page.getByTestId('inbox-provenance-drawer')).toContainText(/Chưa xác minh chữ ký nguồn|UNVERIFIED/);
  await expect(page.getByTestId('inbox-provenance-drawer')).toContainText(/Chưa xác nhận toàn bộ|UNKNOWN/);
  await expect(page.getByText(/tin gần nhất|completeness vẫn UNKNOWN/).first()).toBeVisible();
  await expect(page.locator('[data-testid="inbox-page"] article')).toHaveCount(56);

});

test('OIDC draft cites the current PostgreSQL knowledge revision without mutating commercial state', async ({ page, browser, request }) => {
  const seeded = await request.post('http://127.0.0.1:3412/seed-draft', {
    headers: { 'x-qa-control': process.env.QA_CONTROL_SECRET ?? '' },
  });
  expect(seeded.status()).toBe(201);
  const scope = await seeded.json();
  await signIn(page, 'admin');
  const topic = 'moonstonepayment';
  const ingest = (expectedRevision: number, content: string) => api(page, '/v1/knowledge/documents', {
    method: 'POST',
    body: JSON.stringify({ externalKey: 'draft-fixture', expectedRevision, title: 'Draft fixture policy', content,
      isSynthetic: true, approvalStatus: 'approved', provenance: { sourceKind: 'synthetic_fixture', sourceSystem: 'native-inbox-qa',
        sourceRef: 'draft-policy', capturedAt: new Date().toISOString() } }),
  });
  expect((await ingest(0, topic + ' was previously available.')).status).toBe(201);
  const currentText = topic + ' is available only after registration.';
  const revised = await ingest(1, currentText);
  expect(revised.status).toBe(201);
  const document = revised.body.document;
  const draft = (actor: Page, body: object = scope) => api(actor, '/v1/assist/reply-draft', {
    method: 'POST', body: JSON.stringify(body),
  });
  const db = new Client({ connectionString: process.env.QA_DATABASE_URL,
    connectionTimeoutMillis: 5_000, query_timeout: 5_000, options: '-c default_transaction_read_only=on' });
  await db.connect();
  const baseURL = new URL('/v1/', page.url()).href;
  const contexts: import('@playwright/test').BrowserContext[] = [];
  const state = async () => (await db.query(`SELECT
    (SELECT count(*)::int FROM lead) AS leads,
    (SELECT count(*)::int FROM source_receipt) AS receipts,
    (SELECT count(*)::int FROM pilot_work_item) AS work_items,
    (SELECT count(*)::int FROM commercial_event) AS events`)).rows;
  try {
    const before = await state();
    const withoutCsrf = await api(page, '/v1/assist/reply-draft', {
      method: 'POST', body: JSON.stringify(scope), headers: { 'X-CSRF-Token': 'invalid' },
    });
    expect(withoutCsrf.status).toBe(403);
    const generated = await draft(page);
    expect(generated).toMatchObject({ status: 200, body: {
      status: 'DRAFT_AVAILABLE', review: 'REQUIRES_HUMAN_REVIEW', completeness: 'UNKNOWN',
      conversation: { ...scope, receiptId: 'governed-draft-receipt', verification: 'UNVERIFIED' },
      sources: [{ documentId: document.documentId, revisionId: document.currentRevisionId, revisionNumber: 2,
        href: '/v1/knowledge/documents/' + document.documentId }],
    } });
    expect(generated.body.draft).toContain(currentText);
    expect(generated.body.draft).not.toContain('previously');
    expect((await api(page, generated.body.sources[0].href)).status).toBe(200);
    expect((await draft(page, { ...scope, pageId: 'wrong-draft-page' })).status).toBe(404);
    for (const account of ['foreign', 'owner']) {
      const context = await browser.newContext({ baseURL });
      contexts.push(context);
      const other = await context.newPage();
      await signIn(other, account);
      expect(await draft(other), account).toEqual({ status: 404, body: { code: 'CONVERSATION_NOT_FOUND' } });
    }
    expect(await state()).toEqual(before);
    const audit = await db.query(`SELECT new_value FROM audit_record
      WHERE workspace_id='qa-browser-a' AND entity_id=$1 AND event_type='source.conversation_context.accessed'`,
    [scope.connectionId]);
    expect(audit.rows).toEqual([{ new_value: { conversationId: scope.conversationId, pageId: scope.pageId, provider: 'pancake', count: 1 } }]);
    expect((await api(page, '/v1/source-integrations/connections/' + scope.connectionId + '/revoke', {
      method: 'POST', body: '{}',
    })).status).toBe(201);
    expect(await draft(page)).toEqual({ status: 404, body: { code: 'CONVERSATION_NOT_FOUND' } });
  } finally {
    await db.end();
    await Promise.allSettled(contexts.map(context => context.close()));
  }
});
