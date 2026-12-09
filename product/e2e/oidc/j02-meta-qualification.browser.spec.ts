import { expect, test, type Page } from '@playwright/test';
import { j02BrowserMeta, signJ02BrowserDelivery } from './j02-browser-fixture.mjs';

export async function j02SignIn(page: Page, account: string) {
  await page.goto('operator');
  await page.locator('#signin').click();
  await expect(page).toHaveURL(/127\.0\.0\.1:3411\/authorize/);
  await page.getByLabel('Account').selectOption(account);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#session-status')).toHaveText('Signed in.');
}

export async function j02Api(page: Page, path: string, body?: object, transport?: { bearer: string; signature?: string }) {
  return page.evaluate(async ({ path, body, transport }) => {
    const session = transport ? null : await (await fetch('/v1/auth/session')).json();
    const response = await fetch(path, {
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      credentials: transport ? 'omit' : 'same-origin',
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(transport ? { authorization: 'Bearer ' + transport.bearer,
          ...(transport.signature ? { 'x-hub-signature-256': transport.signature } : {}) }
          : body ? { 'X-CSRF-Token': session.csrfToken } : {}),
      },
    });
    return { status: response.status, body: await response.json() };
  }, { path, body, transport });
}

function codeLabel(body: { code?: unknown } | null | undefined): string {
  return typeof body?.code === 'string' && /^[A-Z][A-Z0-9_]{1,96}$/u.test(body.code) ? body.code : 'NO_ERROR_CODE';
}

test.skip(!process.env.COMMERCIAL_CONTINUITY_E2E, 'run with playwright.commercial-continuity.config.ts');

