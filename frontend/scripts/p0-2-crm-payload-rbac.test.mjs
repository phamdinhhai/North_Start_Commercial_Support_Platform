import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const repoRoot = resolve(root, '..');

test('GRAND-REVIEW P0-2: LeadCreate sourceChannel enum, utterance requirement, and customFieldValues align with backend validateIntakeBody', async () => {
  const contracts = await import(new URL('../src/modules/crm/crm-payload-contracts.ts', import.meta.url));
  const backendValidation = readFileSync(
    resolve(repoRoot, 'product/src/application/crm/native-crm.validation.ts'),
    'utf8',
  );
  const leadCreate = readFileSync(resolve(root, 'src/modules/crm/LeadCreate.tsx'), 'utf8');

  // Extract backend CrmSourceChannel allowlist from native-crm.validation.ts
  const match = backendValidation.match(/const SOURCE_CHANNELS = new Set<CrmSourceChannel>\(\[([\s\S]*?)\]\);/);
  assert.ok(match, 'Backend SOURCE_CHANNELS allowlist must exist in native-crm.validation.ts');
  const backendChannels = [...match[1].matchAll(/'([a-z0-9_]+)'/g)].map(m => m[1]);
  assert.ok(backendChannels.length > 0, 'Backend SOURCE_CHANNELS must not be empty');

  // Every frontend sourceChannel option must be accepted by backend validator
  const frontendChannels = contracts.CRM_SOURCE_CHANNELS.map(([val]) => val);
  for (const ch of frontendChannels) {
    assert.ok(
      backendChannels.includes(ch),
      `Frontend sourceChannel '${ch}' is not in backend SOURCE_CHANNELS (${backendChannels.join(', ')})`,
    );
  }
  assert.deepEqual([...frontendChannels].sort(), [...backendChannels].sort());

  // Legacy invalid channel values must be rejected by builder
  for (const legacy of ['phone_inbound', 'facebook_messenger', 'website_form', 'meta_lead_ads', 'tiktok_lead', 'referral', 'other']) {
    const res = contracts.buildManualLeadIntakePayload({
      displayName: 'Trần Minh Khang',
      sourceChannel: legacy,
      utterance: 'Cần tư vấn khóa IELTS 6.5',
    });
    assert.equal(res.ok, false, `Legacy invalid sourceChannel '${legacy}' must be rejected`);
  }

  // Missing utterance must fail closed (I-12 raw evidence required by validateIntakeBody)
  const missingUtterance = contracts.buildManualLeadIntakePayload({
    displayName: 'Trần Minh Khang',
    sourceChannel: 'walk_in',
    utterance: '   ',
  });
  assert.equal(missingUtterance.ok, false);

  // Valid manual intake emits customFieldValues (not customFields) and preserves backend shape
  const built = contracts.buildManualLeadIntakePayload({
    displayName: '  Trần Minh Khang ',
    sourceChannel: 'hotline',
    phone: '0912 345 678',
    email: 'khang@example.com',
    utterance: '  Muốn học lớp IELTS 6.5 buổi tối  ',
    currentLevel: 'A2',
    targetCourse: 'IELTS 6.5',
    learningGoal: 'Du học',
    preferredSchedule: 'Tối 2-4-6',
    expectedStartDate: '2026-09-01',
    createDeal: true,
    expectedValueMinor: '12000000',
  });
  assert.equal(built.ok, true);
  assert.deepEqual(built.payload, {
    intakeMode: 'manual_capture',
    displayName: 'Trần Minh Khang',
    sourceChannel: 'hotline',
    utterance: 'Muốn học lớp IELTS 6.5 buổi tối',
    phone: '0912 345 678',
    email: 'khang@example.com',
    customFieldValues: {
      current_level: 'A2',
      target_course: 'IELTS 6.5',
      learning_goal: 'Du học',
      preferred_schedule: 'Tối 2-4-6',
      expected_start_date: '2026-09-01',
    },
    createDeal: true,
    expectedValueMinor: 12000000,
  });
  assert.equal('customFields' in built.payload, false);

  // LeadCreate markup requires utterance and uses CRM_SOURCE_CHANNELS + buildManualLeadIntakePayload
  assert.match(leadCreate, /id="intake-utterance"\s+required/);
  assert.match(leadCreate, /CRM_SOURCE_CHANNELS/);
  assert.match(leadCreate, /buildManualLeadIntakePayload/);
  assert.doesNotMatch(leadCreate, /phone_inbound|facebook_messenger|website_form|meta_lead_ads|tiktok_lead/);
});

