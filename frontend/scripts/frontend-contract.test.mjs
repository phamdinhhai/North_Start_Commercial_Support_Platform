import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  alignDevProxyRequestOrigin,
  parsePilotBackendOrigin,
  resolveDevProxyOrigin,
} from './pilot-proxy-origin.mjs';

const root = resolve(import.meta.dirname, '..');

test('frontend build contract uses the North Start same-origin base', () => {
  const index = readFileSync(resolve(root, 'index.html'), 'utf8');
  const vite = readFileSync(resolve(root, 'vite.config.ts'), 'utf8');
  const packageJson = readFileSync(resolve(root, 'package.json'), 'utf8');
  assert.match(index, /id=["']root["']/);
  assert.match(vite, /base:\s*["']\/v1\/app\/["']/);
  assert.match(vite, /proxy:\{['"]\/v1['"]:\{target:backendUrl/);
  assert.match(vite, /bypass:\(req\)=>req\.url\?\.startsWith\('\/v1\/app\/'\)/);
  assert.match(vite, /alignDevProxyRequestOrigin/);
  assert.match(vite, /NORTH_START_BACKEND_URL/);
  assert.match(packageJson, /"dev:pilot":\s*"vite --host 127\.0\.0\.1 --port 5173"/);
});

test('local pilot dev proxy aligns Origin strictly for same-origin loopback dev requests', () => {
  assert.equal(parsePilotBackendOrigin(undefined), 'http://127.0.0.1:3000');
  assert.equal(parsePilotBackendOrigin('http://127.0.0.1:41234'), 'http://127.0.0.1:41234');
  assert.equal(parsePilotBackendOrigin('http://localhost:3100'), 'http://localhost:3100');
  for (const invalid of [
    'https://evil.example',
    'http://10.0.0.5:3000',
    'http://127.0.0.1:3000/v1',
    'http://127.0.0.1:3000?x=1',
    'http://user:pass@127.0.0.1:3000',
    'javascript:alert(1)',
  ]) {
    assert.throws(() => parsePilotBackendOrigin(invalid), /loopback origin/i);
  }

  // Exact match between loopback dev Origin and Host aligns to the configured backend origin.
  assert.equal(
    resolveDevProxyOrigin('http://127.0.0.1:5179', '127.0.0.1:5179', 'http://127.0.0.1:41234'),
    'http://127.0.0.1:41234',
  );
  assert.equal(
    resolveDevProxyOrigin('http://localhost:5173', 'localhost:5173', 'http://127.0.0.1:3000'),
    'http://127.0.0.1:3000',
  );

  // Cross-origin, different-port, missing, malformed, or non-loopback requests are NEVER aligned.
  for (const [origin, host, backend] of [
    [undefined, '127.0.0.1:5179', 'http://127.0.0.1:41234'],
    ['null', '127.0.0.1:5179', 'http://127.0.0.1:41234'],
    ['https://evil.invalid', '127.0.0.1:5179', 'http://127.0.0.1:41234'],
    ['http://127.0.0.1:9999', '127.0.0.1:5179', 'http://127.0.0.1:41234'],
    ['http://localhost:5179', '127.0.0.1:5179', 'http://127.0.0.1:41234'],
    ['https://127.0.0.1:5179', '127.0.0.1:5179', 'http://127.0.0.1:41234'],
    ['http://127.0.0.1:5179/v1/app', '127.0.0.1:5179', 'http://127.0.0.1:41234'],
    ['http://evil.invalid:5179', 'evil.invalid:5179', 'http://127.0.0.1:41234'],
    ['http://127.0.0.1:5179', '127.0.0.1:5179/path', 'http://127.0.0.1:41234'],
    ['http://127.0.0.1:5179', '127.0.0.1:5179', 'https://evil.invalid'],
  ]) {
    assert.equal(resolveDevProxyOrigin(origin, host, backend), undefined);
  }

  const forwarded = new Map();
  alignDevProxyRequestOrigin(
    { setHeader: (k, v) => forwarded.set(k, v) },
    { headers: { origin: 'http://127.0.0.1:5179', host: '127.0.0.1:5179' } },
    'http://127.0.0.1:41234',
  );
  assert.equal(forwarded.get('origin'), 'http://127.0.0.1:41234');

  const untouched = new Map();
  alignDevProxyRequestOrigin(
    { setHeader: (k, v) => untouched.set(k, v) },
    { headers: { origin: 'https://evil.invalid', host: '127.0.0.1:5179' } },
    'http://127.0.0.1:41234',
  );
  assert.equal(untouched.size, 0);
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

test('attention panel uses scoped Attention APIs and stays free of CE-1 or distribution mutations', () => {
  const panel = readFileSync(resolve(root, 'src/modules/inbox/AttentionReadPanel.tsx'), 'utf8');
  const inbox = readFileSync(resolve(root, 'src/modules/inbox/InboxPage.tsx'), 'utf8');
  assert.match(panel, /\/v1\/attention\/obligations\?limit=25/);
  assert.match(panel, /\/v1\/attention\/obligations\/\$\{encodeURIComponent\(item\.obligationId\)\}\/(archive|reopen|resolve-reconciliation)/);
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
  assert.match(reports, /\/v1\/distribution\/proposals/);
  assert.doesNotMatch(reports, /\/v1\/pilot\/leads|ownerUserId|RecipientAcceptance/i);
  assert.match(provider, /cache:'no-store'/);
  assert.match(reports, /canManage\(session\)/);
});

test('source association authority guards admin mutations by owner and fails closed before click', async () => {
  const authority = await import(new URL('../src/modules/crm/source-association-authority.ts', import.meta.url));
  const adminOwnedTarget = { leadId: 'lead-target-owned', displayName: 'Target Owned', ownerUserId: 'admin-1' };
  const recipientOwnedTarget = { leadId: 'lead-target-recipient', displayName: 'Target Recipient', ownerUserId: 'sales-recipient' };
  const unknownOwnerTarget = { leadId: 'lead-target-unknown', displayName: 'Target Unknown' };

  const authorized = authority.evaluateTargetLinkAuthority({
    role: 'admin',
    actorUserId: 'admin-1',
    currentLeadOwnerUserId: 'admin-1',
    targetLead: adminOwnedTarget,
  });
  assert.equal(authorized.canMutate, true);
  assert.equal(authorized.reasonCode, 'AUTHORIZED');

  const blockedRecipientTarget = authority.evaluateTargetLinkAuthority({
    role: 'admin',
    actorUserId: 'admin-1',
    currentLeadOwnerUserId: 'admin-1',
    targetLead: recipientOwnedTarget,
  });
  assert.equal(blockedRecipientTarget.canMutate, false);
  assert.equal(blockedRecipientTarget.reasonCode, 'TARGET_NOT_OWNER');
  assert.match(blockedRecipientTarget.message, /sales-recipient/);

  const blockedUnknownTarget = authority.evaluateTargetLinkAuthority({
    role: 'admin',
    actorUserId: 'admin-1',
    currentLeadOwnerUserId: 'admin-1',
    targetLead: unknownOwnerTarget,
  });
  assert.equal(blockedUnknownTarget.canMutate, false);
  assert.equal(blockedUnknownTarget.reasonCode, 'TARGET_OWNER_UNKNOWN');
  assert.match(blockedUnknownTarget.message, /UNKNOWN/);

  const blockedCurrentLeadNotOwner = authority.evaluateCurrentLeadSourceAuthority({
    role: 'admin',
    actorUserId: 'admin-1',
    currentLeadOwnerUserId: 'sales-recipient',
  });
  assert.equal(blockedCurrentLeadNotOwner.canMutate, false);
  assert.equal(blockedCurrentLeadNotOwner.reasonCode, 'CURRENT_LEAD_NOT_OWNER');

  const blockedCurrentLeadUnknownOwner = authority.evaluateCurrentLeadSourceAuthority({
    role: 'admin',
    actorUserId: 'admin-1',
    currentLeadOwnerUserId: undefined,
  });
  assert.equal(blockedCurrentLeadUnknownOwner.canMutate, false);
  assert.equal(blockedCurrentLeadUnknownOwner.reasonCode, 'CURRENT_LEAD_OWNER_UNKNOWN');

  const blockedNonAdmin = authority.evaluateTargetLinkAuthority({
    role: 'sales',
    actorUserId: 'sales-recipient',
    currentLeadOwnerUserId: 'sales-recipient',
    targetLead: recipientOwnedTarget,
  });
  assert.equal(blockedNonAdmin.canMutate, false);
  assert.equal(blockedNonAdmin.reasonCode, 'NOT_ADMIN');

  assert.match(authority.formatSourceAssociationOptionLabel(adminOwnedTarget, 'admin-1'), /bạn sở hữu/);
  assert.match(authority.formatSourceAssociationOptionLabel(recipientOwnedTarget, 'admin-1'), /sales-recipient/);
  assert.match(authority.formatSourceAssociationOptionLabel(unknownOwnerTarget, 'admin-1'), /UNKNOWN/);

  const notOwnerMessage = authority.formatSourceAssociationCommandError({
    status: 403,
    body: { code: 'NOT_OWNER' },
  });
  assert.match(notOwnerMessage, /403 NOT_OWNER/);
});

test('ConnectWizard aligns Pancake account-first auth, fallback connect, and sync contract with secret safety', () => {
  const wizard = readFileSync(resolve(root, 'src/modules/integrations/ConnectWizard.tsx'), 'utf8');
  const authStep = readFileSync(resolve(root, 'src/modules/integrations/AccountAuthStep.tsx'), 'utf8');
  const helpers = readFileSync(resolve(root, 'src/modules/integrations/connect-wizard-helpers.ts'), 'utf8');
  const integrationsPage = readFileSync(resolve(root, 'src/modules/integrations/IntegrationsPage.tsx'), 'utf8');
  assert.match(wizard, /PANCAKE_PAGE_TOKEN_CONNECTOR_ID\s*=\s*'pancake-page-token-api'/);
  assert.match(wizard, /\/v1\/integrations\/connectors\/pancake-token\/connect/);
  assert.match(authStep, /\/v1\/integrations\/accounts\/authenticate-token/);
  assert.match(helpers, /pageAccessToken/);
  assert.match(wizard, /baseUrl/);
  assert.match(wizard, /clearSecretFields\(selectedConnector\)/);
  assert.match(wizard, /\/v1\/integrations\/connections\/\$\{encodeURIComponent\(createdConnectionId\)\}\/sync/);
  assert.match(helpers, /SYNC_NOT_SUPPORTED/);
  assert.match(integrationsPage, /SYNC_NOT_SUPPORTED/);
  assert.doesNotMatch(wizard, /localStorage|sessionStorage/);
  assert.doesNotMatch(authStep, /localStorage|sessionStorage/);
});


test('source association panel wires owner guard and keeps 403 NOT_OWNER inline without generic access-denied redirect', () => {
  const panel = readFileSync(resolve(root, 'src/modules/crm/SourceAssociationPanel.tsx'), 'utf8');
  const detail = readFileSync(resolve(root, 'src/modules/crm/LeadDetail.tsx'), 'utf8');
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');

  assert.match(detail, /<SourceAssociationPanel\s+leadId=\{id\}\s+leadOwnerUserId=\{d\.lead\.owner\}\s*\/>/);
  assert.match(panel, /evaluateCurrentLeadSourceAuthority/);
  assert.match(panel, /evaluateTargetLinkAuthority/);
  assert.match(panel, /formatSourceAssociationOptionLabel/);
  assert.match(panel, /formatSourceAssociationCommandError/);
  assert.match(panel, /data-testid="source-link-authority-message"/);
  assert.match(panel, /disabled=\{busy \|\| !targetLinkAuthority\.canMutate\}/);
  assert.match(panel, /disabled=\{busy \|\| !currentAuthority\.canMutate\}/);
  assert.match(panel, /redirectOnForbidden:\s*false/);
  assert.match(provider, /redirectOnForbidden\?:boolean/);
  assert.match(provider, /response\.status===403&&redirectOnForbidden/);
});

test('reports page surfaces projected Attention breach and reconciliation exceptions read-only without CE-1 mutation', () => {
  const reports = readFileSync(resolve(root, 'src/modules/settings/ReportsPage.tsx'), 'utf8');
  assert.match(reports, /attention:\s*\['attention_breaching',\s*'attention_reconciliation_required'\]/);
  assert.match(reports, /attention_breaching:/);
  assert.match(reports, /attention_reconciliation_required:/);
  assert.match(reports, /value="attention"/);
  assert.match(reports, /CE-1/);
  assert.doesNotMatch(reports, /resolve-reconciliation|\/v1\/attention\/.*POST/i);
});

test('tabs component matches data-orientation attribute values for horizontal stacking and preserves vertical layout', () => {
  const tabs = readFileSync(resolve(root, 'src/components/ui/tabs.tsx'), 'utf8');

  // Root sets data-orientation={orientation}; Tailwind selectors must match data-[orientation=...]
  // instead of non-existent boolean data-horizontal/data-vertical attributes.
  assert.match(tabs, /data-orientation=\{orientation\}/);
  assert.match(tabs, /data-\[orientation=horizontal\]:flex-col/);
  assert.match(tabs, /group-data-\[orientation=horizontal\]\/tabs:h-9/);
  assert.match(tabs, /group-data-\[orientation=vertical\]\/tabs:h-fit/);
  assert.match(tabs, /group-data-\[orientation=vertical\]\/tabs:flex-col/);
  assert.match(tabs, /group-data-\[orientation=vertical\]\/tabs:w-full/);
  assert.match(tabs, /group-data-\[orientation=vertical\]\/tabs:justify-start/);
  assert.doesNotMatch(tabs, /\b(?:group-)?data-(?:horizontal|vertical)(?:\/|:)/);
});

test('protected conversation context helper enforces scoped path, provenance labels, and fail-closed errors', async () => {
  const helper = await import(new URL('../src/modules/inbox/protected-conversation-context.ts', import.meta.url));
  const connectionId = '00000000-0000-4000-8000-000000000001';
  const path = helper.buildProtectedConversationContextPath({
    conversationId: 'conv-1',
    connectionId,
    pageId: 'page-1',
    provider: 'pancake',
  });
  assert.equal(
    path,
    `/v1/source-integrations/conversations/conv-1/context?connectionId=${connectionId}&pageId=page-1&provider=pancake`,
  );
  const zaloPath = helper.buildProtectedConversationContextPath({
    conversationId: 'zalo-thread-1',
    connectionId,
    pageId: 'zalo-acct-1',
    provider: 'zalo-personal',
  });
  assert.equal(
    zaloPath,
    `/v1/source-integrations/conversations/zalo-thread-1/context?connectionId=${connectionId}&pageId=zalo-acct-1&provider=zalo-personal`,
  );
  assert.throws(() => helper.buildProtectedConversationContextPath({ conversationId: 'bad id' }), /CONVERSATION_ID_INVALID/);

  const valid = {
    item: {
      canonicalId: `["ws","${connectionId}","pancake","page-1","conv-1"]`,
      conversationId: 'conv-1',
      connectionId,
      pageId: 'page-1',
      provider: 'pancake',
      messages: [],
      completeness: 'UNKNOWN',
      verification: 'UNVERIFIED',
    },
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
  };
  assert.deepEqual(
    helper.validateProtectedConversationContext(valid, {
      conversationId: 'conv-1',
      canonicalId: valid.item.canonicalId,
      connectionId,
    }),
    valid,
  );
  assert.throws(
    () => helper.validateProtectedConversationContext({ ...valid, verification: 'VERIFIED' }),
    /UNTRUSTED_CONTEXT_PROVENANCE/,
  );
  assert.throws(
    () => helper.validateProtectedConversationContext(valid, { conversationId: 'other-conv' }),
    /CONVERSATION_SCOPE_MISMATCH/,
  );
  assert.throws(
    () => helper.validateProtectedConversationContext(valid, { connectionId: '00000000-0000-4000-8000-000000000002' }),
    /CONVERSATION_SCOPE_MISMATCH/,
  );
  assert.match(helper.formatProtectedConversationContextError({ status: 403 }), /không có quyền/i);
  assert.match(helper.formatProtectedConversationContextError({ status: 409, body: { code: 'CONVERSATION_SCOPE_AMBIGUOUS' } }), /trộn ngữ cảnh/i);
});

test('native conversation panel exposes read-only protected conversation context without identity inference or sending', () => {
  const panel = readFileSync(resolve(root, 'src/modules/inbox/NativeConversationPanel.tsx'), 'utf8');
  const helper = readFileSync(resolve(root, 'src/modules/inbox/protected-conversation-context.ts'), 'utf8');
  assert.match(helper, /\/v1\/source-integrations\/conversations\/\$\{encodeURIComponent\(conversationId\)\}\/context/);
  assert.match(panel, /buildProtectedConversationContextPath/);
  assert.match(panel, /validateProtectedConversationContext/);
  assert.match(panel, /formatProtectedConversationContextError/);
  assert.match(panel, /data-testid="protected-conversation-context"/);
  assert.match(panel, /redirectOnForbidden:\s*false/);
  assert.match(panel, /Chỉ đọc · Gửi tin bị khóa/);
  assert.match(panel, /Danh tính chưa xác nhận sẽ không tự suy diễn từ bản ghi nguồn/);
  assert.match(panel, /Chưa xác nhận toàn bộ/);
  assert.doesNotMatch(panel, /method:\s*['"]POST['"]|\/send\b|\/messages\b/i);
});

test('buildLoginHref preserves legitimate encoded identifiers and hash queries while blocking traversal and access-denied', () => {
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  const fnMatch = provider.match(/export function buildLoginHref[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'buildLoginHref must exist in north-start.tsx');
  const buildLoginHref = new Function(
    'hash',
    fnMatch[0]
      .replace(/^export function buildLoginHref\([^)]*\):\s*string\s*\{/, '')
      .replace(/\}$/, ''),
  );
  assert.equal(
    buildLoginHref('#/leads/lead-123%3Aabc/show?tab=history'),
    `/v1/auth/login?returnTo=${encodeURIComponent('/v1/app/#/leads/lead-123%3Aabc/show?tab=history')}`,
  );
  assert.equal(
    buildLoginHref('#/integrations'),
    `/v1/auth/login?returnTo=${encodeURIComponent('/v1/app/#/integrations')}`,
  );
  for (const blocked of [
    '#/access-denied',
    '#/../secret',
    '#/%2e%2e/secret',
    '#/%2fsecret',
    '#//evil.example',
    '#/leads/1?x=..',
  ]) {
    assert.equal(
      buildLoginHref(blocked),
      `/v1/auth/login?returnTo=${encodeURIComponent('/v1/app/')}`,
      `expected blocked hash ${blocked} to fall back to /v1/app/`,
    );
  }
});

test('ConnectionJobsPanel renders authoritative durable job states, real counts, retry, and destination link without fabricated percentages', () => {
  const panel = readFileSync(resolve(root, 'src/modules/integrations/ConnectionJobsPanel.tsx'), 'utf8');
  const types = readFileSync(resolve(root, 'src/api/types.ts'), 'utf8');
  const integrationsPage = readFileSync(resolve(root, 'src/modules/integrations/IntegrationsPage.tsx'), 'utf8');

  // Durable job readback and trigger endpoints
  assert.match(panel, /\/v1\/integrations\/connections\/\$\{encodeURIComponent\(connection\.id\)\}\/jobs\?limit=10/);
  assert.match(panel, /\/v1\/integrations\/connections\/\$\{encodeURIComponent\(connection\.id\)\}\/sync/);
  assert.match(panel, /data-testid="connection-sync-jobs"/);

  // All 9 authoritative job states defined in types and mapped in Vietnamese labels
  for (const state of [
    'REQUESTED',
    'QUEUED',
    'RUNNING',
    'PARTIAL',
    'COMPLETED',
    'FAILED',
    'RETRY_SCHEDULED',
    'REAUTHORIZATION_REQUIRED',
    'PAUSED',
  ]) {
    assert.match(types, new RegExp(`'${state}'`));
    assert.match(panel, new RegExp(`\\b${state}:`));
  }

  // Real counts, completeness, last successful/failed timestamps, and retry after prior failed/degraded job
  assert.match(panel, /job\.counts\.pagesProcessed/);
  assert.match(panel, /job\.counts\.recordsAcquired/);
  assert.match(panel, /job\.counts\.newlyAdmitted/);
  assert.match(panel, /job\.counts\.duplicates/);
  assert.match(panel, /job\.counts\.failedRecords/);
  assert.match(panel, /job\.completeness/);
  assert.match(panel, /latestSuccessful/);
  assert.match(panel, /latestFailed/);
  assert.match(panel, /Thử lại đồng bộ/);
  assert.match(panel, /Đồng bộ ban đầu/);
  assert.match(panel, /IDEMPOTENCY_CONFLICT/);
  assert.match(panel, /REAUTHORIZATION_REQUIRED/);
  assert.match(panel, /SYNC_NOT_SUPPORTED/);

  // Destination navigation link (Pancake -> /inbox)
  assert.match(panel, /Mở Hộp thư đa kênh/);
  assert.match(panel, /to:\s*'\/inbox'/);

  // Must NEVER fabricate progress percentages or progress bars
  assert.doesNotMatch(panel, /\b\d+%|progressPercent|progressBar/i);

  // IntegrationsPage wires SyncHistoryWorkbench -> ConnectionJobsPanel
  const syncWorkbench = readFileSync(resolve(root, 'src/modules/integrations/SyncHistoryWorkbench.tsx'), 'utf8');
  assert.match(integrationsPage, /import\s+\{\s*SyncHistoryWorkbench/);
  assert.match(integrationsPage, /<SyncHistoryWorkbench/);
  assert.match(syncWorkbench, /import\s+\{\s*ConnectionJobsPanel/);
  assert.match(syncWorkbench, /<ConnectionJobsPanel/);
});

test('ConnectionJobsPanel exposes recurring schedule controls and guards local-companion connectors (§8.4)', () => {
  const panel = readFileSync(resolve(root, 'src/modules/integrations/ConnectionJobsPanel.tsx'), 'utf8');
  assert.match(panel, /\/v1\/integrations\/connections\/\$\{encodeURIComponent\(connectionId\)\}\/schedule/);
  assert.match(panel, /method:\s*'PUT'|mutateSchedule\(scheduleBase,\s*'PUT'/);
  assert.match(panel, /\$\{scheduleBase\}\/pause/);
  assert.match(panel, /\$\{scheduleBase\}\/resume/);
  for (const preset of ["'5 phút'", "'15 phút'", "'60 phút'", "'6 giờ'"]) {
    assert.ok(panel.includes(preset), `missing schedule preset ${preset}`);
  }
  for (const field of ['Đang bật', 'Đang tạm dừng', 'Chưa lên lịch', 'lastRunAt', 'nextRunAt', 'consecutiveFailures', 'pauseReason']) {
    assert.ok(panel.includes(field), `missing schedule field/label ${field}`);
  }
  assert.match(panel, /cause instanceof HttpError && cause\.status === 404/);
  assert.match(panel, /runtimeLocation\s*=\s*'server'/);
  assert.match(panel, /if\s*\(runtimeLocation === 'local-companion'\)/);
  assert.match(panel, /data-testid="companion-schedule-notice"/);
  assert.match(panel, /máy trạm cục bộ đang trực tuyến/);
});

test('SettingsPage distinguishes BFF logout from Keycloak SSO logout without revoking external provider credentials (§11)', () => {
  const settings = readFileSync(resolve(root, 'src/modules/settings/SettingsPage.tsx'), 'utf8');
  assert.match(settings, /data-testid="logout-boundary-card"/);
  assert.match(settings, /Đăng xuất phiên North Start \(BFF\)/);
  assert.match(settings, /POST \/v1\/auth\/logout/);
  assert.match(settings, /run\('logout'\)/);
  assert.match(settings, /Đăng xuất hoàn toàn khỏi Keycloak SSO/);
  assert.match(settings, /northStart\.request<SsoLogoutResponse>\('\/v1\/auth\/logout-sso'/);
  assert.match(settings, /method:\s*'POST'/);
  assert.match(settings, /ssoRedirectUrl/);
  assert.match(settings, /parsed\.protocol === 'https:' \|\| parsed\.protocol === 'http:'/);
  assert.match(settings, /return '\/v1\/app\/'/);
  assert.match(settings, /Đăng xuất người dùng không thu hồi kết nối nhà cung cấp bên ngoài\./);
});
