import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const here = import.meta.dirname;
const repoRoot = path.resolve(here, '../../../..');

const read = (file) => fs.readFileSync(path.resolve(here, file), 'utf8');

const ACCOUNT_FIRST_UI_FILES = [
  ['IntegrationsPage.tsx', 500],
  ['ProviderCatalog.tsx', 450],
  ['ConnectWizard.tsx', 420],
  ['AccountAuthStep.tsx', 360],
  ['ResourceExplorerStep.tsx', 340],
  ['ConnectWizardSteps.tsx', 340],
  ['MultiResourcePicker.tsx', 240],
  ['ParentAccountsStrip.tsx', 220],
  ['mcp-connect-helpers.ts', 120],
  ['integration-onboarding-helpers.ts', 500],
  ['ConnectPreparationPanel.tsx', 500],
  ['EpxInlineAppConfig.tsx', 500],
  ['IntegrationAppConfigDrawer.tsx', 500],
  ['IntegrationGuideDrawer.tsx', 500],
  ['EpxConnectionWorkspace.tsx', 500],
  ['epx-eligibility.ts', 500],
  ['epx-recommendation.ts', 500],
];

test('All account-first integration files stay within strict line limits and avoid browser secret storage', () => {
  for (const [file, maxLines] of ACCOUNT_FIRST_UI_FILES) {
    const src = read(file);
    const lines = src.split(/\r?\n/).length;
    assert.ok(lines < maxLines, `${file} must stay < ${maxLines} lines (got ${lines})`);
    assert.doesNotMatch(src, /localStorage|sessionStorage/, `${file} must not touch browser storage`);
  }
});

test('IntegrationsPage implements clean SaaS header, 3-tab underline nav, and preserves E2E diagnostics summary', () => {
  const page = read('IntegrationsPage.tsx');
  assert.match(page, /title="Kết nối"/);
  assert.match(page, /description="Quản lý các nền tảng và nguồn dữ liệu của bạn\."/);
  assert.match(page, /data-testid="new-connection-cta"/);
  assert.match(page, /Kết nối mới/);
  assert.doesNotMatch(page, /IntegrationAppConfigDrawer/, 'Page header must not duplicate OAuth App button');
  assert.doesNotMatch(page, /epx-tab-oauth-apps/, 'Must not render a 4th OAuth Apps tab');

  for (const label of ['Kết nối của tôi', 'Khám phá', 'Lịch sử đồng bộ']) {
    assert.ok(page.includes(label), `Missing 3-tab label: ${label}`);
  }
  assert.ok(
    page.includes('Chẩn đoán &amp; Công cụ môi trường cách ly (Quản trị viên)'),
    'Must preserve exact E2E diagnostics summary text',
  );
  assert.match(page, /useIntegrationEligibility/);
  assert.match(page, /useWorkspaceConnections/);
  assert.match(page, /data-testid="quick-connect-list"/);
  assert.match(page, /oauthGrant\|mcpGrant\|oauthError/);
});

test('ProviderCatalog exposes searchable grouped catalog, quiet admin OAuth link, callback handling, and working guide drawer', () => {
  const catalog = read('ProviderCatalog.tsx');
  assert.match(catalog, /type="search"/);
  assert.match(catalog, /Khám phá tất cả nền tảng/);
  assert.match(catalog, /Quản lý ứng dụng OAuth \(Quản trị\)/);
  assert.match(catalog, /triggerVariant="quiet"/);
  assert.match(catalog, /IntegrationGuideDrawer/);
  assert.match(catalog, /resolveProviderActiveCount/);
  assert.match(catalog, /params\.get\('mcpGrant'\)/);
  assert.match(catalog, /initialParentAccountId/);
  assert.doesNotMatch(catalog, /href="#"/, 'Footer links must never be dead # links');
});

