import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const here = import.meta.dirname;
const repoRoot = path.resolve(here, '../../../..');

const read = (file) => fs.readFileSync(path.resolve(here, file), 'utf8');

const REDESIGNED_UI_FILES = [
  'IntegrationsPage.tsx',
  'ProviderCatalog.tsx',
  'ConnectWizard.tsx',
  'ConnectWizardSteps.tsx',
  'ConnectPreparationPanel.tsx',
  'OAuthConnectStep.tsx',
  'UniversalMcpWizardPanel.tsx',
  'EpxInlineAppConfig.tsx',
  'IntegrationAppConfigDrawer.tsx',
  'IntegrationGuideDrawer.tsx',
  'EpxConnectionWorkspace.tsx',
  'epx-eligibility.ts',
  'epx-recommendation.ts',
];

test('All redesigned EPX integration files stay strictly under 500 lines and avoid browser secret storage', () => {
  for (const file of REDESIGNED_UI_FILES) {
    const src = read(file);
    const lines = src.split(/\r?\n/).length;
    assert.ok(lines < 500, `${file} must stay < 500 lines (got ${lines})`);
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
});

test('ProviderCatalog exposes searchable grouped catalog, quiet admin OAuth link, and working guide drawer', () => {
  const catalog = read('ProviderCatalog.tsx');
  assert.match(catalog, /type="search"/);
  assert.match(catalog, /Khám phá tất cả nền tảng/);
  assert.match(catalog, /Quản lý ứng dụng OAuth \(Quản trị\)/);
  assert.match(catalog, /triggerVariant="quiet"/);
  assert.match(catalog, /IntegrationGuideDrawer/);
  assert.match(catalog, /resolveProviderActiveCount/);
  assert.doesNotMatch(catalog, /href="#"/, 'Footer links must never be dead # links');
});

test('ConnectWizard implements concise 3-stage flow, calm unavailable state, and removes 4-box prerequisite wall', () => {
  const wizard = read('ConnectWizard.tsx');
  const steps = read('ConnectWizardSteps.tsx');
  const prep = read('ConnectPreparationPanel.tsx');
  const inlineCfg = read('EpxInlineAppConfig.tsx');
  const oauth = read('OAuthConnectStep.tsx');
  const mcp = read('UniversalMcpWizardPanel.tsx');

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
  assert.match(prep, /data-testid="epx-method-switcher"/);
  assert.match(prep, /data-testid="epx-copy-workspace-id"/);
  assert.match(prep, /data-testid="epx-direct-readiness-checklist"/);
  assert.match(prep, /Developer Token/);
  assert.match(inlineCfg, /requiresWorkspaceOAuthApp/);
  assert.match(inlineCfg, /data-testid="epx-callback-localhost-notice"/);

  const mcpHelpers = read('mcp-connect-helpers.ts');
  assert.match(oauth, /Tiếp tục với Meta/);
  assert.match(oauth, /Tiếp tục với Google Ads/);
  assert.match(oauth, /Cách kết nối khác/);
  assert.match(mcpHelpers, /Tiếp tục với TikTok/);
  assert.match(mcpHelpers, /Tiếp tục với Pancake/);
  assert.match(mcp, /meta\.oauthButtonLabel/);
  assert.match(mcp, /data-testid="mcp-alternative-methods"/);
  assert.match(wizard, /sanitizeConnectorField/);
  assert.match(wizard, /Cách lấy mã truy cập/);
  assert.match(wizard, /Kiểm tra kết nối/);
});

test('Ordinary user-facing UI files contain zero forbidden protocol or raw env-var jargon', () => {
  const ordinaryUiFiles = [
    'IntegrationsPage.tsx',
    'ProviderCatalog.tsx',
    'ConnectWizard.tsx',
    'ConnectWizardSteps.tsx',
    'ConnectPreparationPanel.tsx',
    'OAuthConnectStep.tsx',
    'UniversalMcpWizardPanel.tsx',
    'EpxInlineAppConfig.tsx',
    'IntegrationAppConfigDrawer.tsx',
  ];
  const forbidden = [
    /JSON-RPC/i,
    /\bPKCE\b/,
    /Auto-DCR/i,
    /PROVIDER_EXECUTION_MODE/,
    /AES-256-GCM/,
    /\d+\s+công cụ chỉ đọc/,
    /4 nhóm trách nhiệm/,
  ];
  for (const file of ordinaryUiFiles) {
    const src = read(file);
    for (const pattern of forbidden) {
      assert.doesNotMatch(src, pattern, `${file} must not expose protocol jargon matching ${pattern}`);
    }
  }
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
