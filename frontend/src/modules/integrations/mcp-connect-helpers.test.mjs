import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildMcpEndpointOptions,
  getDefaultMcpAuthHeaderMode,
  getDefaultMcpEndpointUrl,
  isUniversalMcpConnector,
  MCP_AUTH_HEADER_LABELS,
  MCP_CONNECTOR_META,
  MCP_ENDPOINT_PRESETS,
  UNIVERSAL_MCP_CONNECTOR_IDS,
} from './mcp-connect-helpers.ts';

const here = dirname(fileURLToPath(import.meta.url));

test('UNIVERSAL_MCP_CONNECTOR_IDS and isUniversalMcpConnector classify exactly the 5 official MCP connectors', () => {
  assert.deepEqual([...UNIVERSAL_MCP_CONNECTOR_IDS], [
    'meta-ads-mcp',
    'tiktok-ads-mcp',
    'google-ads-mcp',
    'pancake-remote-mcp',
    'pancake-pos-mcp',
  ]);

  for (const id of UNIVERSAL_MCP_CONNECTOR_IDS) {
    assert.equal(isUniversalMcpConnector(id), true, `expected ${id} to be recognized as universal MCP`);
  }

  for (const nonMcp of [
    undefined,
    '',
    'meta-ads-oauth',
    'tiktok-ads-oauth',
    'google-ads-oauth',
    'pancake-page-token-api',
    'pancake-pos-api',
    'zalo-oa-oauth',
    'hubspot-private-app',
  ]) {
    assert.equal(isUniversalMcpConnector(nonMcp), false, `expected ${String(nonMcp)} not to be universal MCP`);
  }
});

test('MCP_ENDPOINT_PRESETS and endpoint builders expose canonical endpoints and editable Google Ads MCP', () => {
  assert.equal(MCP_ENDPOINT_PRESETS['meta-ads-mcp'][0]?.url, 'https://mcp.facebook.com/ads');
  assert.deepEqual(
    MCP_ENDPOINT_PRESETS['tiktok-ads-mcp'].map((p) => p.url),
    [
      'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat',
      'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer',
    ],
  );
  assert.equal(MCP_ENDPOINT_PRESETS['google-ads-mcp'].length, 0);
  assert.equal(MCP_CONNECTOR_META['google-ads-mcp'].editableEndpoint, true);
  assert.equal(MCP_ENDPOINT_PRESETS['pancake-remote-mcp'][0]?.url, 'https://mcp.pancake.biz/mcp');
  assert.equal(MCP_ENDPOINT_PRESETS['pancake-remote-mcp'].length, 1);
  assert.ok(MCP_ENDPOINT_PRESETS['pancake-pos-mcp'].some((p) => p.url === 'https://mcp-pos.pancake.biz/mcp'));
  assert.doesNotMatch(MCP_CONNECTOR_META['pancake-remote-mcp'].resourcePlaceholder, /page-demo-1/i);

  assert.equal(getDefaultMcpEndpointUrl('meta-ads-mcp'), 'https://mcp.facebook.com/ads');
  assert.equal(getDefaultMcpEndpointUrl('google-ads-mcp'), '');
  assert.equal(
    getDefaultMcpEndpointUrl('tiktok-ads-mcp', ['https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat']),
    'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat',
  );

  const merged = buildMcpEndpointOptions('pancake-remote-mcp', [
    'https://mcp.pancake.biz/mcp',
    'http://127.0.0.1:4100/mcp',
  ]);
  assert.equal(merged[0]?.url, 'https://mcp.pancake.biz/mcp');
  assert.match(merged[0]?.label ?? '', /Pancake Chat MCP/);
  assert.equal(merged[1]?.url, 'http://127.0.0.1:4100/mcp');
  assert.equal(new Set(merged.map((item) => item.url)).size, merged.length);
});

test('getDefaultMcpAuthHeaderMode separates X-Api-Key and Bearer (OAuth 2.1 DCR) cleanly', () => {
  assert.equal(getDefaultMcpAuthHeaderMode('pancake-remote-mcp'), 'authorization-bearer');
  assert.equal(getDefaultMcpAuthHeaderMode('pancake-pos-mcp'), 'x-api-key');
  for (const id of ['meta-ads-mcp', 'tiktok-ads-mcp', 'google-ads-mcp']) {
    assert.equal(getDefaultMcpAuthHeaderMode(id), 'authorization-bearer', `expected Bearer default for ${id}`);
  }
  assert.match(MCP_AUTH_HEADER_LABELS['authorization-bearer'], /Bearer/);
  assert.match(MCP_AUTH_HEADER_LABELS['x-api-key'], /X-Api-Key/);
  assert.match(MCP_AUTH_HEADER_LABELS['x-pancake-page-access-token'], /X-Pancake-Page-Access-Token/);
  assert.equal(MCP_CONNECTOR_META['tiktok-ads-mcp'].supportsDcr, true);
  assert.equal(MCP_CONNECTOR_META['tiktok-ads-mcp'].supportsOAuth, true);
  assert.equal(MCP_CONNECTOR_META['pancake-remote-mcp'].supportsOAuth, true);
  assert.equal(MCP_CONNECTOR_META['pancake-remote-mcp'].supportsDcr, true);
  assert.equal(MCP_CONNECTOR_META['meta-ads-mcp'].supportsOAuth, true);
  assert.equal(MCP_CONNECTOR_META['meta-ads-mcp'].supportsDcr, false);
});

test('Universal MCP UI modules stay within strict line limits, preserve exports, and enforce secret/a11y rules', () => {
  const limits = [
    ['mcp-connect-helpers.ts', 120],
    ['UniversalMcpWizardPanel.tsx', 360],
    ['ConnectWizard.tsx', 495],
    ['ProviderCatalog.tsx', 450],
    ['IntegrationAppConfigDrawer.tsx', 500],
    ['McpConnectStep.tsx', 500],
  ];
  for (const [file, maxLines] of limits) {
    const src = readFileSync(resolve(here, file), 'utf8');
    const lines = src.split(/\r?\n/).length;
    assert.ok(lines < maxLines, `${file} must stay < ${maxLines} lines, got ${lines}`);
    assert.doesNotMatch(src, /localStorage|sessionStorage/, `${file} must never persist secrets in browser storage`);
  }

  const panel = readFileSync(resolve(here, 'UniversalMcpWizardPanel.tsx'), 'utf8');
  assert.match(panel, /data-testid="universal-mcp-wizard-panel"/);
  assert.match(panel, /<PlatformLogo\b/);
  assert.match(panel, /\/v1\/integrations\/mcp\/profiles/);
  assert.match(panel, /\/v1\/integrations\/mcp\/\$\{encodeURIComponent\(connectorId\)\}\/discover/);
  assert.match(panel, /\/v1\/integrations\/mcp\/\$\{encodeURIComponent\(connectorId\)\}\/connect/);
  assert.match(panel, /\/v1\/integrations\/mcp\/\$\{encodeURIComponent\(connectorId\)\}\/oauth\/start/);
  assert.doesNotMatch(panel, /role="status"/, 'UniversalMcpWizardPanel must not render role="status"');

  const legacy = readFileSync(resolve(here, 'McpConnectStep.tsx'), 'utf8');
  assert.match(legacy, /export function McpConnectStep\b/);
  assert.match(legacy, /export function ConnectorCredentialForm\b/);

  const catalog = readFileSync(resolve(here, 'ProviderCatalog.tsx'), 'utf8');
  assert.match(catalog, /IntegrationAppConfigDrawer/);
  assert.match(catalog, /NorthStartPermissionProvider\.canAdmin\(session\)/);
});
