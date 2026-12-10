import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const file = path.resolve(import.meta.dirname, 'epx-profiles.ts');
const src = fs.readFileSync(file, 'utf8');

test('epx-profiles.ts stays under 500 lines and covers all 7 platform families with business capabilities', () => {
  const lines = src.split('\n').length;
  assert.ok(lines < 500, `epx-profiles.ts must stay < 500 lines (got ${lines})`);
  for (const key of ['pancake:', 'meta:', "'google-ads':", "'tiktok-ads':", "'zalo-oa':", "'zalo-personal':", 'hubspot:']) {
    assert.ok(src.includes(key), `Missing EPX provider capability profile: ${key}`);
  }
});

test('epx-profiles.ts classifies all 4 prerequisite owners and labels Google Ads MCP truthfully as Self-hosted Sidecar', () => {
  for (const owner of ['platform_operator', 'workspace_admin', 'provider_account_owner', 'system_managed']) {
    assert.ok(src.includes(owner), `Missing prerequisite owner: ${owner}`);
  }
  assert.match(src, /'google-ads-mcp':[\s\S]*Self-hosted MCP Sidecar/);
  assert.match(src, /formatSyncOutcomeSummary/);
  assert.match(src, /resolveEpxErrorRecovery/);
});
