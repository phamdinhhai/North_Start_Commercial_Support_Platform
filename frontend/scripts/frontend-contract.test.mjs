import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

test('frontend build contract uses the North Start same-origin base', () => {
  const index = readFileSync(resolve(root, 'index.html'), 'utf8');
  const vite = readFileSync(resolve(root, 'vite.config.ts'), 'utf8');
  const packageJson = readFileSync(resolve(root, 'package.json'), 'utf8');
  assert.match(index, /id=["']root["']/);
  assert.match(vite, /base:\s*["']\/v1\/app\/["']/);
  assert.match(vite, /proxy:\{['"]\/v1['"]:\{target:backendUrl/);
  assert.match(vite, /bypass:\(req\)=>req\.url\?\.startsWith\('\/v1\/app\/'\)/);
  assert.match(vite, /NORTH_START_BACKEND_URL/);
  assert.match(packageJson, /"dev:pilot":\s*"vite --host 127\.0\.0\.1 --port 5173"/);
});

test('frontend source retains the protected route and provider boundary', () => {
  assert.ok(existsSync(resolve(root, 'src/App.tsx')));
  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  assert.match(app, /SessionProvider/);
  assert.match(app, /CoreAdminContext/);
  assert.match(provider, /credentials:\s*["']same-origin["']/);
  assert.match(provider, /X-CSRF-Token/);
});

test('attention read panel uses read-only same-origin API and stays free of CE-1 or distribution mutations', () => {
  const panel = readFileSync(resolve(root, 'src/modules/inbox/AttentionReadPanel.tsx'), 'utf8');
  const inbox = readFileSync(resolve(root, 'src/modules/inbox/InboxPage.tsx'), 'utf8');
  assert.match(panel, /\/v1\/attention\/obligations\?limit=25/);
  assert.doesNotMatch(panel, /method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i);
  assert.doesNotMatch(panel, /\/v1\/pilot\/leads|distribution/i);
  assert.match(inbox, /AttentionReadPanel/);
});

test('lead detail invokes existing pilot read and governed command paths', () => {
  const detail = readFileSync(resolve(root, 'src/modules/crm/LeadDetail.tsx'), 'utf8');
  assert.match(detail, /\/v1\/pilot\/leads\/.*encodeURIComponent\(id\)/);
  assert.match(detail, /\/contact-attempts/);
  assert.match(detail, /\/next-actions/);
  assert.match(detail, /\/commands\/handoff/);
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  assert.match(provider, /expectedVersion:version/);
  assert.match(detail, /Không có tin nhắn nào được gửi/);
});

test('source evidence and manager review stay on existing authorized APIs', () => {
  const source = readFileSync(resolve(root, 'src/modules/crm/SourceAssociationPanel.tsx'), 'utf8');
  const reports = readFileSync(resolve(root, 'src/modules/settings/ReportsPage.tsx'), 'utf8');
  assert.match(source, /source-integrations\/leads\/\$\{leadId\}\/evidence/);
  assert.match(source, /data-testid="source-evidence-list"/);
  assert.match(source, /append-only/);
  assert.match(reports, /\/v1\/pilot\/manager-exceptions/);
  assert.match(reports, /Mở hồ sơ/);
});

test('reports page keeps classification, cursor pagination, and read-only safeguards', () => {
  const reports = readFileSync(resolve(root, 'src/modules/settings/ReportsPage.tsx'), 'utf8');
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  assert.match(reports, /classification: Classification/);
  assert.match(reports, /value="real"/);
  assert.match(reports, /value="synthetic"/);
  assert.match(reports, /value="unknown"/);
  assert.match(reports, /value="all"/);
  assert.match(reports, /params\.set\('after', cursor\)/);
  assert.match(reports, /setCursors\(\[undefined\]\)/);
  assert.match(reports, /setCursors\(\[undefined\]\);\s*setClassification\(value\)/);
  assert.match(reports, /encodeURIComponent\(row\.leadId\)/);
  assert.match(reports, /tối đa \{data\.scannedLeads\}/);
  assert.match(reports, /UNKNOWN/i);
  assert.doesNotMatch(reports, /method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i);
  assert.match(provider, /cache:'no-store'/);
  assert.match(reports, /canManage\(session\)/);
});