test('GRAND-REVIEW P0-2: CustomerDirectoryPage createCustomer sends contactPoints (not channels) aligned with validateCreateCustomerBody', async () => {
  const contracts = await import(new URL('../src/modules/crm/crm-payload-contracts.ts', import.meta.url));
  const customerPage = readFileSync(resolve(root, 'src/modules/crm/CustomerDirectoryPage.tsx'), 'utf8');

  const built = contracts.buildCreateCustomerPayload({
    displayName: '  Nguyễn Thị Lan ',
    phone: '0912345678',
    email: 'lan@example.com',
    zaloHandle: 'zalo-lan-01',
    facebookHandle: 'fb.lan.01',
  });
  assert.equal(built.ok, true);
  assert.deepEqual(built.payload, {
    displayName: 'Nguyễn Thị Lan',
    phone: '0912345678',
    email: 'lan@example.com',
    contactPoints: [
      { kind: 'zalo', value: 'zalo-lan-01', isPrimary: false },
      { kind: 'facebook', value: 'fb.lan.01', isPrimary: false },
    ],
  });
  assert.equal('channels' in built.payload, false);

  // When phone/email are absent, first social contactPoint becomes isPrimary: true
  const socialOnly = contracts.buildCreateCustomerPayload({
    displayName: 'Phụ huynh Minh',
    zaloHandle: 'zalo-minh',
  });
  assert.equal(socialOnly.ok, true);
  assert.deepEqual(socialOnly.payload.contactPoints, [
    { kind: 'zalo', value: 'zalo-minh', isPrimary: true },
  ]);

  assert.match(customerPage, /buildCreateCustomerPayload/);
  assert.doesNotMatch(customerPage, /channels\.push/);
});

test('GRAND-REVIEW P0-2: CustomerDirectoryPage link-lead requires evidenceRef and RBAC aligns with NativeCrmService', async () => {
  const contracts = await import(new URL('../src/modules/crm/crm-payload-contracts.ts', import.meta.url));
  const customerPage = readFileSync(resolve(root, 'src/modules/crm/CustomerDirectoryPage.tsx'), 'utf8');
  const leadId = '00000000-0000-4000-8000-000000000042';

  // Link without evidenceRef fails closed (validateLinkLeadBody requires evidenceRef)
  const missingEvidence = contracts.buildCustomerLeadLinkPayload({
    mode: 'link',
    leadId,
    reason: 'Verified same phone on call',
    evidenceRef: '   ',
  });
  assert.equal(missingEvidence.ok, false);

  // Link with evidenceRef succeeds with exact backend shape
  const validLink = contracts.buildCustomerLeadLinkPayload({
    mode: 'link',
    leadId,
    reason: 'Verified same phone on call',
    evidenceRef: 'call-log-2026-12-08',
  });
  assert.equal(validLink.ok, true);
  assert.equal(validLink.endpoint, 'link-lead');
  assert.deepEqual(validLink.payload, {
    leadId,
    reason: 'Verified same phone on call',
    evidenceRef: 'call-log-2026-12-08',
  });

  // Unlink requires only leadId + reason (I-05 reversible)
  const validUnlink = contracts.buildCustomerLeadLinkPayload({
    mode: 'unlink',
    leadId,
    reason: 'Shared guardian phone',
  });
  assert.equal(validUnlink.ok, true);
  assert.equal(validUnlink.endpoint, 'unlink-lead');
  assert.deepEqual(validUnlink.payload, {
    leadId,
    reason: 'Shared guardian phone',
  });

  // Role matrix matches NativeCrmService & CrmOperationsService (ADR-006 / ADR-012 / I-09)
  assert.deepEqual(contracts.resolveCustomerDirectoryCapabilities('admin'), {
    canViewDirectory: true,
    canCreateCustomer: true,
    canManageLinks: true,
    canCreateRepeatEpisode: true,
  });
  assert.deepEqual(contracts.resolveCustomerDirectoryCapabilities('manager'), {
    canViewDirectory: true,
    canCreateCustomer: true,
    canManageLinks: true,
    canCreateRepeatEpisode: true,
  });
  assert.deepEqual(contracts.resolveCustomerDirectoryCapabilities('sales'), {
    canViewDirectory: false,
    canCreateCustomer: true,
    canManageLinks: false,
    canCreateRepeatEpisode: true,
  });
  assert.deepEqual(contracts.resolveCustomerDirectoryCapabilities('viewer'), {
    canViewDirectory: false,
    canCreateCustomer: false,
    canManageLinks: false,
    canCreateRepeatEpisode: false,
  });

  // CustomerDirectoryPage gates /v1/crm/customers fetch & link/unlink buttons on manager/admin and renders evidenceRef input
  assert.match(customerPage, /resolveCustomerDirectoryCapabilities/);
  assert.match(customerPage, /const queryPath = canViewDirectory/);
  assert.match(customerPage, /canManageLinks && linkDialog\?\.mode === 'link'/);
  assert.match(customerPage, /id="link-evidence-ref"/);
  assert.match(customerPage, /buildCustomerLeadLinkPayload/);
});
