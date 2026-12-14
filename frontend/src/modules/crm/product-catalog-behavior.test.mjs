import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const catalogPath = resolve(import.meta.dirname, 'ProductCatalogPage.tsx');
const eduPipelinePath = resolve(import.meta.dirname, 'EducationPipelinePage.tsx');

test('ProductCatalogPage formats minor units safely, resets statusFilter, fences workspace/overlapping price-history requests, and allows read-only history view (GR02-F-03/C-01)', () => {
  const src = readFileSync(catalogPath, 'utf8');
  assert.match(src, /formatPriceMinorAmount\(row\.priceMinor,\s*row\.currency\)/, 'Price history dialog must format minor units via formatPriceMinorAmount (no raw 100x USD bug)');
  assert.doesNotMatch(src, /row\.priceMinor\.toLocaleString/, 'Must not render raw minor units');
  assert.match(src, /setHistory\(null\);\s*\r?\n\s*setHistoryName\(''\);/, 'Workspace generation change must clear price-history modal state');
  assert.match(src, /historyRequestSeq\.current/, 'Overlapping price-history requests must be fenced by sequence counter');
  assert.match(src, /encodeURIComponent\(id\)/, 'Price-history URL must encode product id');
  assert.match(src, /setSearchQuery\(''\);\s*setCategoryFilter\('all'\);\s*setStatusFilter\('all'\);/, 'Filter reset must clear search, category, and statusFilter');
  assert.match(src, /data-testid=\{`price-history-\$\{rowKey\}`\}/, 'Price history button must remain available for read-only roles');
});

test('EducationPipelinePage restricts seed-education catalog CTA to education workspaces (GR02-F-05)', () => {
  const src = readFileSync(eduPipelinePath, 'utf8');
  assert.match(src, /\{canManage && isEducationWorkspace && \(/, 'seed-education button must not appear on General Sales workspaces');
});