test('ConnectWizard implements clean 3-stage Account-First flow, calm unavailable state, and removes 4-box prerequisite wall', () => {
  const wizard = read('ConnectWizard.tsx');
  const steps = read('ConnectWizardSteps.tsx');
  const prep = read('ConnectPreparationPanel.tsx');
  const inlineCfg = read('EpxInlineAppConfig.tsx');
  const authStep = read('AccountAuthStep.tsx');
  const explorerStep = read('ResourceExplorerStep.tsx');
  const helpers = read('integration-onboarding-helpers.ts');

  assert.doesNotMatch(wizard, /EpxPrerequisiteChecklist/, 'Must not mount 4-box prerequisite matrix');
  assert.match(steps, /1\. Kết nối/);
  assert.match(steps, /2\. Chọn dữ liệu/);
  assert.match(steps, /3\. Hoàn tất/);
  assert.match(steps, /data-testid="epx-calm-unavailable-card"/);
  assert.match(steps, /Kết nối chưa được bật cho không gian này/);
  assert.match(steps, /Dữ liệu hiện có không bị ảnh hưởng\./);
  assert.match(steps, /Xem hướng dẫn thiết lập/);
  assert.match(steps, /Kiểm tra lại trạng thái/);
  assert.match(steps, /data-testid="epx-recheck-eligibility-btn"/);
  assert.match(steps, /data-testid="epx-eligible-alternative-box"/);
  assert.match(steps, /Chuẩn bị cấu hình trước \(Quản trị viên\)/);
  assert.match(steps, /✓ Đồng bộ chỉ đọc/);
  assert.match(steps, /Thêm nguồn khác từ tài khoản này/);
  assert.match(prep, /data-testid="epx-method-switcher"/);
  assert.match(prep, /data-testid="epx-copy-workspace-id"/);
  assert.match(prep, /data-testid="epx-direct-readiness-checklist"/);
  assert.match(prep, /Developer Token/);
  assert.match(inlineCfg, /requiresWorkspaceOAuthApp/);
  assert.match(inlineCfg, /data-testid="epx-callback-localhost-notice"/);

  assert.match(helpers, /Tiếp tục với Meta/);
  assert.match(helpers, /Tiếp tục với Google Ads/);
  assert.match(helpers, /Tiếp tục với TikTok/);
  assert.match(authStep, /Đổi cách kết nối/);
  assert.match(authStep, /Cách lấy mã truy cập/);
  assert.match(authStep, /oauthConfigured === true/);
  assert.match(authStep, /\/v1\/integrations\/accounts\/authenticate-token/);
  assert.match(authStep, /owner-demo-/);
  assert.match(authStep, /\[SYNTHETIC DEMO\]/);
  assert.match(wizard, /<AccountAuthStep/);
  assert.match(wizard, /<ResourceExplorerStep/);
  const batching = read('resource-batching.ts');
  assert.match(explorerStep + batching, /\/bindings/);
  assert.match(explorerStep + batching, /\/activate-bulk/);
  assert.match(explorerStep + batching, /\/sync/);
  assert.match(explorerStep, /DISCOVERY_FAILED_RETRYABLE/);
  assert.match(explorerStep, /Thử khám phá lại/);
});

