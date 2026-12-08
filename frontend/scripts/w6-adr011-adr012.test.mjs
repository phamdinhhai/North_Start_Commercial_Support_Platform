import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

test('W6 CustomerDirectoryPage mounts ADR-012 OrganizationIdentityPanel with reversible unlink and SHARED_GUARDIAN_PHONE', () => {
  const directory = readFileSync(resolve(root, 'src/modules/crm/CustomerDirectoryPage.tsx'), 'utf8');
  const panel = readFileSync(resolve(root, 'src/modules/crm/OrganizationIdentityPanel.tsx'), 'utf8');

  assert.match(directory, /OrganizationIdentityPanel/);
  assert.match(panel, /\/v1\/crm\/organizations/);
  assert.match(panel, /\/v1\/crm\/identity\/candidates/);
  assert.match(panel, /\/v1\/crm\/identity\/links/);
  assert.match(panel, /SHARED_GUARDIAN_PHONE/);
  assert.match(panel, /Unlink \/ Undo/);
  assert.match(panel, /<div aria-live="polite" aria-atomic="true">/);
  assert.doesNotMatch(panel, /<div role="status" aria-live="polite">/);
});

test('W6 StatusBadge supports canonical ADR-011 FollowUp state cleanly', () => {
  const shared = readFileSync(resolve(root, 'src/app/shared.tsx'), 'utf8');
  assert.match(shared, /FollowUp/);
});
