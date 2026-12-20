import { describe, expect, it } from 'vitest';
import {
  buildPortfolioInventory,
  type RawConnectionInventoryRow,
  type RawDiscoveredResourceRow,
} from './portfolio-inventory.service';

function makeDisc(overrides: Partial<RawDiscoveredResourceRow>): RawDiscoveredResourceRow {
  return {
    provider_family: 'pancake',
    connector_id: 'pancake-page-token-api',
    parent_lifecycle_state: 'ACTIVE',
    execution_mode: 'live',
    resource_id: 'ttm_page_1',
    display_name: 'Demo Page Alpha',
    parent_org_name: null,
    queryable: true,
    unavailable_reason: null,
    metadata_json: { platform: 'tiktok_business_messaging' },
    discovered_at: '2026-12-19T10:00:00Z',
    ...overrides,
  };
}

function makeConn(overrides: Partial<RawConnectionInventoryRow>): RawConnectionInventoryRow {
  return {
    id: 'conn-1',
    provider: 'pancake',
    route: 'pancake-page-api',
    page_id: 'ttm_page_1',
    status: 'active',
    page_name: null,
    page_platform: null,
    page_avatar_url: null,
    binding_display_name: null,
    binding_connector_id: 'pancake-page-token-api',
    binding_status: 'active',
    ads_account_name: null,
    credential_version: 1,
    credential_state: 'active',
    credential_expires_at: null,
    webhook_status: null,
    last_sync_state: 'COMPLETED',
    last_sync_at: '2026-12-19T12:00:00Z',
    schedule_enabled: true,
    schedule_paused: true,
    receipt_count: 100,
    quarantine_count: 0,
    conversation_count: 10,
    ad_record_count: null,
    has_reconciled: false,
    has_qualified_route: false,
    ...overrides,
  };
}

