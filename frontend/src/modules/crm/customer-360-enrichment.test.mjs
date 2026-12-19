import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(resolve(here, file), 'utf8');

test('Customer360RecordWorkspace renders avatar, profile attributes, channel identities, and wires conversations tab to timeline API', () => {
  const ws = read('Customer360RecordWorkspace.tsx');
  const lines = ws.split(/\r?\n/).length;
  assert.ok(lines < 500, `Customer360RecordWorkspace.tsx must be <500 lines, got ${lines}`);
  assert.doesNotMatch(ws, /\b(localStorage|sessionStorage)\b/);

  assert.match(ws, /<CustomerAvatar/);
  assert.match(ws, /customer\.gender/);
  assert.match(ws, /customer\.birthday/);
  assert.match(ws, /customer\.livesIn/);
  assert.match(ws, /customer\.levelName/);
  assert.match(ws, /customer\.orderCount/);
  assert.match(ws, /customer\.purchasedAmount/);
  assert.match(ws, /data-testid="c360-channel-identity-badge"/);
  assert.match(ws, /\/v1\/crm\/customers\/\$\{encodeURIComponent\(customerId\)\}\/timeline/);
  assert.match(ws, /data-testid="c360-conversations-list"/);
  assert.match(ws, /to=\{`\/inbox\?conversationId=\$\{encodeURIComponent\(conv\.conversationId\)\}`\}/);
});

test('Customer360MediaAndNotesTab maps assetState cleanly without invalid availability prop and supports /v1/media/ stream', () => {
  const tab = read('Customer360MediaAndNotesTab.tsx');
  const lines = tab.split(/\r?\n/).length;
  assert.ok(lines < 500, `Customer360MediaAndNotesTab.tsx must be <500 lines, got ${lines}`);

  assert.match(tab, /assetState:\s*normalizeAssetState\(m\.state\)/);
  assert.match(tab, /streamUrl:\s*m\.streamUrl/);
  assert.doesNotMatch(tab, /availability:\s*m\.state/);
});

test('CustomerDirectoryPage supports customerId query param deep linking from Inbox and stays <500 lines', () => {
  const dir = read('CustomerDirectoryPage.tsx');
  const lines = dir.split(/\r?\n/).length;
  assert.ok(lines < 500, `CustomerDirectoryPage.tsx must be <500 lines, got ${lines}`);
  assert.match(dir, /useSearchParams/);
  assert.match(dir, /searchParams\.get\('customerId'\)/);
});
