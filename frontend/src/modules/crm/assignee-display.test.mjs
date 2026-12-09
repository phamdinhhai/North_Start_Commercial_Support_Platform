import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssigneeDirectory,
  formatWorkspaceMemberLabel,
  isEducationProfile,
  isUuidLike,
  resolveAssigneeDisplayName,
  resolvePipelineHeading,
} from './assignee-display.ts';

test('isUuidLike distinguishes raw 36-char UUIDs from human-readable handles', () => {
  assert.equal(isUuidLike('70c79d5c-c908-4d84-bc31-0e8195c01a83'), true);
  assert.equal(isUuidLike('  4e391194-24c3-4cb6-9ee3-33f4c67e6eb7  '), true);
  assert.equal(isUuidLike('sales-owner'), false);
  assert.equal(isUuidLike('Nguyễn Minh Anh'), false);
  assert.equal(isUuidLike(null), false);
});

test('resolveAssigneeDisplayName renders authorized display names and friendly short-tag fallbacks instead of raw UUIDs', () => {
  const uuidKnown = '70c79d5c-c908-4d84-bc31-0e8195c01a83';
  const uuidRoleOnly = '4e391194-24c3-4cb6-9ee3-33f4c67e6eb7';
  const uuidUnknown = '894c2f94-1abe-43b2-a704-e752c0691596';

  const directory = buildAssigneeDirectory(
    [
      { userId: uuidKnown, role: 'sales', displayName: 'Nguyễn Minh Anh' },
      { userId: uuidRoleOnly, role: 'manager' },
      { userId: 'sales-fixture', role: 'sales', subject: 'sales-fixture' },
    ],
    { userId: uuidKnown, role: 'sales', displayName: 'Nguyễn Minh Anh' },
  );

  // Resolved display name with and without role
  assert.equal(resolveAssigneeDisplayName(uuidKnown, directory), 'Nguyễn Minh Anh');
  assert.equal(
    resolveAssigneeDisplayName(uuidKnown, directory, { includeRole: true }),
    'Nguyễn Minh Anh · Sales',
  );
  assert.equal(
    resolveAssigneeDisplayName(uuidKnown, directory, { currentUserId: uuidKnown }),
    'Nguyễn Minh Anh (Bạn)',
  );

  // Raw UUID with known role falls back to Role + short tag (never 36-char UUID)
  const roleFallback = resolveAssigneeDisplayName(uuidRoleOnly, directory, { includeRole: true });
  assert.equal(roleFallback, 'Manager #4e3911');
  assert.equal(roleFallback.includes(uuidRoleOnly), false);

  // Unlisted raw UUID falls back to Nhân sự + short tag (never 36-char UUID)
  const unknownFallback = resolveAssigneeDisplayName(uuidUnknown, directory);
  assert.equal(unknownFallback, 'Nhân sự #894c2f');
  assert.equal(unknownFallback.includes(uuidUnknown), false);

  // Non-UUID fixture handle stays readable
  assert.equal(resolveAssigneeDisplayName('sales-fixture', directory, { includeRole: true }), 'sales-fixture · Sales');

  // Empty / null uses emptyLabel
  assert.equal(resolveAssigneeDisplayName(null, directory), 'Chưa phân công');
  assert.equal(
    resolveAssigneeDisplayName(undefined, directory, { emptyLabel: 'Chưa phân công (UNKNOWN)' }),
    'Chưa phân công (UNKNOWN)',
  );
});

test('formatWorkspaceMemberLabel prefers authorized display name or matched invitation name over raw UUID subject', () => {
  const uuidSub = '70c79d5c-c908-4d84-bc31-0e8195c01a83';
  assert.equal(
    formatWorkspaceMemberLabel({ userId: uuidSub, baseRole: 'admin', subject: uuidSub, displayName: 'Trần Lan Anh' }),
    'Trần Lan Anh',
  );
  assert.equal(
    formatWorkspaceMemberLabel({ userId: uuidSub, baseRole: 'sales', subject: uuidSub }, 'Lê Minh Khoa'),
    'Lê Minh Khoa',
  );
  assert.equal(
    formatWorkspaceMemberLabel({ userId: uuidSub, baseRole: 'manager', subject: uuidSub }),
    'Manager #70c79d',
  );
  assert.equal(
    formatWorkspaceMemberLabel({ userId: 'admin-1', baseRole: 'admin', subject: 'admin-1' }),
    'admin-1',
  );
});

test('resolvePipelineHeading adapts dynamically between General Sales, custom pipelines, and Education templates', () => {
  assert.equal(isEducationProfile({ templateKey: 'general-sales-default' }), false);
  assert.equal(isEducationProfile({ templateKey: 'education_telesales_l0_l8' }), true);
  assert.equal(isEducationProfile({ starterKitKey: 'education-admissions' }), true);

  assert.equal(
    resolvePipelineHeading({ templateKey: 'general-sales-default' }, 'Standard Sales Pipeline'),
    'Pipeline & Cơ hội kinh doanh',
  );
  assert.equal(
    resolvePipelineHeading({ templateKey: 'b2b-consultative' }, 'B2B Enterprise Pipeline'),
    'B2B Enterprise Pipeline',
  );
  assert.equal(
    resolvePipelineHeading({ templateKey: 'education-admissions' }, 'Standard Sales Pipeline'),
    'Pipeline Tuyển sinh & Cơ hội',
  );
  assert.equal(resolvePipelineHeading(null, null), 'Pipeline & Cơ hội kinh doanh');
});