test('§24 Permanent Account-First UX Non-Regression Gate: bans legacy stacked files, single-select resource pickers, and protocol jargon', () => {
  const forbiddenDeletedFiles = [
    'UniversalMcpWizardPanel.tsx',
    'McpOAuthGrantPanel.tsx',
    'OAuthConnectStep.tsx',
    'PancakePageDiscoveryPanel.tsx',
    'McpConnectStep.tsx',
  ];
  for (const deleted of forbiddenDeletedFiles) {
    assert.equal(
      fs.existsSync(path.resolve(here, deleted)),
      false,
      `Obsolete legacy wizard file ${deleted} must remain deleted and never reappear`,
    );
  }

  for (const noSelectFile of ['AccountAuthStep.tsx', 'ResourceExplorerStep.tsx', 'MultiResourcePicker.tsx']) {
    const src = read(noSelectFile);
    assert.doesNotMatch(src, /<select\b/, `${noSelectFile} must NEVER render a single-select <select> for discovered resources`);
  }

  const ordinaryUiFiles = [
    'IntegrationsPage.tsx',
    'ProviderCatalog.tsx',
    'ConnectWizard.tsx',
    'ConnectWizardSteps.tsx',
    'AccountAuthStep.tsx',
    'ResourceExplorerStep.tsx',
    'MultiResourcePicker.tsx',
    'ParentAccountsStrip.tsx',
    'ConnectPreparationPanel.tsx',
    'EpxInlineAppConfig.tsx',
    'IntegrationAppConfigDrawer.tsx',
    'mcp-connect-helpers.ts',
    'epx-profiles.ts',
    'integration-onboarding-helpers.ts',
  ];
  const forbiddenJargon = [
    /JSON-RPC/i,
    /\bPKCE\b/,
    /Auto-DCR/i,
    /PROVIDER_EXECUTION_MODE/,
    /AES-256-GCM/,
    /\d+\s+công cụ chỉ đọc/,
    /4 nhóm trách nhiệm/,
    /Authorization:\s*Bearer/i,
    /X-Pancake-Page-Access-Token/,
    /X-Pancake-User-Access-Token/,
    /Kết nối máy chủ MCP/i,
    /Remote MCP/i,
    /Self-hosted MCP Sidecar/i,
    /Account-first/i,
  ];
  for (const file of ordinaryUiFiles) {
    const src = read(file);
    for (const pattern of forbiddenJargon) {
      assert.doesNotMatch(src, pattern, `${file} must not expose forbidden jargon matching ${pattern}`);
    }
  }

  const strip = read('ParentAccountsStrip.tsx');
  assert.match(strip, /res\.items \?\? res\.accounts \?\? \[\]/);
  assert.match(strip, /Quản lý \/ Thêm nguồn/);
  assert.match(strip, /Khám phá thêm/);
  assert.match(strip, /Ngắt kết nối/);

  const explorer = read('ResourceExplorerStep.tsx');
  assert.doesNotMatch(explorer, /\/grants\/\$\{encodeURIComponent\([^)]+\)\}\/activate`/, 'ResourceExplorerStep must NEVER bypass bulk activation for N=1');
});

test('Eligibility reconciliation keeps workspace connection counts 1:1 and never inflates 0 connections', () => {
  const eligibilitySrc = read('epx-eligibility.ts');
  assert.match(eligibilitySrc, /\/v1\/integrations\/eligibility/);
  assert.match(eligibilitySrc, /\/v1\/source-integrations\/connections/);
  assert.match(eligibilitySrc, /classifyConnectionShowcaseKey/);
  assert.match(eligibilitySrc, /resolveProviderActiveCount/);

  const workspaceSrc = read('EpxConnectionWorkspace.tsx');
  assert.match(workspaceSrc, /local_config/);
  assert.match(workspaceSrc, /not_synced/);
  assert.doesNotMatch(workspaceSrc, /Đang đồng bộ live/);

  const guideDoc = fs.readFileSync(path.resolve(repoRoot, 'docs/guides/integration-connection-guide.md'), 'utf8');
  assert.match(guideDoc, /PROVIDER_EXECUTION_MODE/);
  assert.match(guideDoc, /AES-256-GCM/);
  assert.match(guideDoc, /PKCE/);
  assert.match(guideDoc, /Auto-DCR/);
  assert.match(guideDoc, /OAuth 1 chạm/);
  assert.match(guideDoc, /Token trực tiếp không cần tạo App/);
  assert.match(guideDoc, /OAuth cần App doanh nghiệp/);
  assert.match(guideDoc, /Self-hosted Sidecar/);
  assert.match(guideDoc, /Quảng cáo & Chiến dịch/);
  assert.match(guideDoc, /Hộp thư đa kênh/);
  assert.match(guideDoc, /X-Pancake-Page-Access-Token/);

  const drawerSrc = read('IntegrationGuideDrawer.tsx');
  assert.match(drawerSrc, /data-testid="guide-connection-modes"/);
  assert.match(drawerSrc, /data-testid="guide-reconnect-revoke"/);
  assert.match(drawerSrc, /Quảng cáo & Chiến dịch/);
  assert.match(drawerSrc, /Hộp thư đa kênh/);
});