test('Marketing connects a signed Meta receipt to an existing Lead and records Qualification in React', async ({ page, browser }, testInfo) => {
  await j02SignIn(page, 'admin');
  const { leadConnectionId, formConnectionId, providerLeadId, formId } = j02BrowserMeta;
  const secret = process.env.QA_J02_WEBHOOK_SECRET;
  if (!secret) throw new Error('J02 webhook fixture was not provisioned');
  const enroll = async (connectionId: string) => {
    const grant = await j02Api(page, '/v1/integration/enrollments', { connectionId });
    expect(grant.status, 'Authenticated provider enrollment: ' + codeLabel(grant.body)).toBe(201);
    return grant.body;
  };
  const signedGrant = await enroll(leadConnectionId);
  const delivery = signJ02BrowserDelivery(secret);
  const observed = await j02Api(page, '/v1/hybrid/meta-lead-ads/fixture', {
    enrollmentId: signedGrant.enrollmentId, captureId: 'j02-browser-signed-' + crypto.randomUUID(),
    sequence: 1, payloadBase64: delivery.payloadBase64,
  }, { bearer: signedGrant.token, signature: delivery.signature });
  expect(observed.status, 'Signed provider delivery: ' + codeLabel(observed.body)).toBe(201);
  expect(observed.body).toMatchObject({ disposition: 'stored', completeness: 'UNKNOWN' });

  const formGrant = await enroll(formConnectionId);
  const discovery = await j02Api(page, '/v1/hybrid/meta-lead-ads/fixture/discover', {
    enrollmentId: formGrant.enrollmentId, captureId: 'j02-browser-discover-' + crypto.randomUUID(),
    sequence: 1, since: '2026-11-02T00:00:00.000Z', until: '2026-11-05T00:00:00.000Z',
  }, { bearer: formGrant.token });
  expect(discovery.status, 'Scoped form discovery: ' + codeLabel(discovery.body)).toBe(201);
  expect(discovery.body).toMatchObject({ disposition: 'stored', completeness: 'UNKNOWN' });
  expect(discovery.body.receiptId).not.toBe(observed.body.receiptId);

  const leadName = 'Synthetic J02 browser Lead';
  const created = await j02Api(page, '/v1/pilot/scenarios', {
    displayName: leadName, utterance: 'Initial independent manual enquiry',
    speaker: 'customer', connection: 'manual', externalRecordId: 'j02-browser-' + crypto.randomUUID(), isSynthetic: true,
  });
  expect(created.status, 'Initial synthetic existing Lead').toBe(201);
  const leadId = created.body.leadId as string;
  const leadPath = '/v1/pilot/leads/' + leadId;
  const before = await j02Api(page, leadPath);
  expect(before.status).toBe(200);

  await page.goto('app/#/leads/' + leadId + '/show');
  await expect(page.getByRole('heading', { name: leadName })).toBeVisible();
  const marketing = page.getByRole('region', { name: 'Marketing qualification' });
  const picker = marketing.getByLabel('Observation đã được scope');
  const observedOption = picker.getByRole('option', { name: new RegExp(providerLeadId + '.*' + observed.body.receiptId) });
  await expect(observedOption).toHaveCount(1);
  const nativeObservationId = await observedOption.getAttribute('value');
  expect(nativeObservationId).toBeTruthy();
  await picker.selectOption(nativeObservationId!);
  await marketing.getByLabel('Customer requirement / reason').fill('Parent requests Grade 6 English evening class.');
  const mutation = (relative: string) => page.waitForResponse(response =>
    new URL(response.url()).pathname === relative && response.request().method() === 'POST');
  const capture = async (active: Page, name: string) => {
    const path = testInfo.outputPath(name + '.png');
    await active.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };
  const [admitted, protectedContact, qualified] = await Promise.all([
    mutation('/v1/pilot/meta-observation-admissions'),
    mutation('/v1/pilot/meta-observation-admissions/contact'),
    mutation(leadPath + '/qualification'),
    marketing.getByRole('button', { name: 'Admission và ghi nhận qualification' }).click(),
  ]);
  expect(admitted.status()).toBe(201);
  expect(protectedContact.status()).toBe(201);
  expect(qualified.status()).toBe(201);
  const { record: admission } = await admitted.json();
  expect(admission).toMatchObject({ leadId, nativeObservationId, providerLeadId, receiptId: observed.body.receiptId });
  expect(admission.commercialEnvelopeId).not.toBe(before.body.sourceEnvelopeId);
  expect(await protectedContact.json()).toMatchObject({
    kind: 'email', provenance: { source: 'SIGNED_WEBHOOK', formId, nativeObservationId, receiptId: observed.body.receiptId },
  });
  const { record: qualification } = await qualified.json();
  expect(qualification).toMatchObject({
    leadId, nativeObservationId, providerLeadId, sourceEvidenceRef: admission.commercialEnvelopeId,
    decision: 'qualified', contactKind: 'email', contactValidity: 'valid',
  });

  await page.reload();
  await expect(marketing).toContainText('qualified');
  await expect(marketing).toContainText('contact email/valid');
  await expect(marketing).not.toContainText('@');
  const after = await j02Api(page, leadPath);
  expect(after.body).toMatchObject({ sourceEnvelopeId: before.body.sourceEnvelopeId, lead: { id: leadId, status: 'New' }, workItems: [], outcomes: [] });
  expect((await j02Api(page, leadPath + '/qualification')).body).toEqual({ item: qualification, completeness: 'UNKNOWN' });
  await capture(page, 'j02-marketing-qualification');

  await test.step('Respect Distribution refusal and carry admitted evidence through Sales and Manager review', async () => {
    const [proposal] = await Promise.all([
      mutation('/v1/distribution/proposals'),
      marketing.getByRole('button', { name: 'Tạo đề xuất phân phối' }).click(),
    ]);
    expect(proposal.status()).toBe(409);
    expect(await proposal.json()).toMatchObject({ code: 'EXISTING_OWNER_PRESENT' });
    await expect(marketing).toContainText(/already has|existing owner|EXISTING_OWNER_PRESENT/i);

    const baseURL = new URL('/v1/', page.url()).href;
    const salesContext = await browser.newContext({ baseURL });
    const managerContext = await browser.newContext({ baseURL });
    try {
      const sales = await salesContext.newPage();
      await j02SignIn(sales, 'recipient');
      const salesIdentity = (await j02Api(sales, '/v1/auth/session')).body.context;
      const submitDialog = async (active: Page, path: string, reason: string) => {
        const dialog = active.getByRole('dialog');
        await dialog.locator('#reason').fill(reason);
        const [response] = await Promise.all([
          active.waitForResponse(item => new URL(item.url()).pathname === path && item.request().method() === 'POST'),
          dialog.getByRole('button', { name: 'Ghi nhận', exact: true }).click(),
        ]);
        expect(response.status(), path).toBe(201);
        await expect(dialog).toHaveCount(0);
        return { request: response.request().postDataJSON(), result: await response.json() };
      };
      await page.getByRole('button', { name: 'Bàn giao Sales' }).click();
      const handoffDialog = page.getByRole('dialog');
      await handoffDialog.locator('#recipient').selectOption(salesIdentity.userId);
      const commercialContext = 'Grade 6 English evening class; confirm available times.';
      await handoffDialog.locator('#context').fill(commercialContext);
      await handoffDialog.locator('#action').fill('Confirm suitable class time');
      await expect(handoffDialog.getByRole('checkbox', { name: /Dẫn bằng chứng Meta/ })).toBeChecked();
      const handoff = await submitDialog(page, leadPath + '/commands/handoff', 'Send signed observation evidence to named Sales recipient.');
      expect(handoff.request.evidenceRef).toBe(admission.commercialEnvelopeId);
      expect(handoff.result).toMatchObject({ recipient: salesIdentity.userId, leadStatus: 'New' });

      await sales.goto('app/#/leads/' + leadId + '/show');
      await sales.getByRole('tab', { name: /Công việc/ }).click();
      await sales.getByRole('button', { name: 'Nhận bàn giao' }).click();
      const accepted = await submitDialog(sales, leadPath + '/commands/accept', 'Accepted responsibility by the named recipient.');
      expect(accepted.result).toMatchObject({ workItemId: handoff.result.workItemId, owner: salesIdentity.userId });
      await sales.getByRole('tab', { name: 'Ngữ cảnh', exact: true }).click();
      await expect(sales.getByText(commercialContext, { exact: true })).toBeVisible();
      const salesContact = sales.getByRole('region', { name: 'Liên hệ Sales được bảo vệ' });
      const [contextRead] = await Promise.all([
        sales.waitForResponse(item => new URL(item.url()).pathname === '/v1/pilot/meta-observation-admissions/contact'
          && item.request().method() === 'POST'),
        salesContact.getByRole('button', { name: 'Xem liên hệ giả lập' }).click(),
      ]);
      expect(contextRead.status()).toBe(201);
      const resolved = await contextRead.json();
      expect(resolved.provenance).toMatchObject({ receiptId: observed.body.receiptId, source: 'SIGNED_WEBHOOK' });
      await expect(salesContact).toContainText(resolved.value);
      await expect(salesContact).toContainText(observed.body.receiptId);
      await salesContact.getByRole('button', { name: 'Ẩn liên hệ giả lập' }).click();
      await expect(salesContact).not.toContainText(resolved.value);

      await sales.getByRole('button', { name: 'Bắt đầu liên hệ' }).click();
      await submitDialog(sales, leadPath + '/commands/advance', 'Begin contact follow-up.');
      await sales.getByRole('button', { name: 'Ghi nhận liên hệ' }).click();
      const contactDialog = sales.getByRole('dialog');
      await contactDialog.locator('#channel').selectOption('email');
      await contactDialog.locator('#claimedResult').selectOption('no-answer');
      await contactDialog.locator('#followUpImplication').fill('Check alternative session times.');
      const attempt = await submitDialog(sales, leadPath + '/contact-attempts', 'Record the synthetic human claim.');
      expect(attempt.request.evidenceRef).toBe(admission.commercialEnvelopeId);
      await sales.getByRole('button', { name: 'Chuyển sang theo dõi' }).click();
      await submitDialog(sales, leadPath + '/commands/advance', 'Continue the follow-up.');
      await sales.getByRole('button', { name: 'Tạo công việc' }).click();
      await sales.getByRole('dialog').locator('#action').fill('Share available English class times');
      const work = await submitDialog(sales, leadPath + '/next-actions', 'Follow-up after the recorded contact claim.');
      await sales.getByRole('tab', { name: /Công việc/ }).click();
      await expect(sales.getByText('Share available English class times', { exact: true })).toBeVisible();
      await capture(sales, 'j02-sales-follow-up');

      const manager = await managerContext.newPage();
      await j02SignIn(manager, 'bystander');
      await manager.goto('app/#/leads/' + leadId + '/show');
      await expect(manager.getByRole('heading', { name: leadName })).toBeVisible();
      await expect(manager.getByRole('button', { name: 'Bàn giao Sales' })).toBeDisabled();
      await manager.getByRole('tab', { name: /Lịch sử/ }).click();
      await expect(manager.getByTestId('lead-audit-timeline')).toContainText('Ghi nhận lần liên hệ');
      await manager.getByText('Xem dữ liệu kỹ thuật').click();
      const audit = manager.locator('pre').first();
      await expect(audit).toContainText('contact_attempt_recorded');
      await expect(audit).toContainText(work.result.workItemId);
      const finalLead = (await j02Api(manager, leadPath)).body;
      expect(finalLead).toMatchObject({ sourceEnvelopeId: before.body.sourceEnvelopeId, lead: { id: leadId, owner: salesIdentity.userId },
        handoff: { evidenceRefs: [expect.objectContaining({ envelopeId: admission.commercialEnvelopeId })] }, outcomes: [],
      });
      const contactHistory = (await j02Api(manager, leadPath + '/contact-attempts')).body;
      expect(contactHistory).toMatchObject({ items: [expect.objectContaining({ id: attempt.result.attemptId, evidenceRef: admission.commercialEnvelopeId, assertionStatus: 'claimed' })],
        truth: { revenueAttribution: { status: 'unknown' } },
      });
      await capture(manager, 'j02-manager-review');
    } finally {
      await salesContext.close();
      await managerContext.close();
    }
  });
});