describe('buildPortfolioInventory canonical union & 10-stage lifecycle', () => {
  it('computes distinct canonical resource union across multiple credentials with overlapping and disjoint inventories', () => {
    // Credential A (REST) discovers P1, P2 (eligible), P3 (ineligible)
    // Credential B (MCP) discovers P2 (overlapping!), P4 (disjoint eligible), P5 (disjoint ineligible)
    // Distinct union MUST be 5 (NOT max(3,3)=3 and NOT sum 3+3=6!)
    const discovered: RawDiscoveredResourceRow[] = [
      makeDisc({ resource_id: 'ttm_p1', display_name: 'Demo Page Alpha Official' }),
      makeDisc({ resource_id: 'ttm_p2', display_name: 'Demo Page Beta' }),
      makeDisc({ resource_id: 'fb_p3', display_name: 'Old FB Page', queryable: false, unavailable_reason: 'Chua kich hoat', metadata_json: { platform: 'facebook' } }),
      makeDisc({ connector_id: 'pancake-remote-mcp', resource_id: 'ttm_p2', display_name: 'Demo Page Beta (Newest)', discovered_at: '2026-12-19T11:00:00Z' }),
      makeDisc({ connector_id: 'pancake-remote-mcp', resource_id: 'ttm_p4', display_name: 'Page Disjoint 4' }),
      makeDisc({ connector_id: 'pancake-remote-mcp', resource_id: 'zalo_p5', display_name: 'Zalo Off', queryable: false, unavailable_reason: 'Thieu quyen', metadata_json: { platform: 'zalo_oa' } }),
    ];

    // P1 has BOTH REST + MCP connections attached -> MUST collapse into 1 canonical resource with 2 routes!
    // P2 has 1 paused binding; P4 is eligible & unselected
    const conns: RawConnectionInventoryRow[] = [
      makeConn({ id: 'c-p1-rest', page_id: 'ttm_p1', route: 'pancake-page-api', binding_connector_id: 'pancake-page-token-api', webhook_status: 'active', has_reconciled: true, has_qualified_route: true }),
      makeConn({ id: 'c-p1-mcp', page_id: 'ttm_p1', route: 'pancake-remote-mcp', binding_connector_id: 'pancake-remote-mcp', receipt_count: 25, has_reconciled: true, has_qualified_route: true }),
      makeConn({ id: 'c-p2-paused', page_id: 'ttm_p2', status: 'active', binding_status: 'paused', receipt_count: 0, last_sync_state: null }),
    ];

    const inv = buildPortfolioInventory('ws-1', discovered, conns, [
      { provider_family: 'pancake', connector_id: 'pancake-page-token-api', lifecycle_state: 'ACTIVE', execution_mode: 'live' },
      { provider_family: 'pancake', connector_id: 'pancake-remote-mcp', lifecycle_state: 'ACTIVE', execution_mode: 'live' },
    ]);

    expect(inv.providers).toHaveLength(1);
    const pancake = inv.providers[0]!;
    expect(pancake.counts).toEqual({
      discovered: 5,
      eligible: 3, // p1, p2, p4
      ineligible: 2, // p3, p5
      unselected: 1, // p4
      connected: 1, // p1 (collapsed from 2 routes!)
      paused: 1, // p2
      revoked: 0,
      synced: 1, // p1
      partial: 0,
      reconciled: 1,
      qualified: 1,
    });
    expect(pancake.activeWebhooks).toBe(1);
    expect(pancake.hasRestRoute).toBe(true);
    expect(pancake.hasMcpRoute).toBe(true);
    expect(pancake.hasActiveAutoSync).toBe(false); // schedule_paused = true under O-SYNC HOLD

    const p1 = pancake.resources.find((r) => r.resourceId === 'ttm_p1')!;
    expect(p1.displayName).toBe('Demo Page Alpha Official');
    expect(p1.nameResolved).toBe(true);
    expect(p1.nativeChannel).toBe('TikTok Business Messaging');
    expect(p1.routes).toHaveLength(2);
    expect(p1.stage).toBe('qualified');

    const p2 = pancake.resources.find((r) => r.resourceId === 'ttm_p2')!;
    expect(p2.displayName).toBe('Demo Page Beta (Newest)');
    expect(p2.stage).toBe('paused');
  });

  it('normalizes Meta act_ prefixes across REST and MCP, tracks revoked and partial states, and excludes synthetic connections', () => {
    const discovered: RawDiscoveredResourceRow[] = [
      makeDisc({ provider_family: 'meta', connector_id: 'meta-system-user-token', resource_id: 'act_111', display_name: 'Meta Brand Main', metadata_json: {} }),
      makeDisc({ provider_family: 'meta', connector_id: 'meta-ads-mcp', resource_id: '111', display_name: 'Meta Brand Main', metadata_json: {} }),
      makeDisc({ provider_family: 'meta', connector_id: 'meta-system-user-token', resource_id: 'act_222', display_name: 'Meta Revoked Acc', metadata_json: {} }),
    ];
    const conns: RawConnectionInventoryRow[] = [
      makeConn({ id: 'c-m1-rest', provider: 'meta-ads', route: 'meta-system-user-api', page_id: 'act_111', binding_connector_id: 'meta-system-user-token', last_sync_state: 'PARTIAL', quarantine_count: 2 }),
      makeConn({ id: 'c-m1-mcp', provider: 'meta-ads', route: 'meta-ads-mcp', page_id: '111', binding_connector_id: 'meta-ads-mcp', last_sync_state: 'COMPLETED', quarantine_count: 0 }),
      makeConn({ id: 'c-m2-rev', provider: 'meta-ads', route: 'meta-system-user-api', page_id: 'act_222', status: 'revoked', binding_status: 'revoked' }),
      makeConn({ id: 'c-m-synth', provider: 'meta-ads', route: 'meta-synthetic', page_id: 'act_999', status: 'active' }),
    ];

    const inv = buildPortfolioInventory('ws-1', discovered, conns, []);
    const meta = inv.providers.find((p) => p.providerFamily === 'meta')!;
    expect(meta.counts.discovered).toBe(2); // act_111 (merged with 111) + act_222; synthetic excluded
    expect(meta.counts.connected).toBe(1);
    expect(meta.counts.partial).toBe(1);
    expect(meta.counts.revoked).toBe(1);
    expect(meta.resources.find((r) => r.resourceId === 'act_111')!.routes).toHaveLength(2);
    expect(meta.resources.find((r) => r.resourceId === 'act_222')!.stage).toBe('revoked');
  });
});
