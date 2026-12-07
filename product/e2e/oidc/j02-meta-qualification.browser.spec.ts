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

test.skip(!process.env.COMMERCIAL_CONTINUITY_E2E, 'run with playwright.commercial-continuity.config.ts');

test('Marketing connects a signed Meta receipt to an existing Lead and records Qualification in React', async ({ page }, testInfo) => {
  await j02SignIn(page, 'admin');
  const { leadConnectionId, formConnectionId, providerLeadId, formId } = j02BrowserMeta;
  const secret = process.env.QA_J02_WEBHOOK_SECRET;
  if (!secret) throw new Error('J02 webhook fixture was not provisioned');
  const enroll = async (connectionId: string) => {
    const grant = await j02Api(page, '/v1/integration/enrollments', { connectionId });
    expect(grant.status, 'Authenticated provider enrollment').toBe(201);
    return grant.body;
  };
  const signedGrant = await enroll(leadConnectionId);
  const delivery = signJ02BrowserDelivery(secret);
  const observed = await j02Api(page, '/v1/hybrid/meta-lead-ads/fixture', {
    enrollmentId: signedGrant.enrollmentId, captureId: 'j02-browser-signed-' + crypto.randomUUID(),
    sequence: 1, payloadBase64: delivery.payloadBase64,
  }, { bearer: signedGrant.token, signature: delivery.signature });
  expect(observed.status, 'Signed provider delivery').toBe(201);
  expect(observed.body).toMatchObject({ disposition: 'stored', completeness: 'UNKNOWN' });

  const formGrant = await enroll(formConnectionId);
  const discovery = await j02Api(page, '/v1/hybrid/meta-lead-ads/fixture/discover', {
    enrollmentId: formGrant.enrollmentId, captureId: 'j02-browser-discover-' + crypto.randomUUID(),
    sequence: 1, since: '2026-11-02T00:00:00Z', until: '2026-11-05T00:00:00Z',
  }, { bearer: formGrant.token });
  expect(discovery.status, 'Scoped form discovery').toBe(201);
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
  await testInfo.attach('j02-marketing-qualification', { body: await page.screenshot(), contentType: 'image/png' });
});
