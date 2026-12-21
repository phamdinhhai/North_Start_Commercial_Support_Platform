import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePlatformBrandKey } from './platform-brand.ts';

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, '..');

test('resolvePlatformBrandKey maps Meta and Facebook identifiers accurately', () => {
  for (const id of [
    'meta',
    'meta-ads',
    'meta-ads-oauth',
    'meta-system-user-token',
    'meta-lead-ads-oauth',
    'meta-lead-ads',
    'meta-page-conversations',
    'META_ADS',
    'Meta Lead Ads',
  ]) {
    assert.equal(resolvePlatformBrandKey(id), 'meta', `expected meta for ${id}`);
  }

  for (const id of ['facebook', 'facebook-pages', 'facebook_pages', 'Facebook', 'fb']) {
    assert.equal(resolvePlatformBrandKey(id), 'facebook', `expected facebook for ${id}`);
  }
});

test('resolvePlatformBrandKey maps Google Ads and TikTok identifiers accurately', () => {
  for (const id of [
    'google-ads',
    'google_ads',
    'google-ads-oauth',
    'google-ads-mcp',
    'google-ads-service-account',
    'google-ads-ad-groups',
    'Google Ads',
  ]) {
    assert.equal(resolvePlatformBrandKey(id), 'google-ads', `expected google-ads for ${id}`);
  }

  for (const id of [
    'tiktok',
    'tiktok-ads',
    'tiktok_ads',
    'tiktok-ads-oauth',
    'tiktok-marketing',
    'tiktok-campaigns',
    'tiktok-ad-groups',
    'TikTok Ads',
  ]) {
    assert.equal(resolvePlatformBrandKey(id), 'tiktok', `expected tiktok for ${id}`);
  }
});

test('resolvePlatformBrandKey distinguishes Zalo OA vs Zalo Personal and Pancake POS vs Pancake', () => {
  for (const id of ['zalo-oa', 'zalo-oa-oauth', 'zalo_oa', 'Zalo OA']) {
    assert.equal(resolvePlatformBrandKey(id), 'zalo-oa', `expected zalo-oa for ${id}`);
  }

  for (const id of ['zalo-personal', 'zalo-personal-companion', 'zalo', 'Zalo Personal']) {
    assert.equal(resolvePlatformBrandKey(id), 'zalo-personal', `expected zalo-personal for ${id}`);
  }

  for (const id of [
    'pancake-pos',
    'pancake-pos-api',
    'pancake-pos-orders',
    'pancake-pos-product-variations',
    'pancake_pos',
    'Pancake POS',
  ]) {
    assert.equal(resolvePlatformBrandKey(id), 'pancake-pos', `expected pancake-pos for ${id}`);
  }

  for (const id of [
    'pancake',
    'pancake-page-token-api',
    'pancake-remote-mcp',
    'pancake-conversations',
    'Pancake',
  ]) {
    assert.equal(resolvePlatformBrandKey(id), 'pancake', `expected pancake for ${id}`);
  }
});

test('resolvePlatformBrandKey maps HubSpot and falls back to generic for unknown/empty values', () => {
  for (const id of ['hubspot', 'hubspot-oauth', 'hubspot-private-app', 'hubspot-crm', 'HubSpot']) {
    assert.equal(resolvePlatformBrandKey(id), 'hubspot', `expected hubspot for ${id}`);
  }

  for (const id of ['', '   ', null, undefined, 'unknown-provider', 'custom-webhook']) {
    assert.equal(resolvePlatformBrandKey(id), 'generic', `expected generic for ${String(id)}`);
  }
});

test('PlatformLogo.tsx is self-contained, accessible, <260 lines, and mounted across Integration & Ads surfaces', () => {
  const logoSource = readFileSync(resolve(here, 'PlatformLogo.tsx'), 'utf8');
  const lineCount = logoSource.split(/\r?\n/).length;
  assert.ok(lineCount < 260, `PlatformLogo.tsx must be <260 lines, got ${lineCount}`);
  assert.match(logoSource, /export\s*\{[^}]*resolvePlatformBrandKey/);
  assert.match(logoSource, /data-platform-brand=\{brandKey\}/);
  assert.match(logoSource, /aria-hidden="true"/);
  assert.doesNotMatch(logoSource, /https?:\/\//i, 'PlatformLogo.tsx must not reference external CDN URLs');

  for (const brand of [
    "'google-ads'",
    "'meta'",
    "'tiktok'",
    "'zalo-personal'",
    "'zalo-oa'",
    "'pancake'",
    "'pancake-pos'",
    "'hubspot'",
    "'facebook'",
  ]) {
    assert.ok(logoSource.includes(`case ${brand}:`), `PlatformLogo.tsx must render case ${brand}`);
  }

  const mountedFiles = [
    'modules/integrations/ProviderCatalog.tsx',
    'modules/integrations/ConnectWizard.tsx',
    'modules/integrations/ConnectWizardSteps.tsx',
    'modules/integrations/IntegrationsPage.tsx',
    'modules/integrations/ConnectionJobsPanel.tsx',
    'modules/ads/AdsEntityReportingTable.tsx',
    'modules/ads/CreativeIntelligenceTab.tsx',
    'modules/ads/AdsOptimizationQueuePanel.tsx',
  ];
  for (const relPath of mountedFiles) {
    const content = readFileSync(resolve(srcRoot, relPath), 'utf8');
    assert.match(content, /<PlatformLogo\b/, `${relPath} must mount <PlatformLogo />`);
    const lines = content.split(/\r?\n/).length;
    assert.ok(lines < 500, `${relPath} must stay <500 lines, got ${lines}`);
  }

  const wizard = readFileSync(resolve(srcRoot, 'modules/integrations/ConnectWizard.tsx'), 'utf8');
  assert.match(
    wizard,
    /:\s*\(\s*<div className="mx-auto max-w-lg space-y-5 text-center">\s*<div[^>]*>\s*<PlatformLogo platform=\{logoKey\} size="lg" framed\s*\/>[\s\S]*?<AccountAuthStep\b/,
    'The shared Stage 1 panel must render the provider logo ahead of AccountAuthStep',
  );
  const authStep = readFileSync(resolve(srcRoot, 'modules/integrations/AccountAuthStep.tsx'), 'utf8');
  const authStepLines = authStep.split(/\r?\n/).length;
  assert.ok(authStepLines < 360, `AccountAuthStep.tsx must stay <360 lines, got ${authStepLines}`);

  const adsPage = readFileSync(resolve(srcRoot, 'modules/ads/AdsPage.tsx'), 'utf8');
  assert.match(adsPage, /aria-label="Lọc theo nền tảng quảng cáo"/);
});
