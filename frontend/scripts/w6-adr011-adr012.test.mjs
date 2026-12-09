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

test('GR07-F05 north-start.tsx contains clean UTF-8 Vietnamese copy without mojibake', () => {
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  assert.doesNotMatch(provider, /[ÃÄÆĂ]|áº|á»|â€/);
  assert.match(provider, /Đang kiểm tra phiên North Start…/);
  assert.match(provider, /Phiên hoặc workspace đã thay đổi\./);
  assert.match(provider, /Yêu cầu không thành công\./);
  assert.match(provider, /Đăng nhập lại\./);
});

test('GR07-F04 LeadDetail and SmartViewsBar support FollowUp/Follow-up, conditional copy, and gated LeadQualificationPanel', () => {
  const leadDetail = readFileSync(resolve(root, 'src/modules/crm/LeadDetail.tsx'), 'utf8');
  const smartViewsBar = readFileSync(resolve(root, 'src/modules/crm/SmartViewsBar.tsx'), 'utf8');

  assert.match(leadDetail, /\['FollowUp','Follow-up','Unknown'\]\.includes\(d\.lead\.status\)/);
  assert.match(leadDetail, /detail\.isSynthetic \? 'Thao tác trên Lead giả lập' : 'Thao tác trên Lead vận hành'/);
  assert.match(leadDetail, /\(d\.isSynthetic \|\| Boolean\(qualification\?\.item\)\) && <LeadQualificationPanel/);

  assert.match(smartViewsBar, /value="FollowUp"/);
  assert.match(smartViewsBar, /value="Follow-up"/);
  assert.match(smartViewsBar, /value === 'Follow-up' \? 'FollowUp' : value/);
});
