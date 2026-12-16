import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type { SourceConnection } from '../../ports/source-observation';
import { AesGcmCredentialBroker } from './aes-gcm-credential-broker';
import { CompositeConnectorSyncDispatcher, PancakeTokenSyncHandler } from './connector-sync-dispatcher';
import { IntegrationSyncService } from './integration-sync.service';
import { MetaAdsOAuthConnectorService } from './meta-ads-oauth-connector.service';
import { PancakePosConnectorError } from './pancake-pos-connector.service';
import {
  PancakeTokenConnectorError,
  PancakeTokenConnectorService,
  redactSensitiveUrlTokens,
  type PancakeHttpFetcher,
  type PancakeTokenConnectorSourcePort,
} from './pancake-token-connector.service';
import {
  evaluateScopedReadPilot,
  hasAnyActiveScopedReadPilot,
  parseScopedReadPilotAllowlist,
  PROVIDER_READ_PILOT_ALLOWLIST_ENV,
  resolveScopedConnectorExecutionMode,
  resolveScopedPilotResourceBounds,
} from './provider-scoped-activation';

const WS_PILOT = 'ws-pilot-approved';
const WS_OTHER = 'ws-unapproved-other';
const ADMIN_PILOT: AuthContext = { workspaceId: WS_PILOT, userId: 'u-admin-1', role: 'admin', isDemo: false };
const ADMIN_OTHER: AuthContext = { workspaceId: WS_OTHER, userId: 'u-admin-2', role: 'admin', isDemo: false };
const PILOT_DISABLED_RUNTIME = () => ({
  deploymentMode: 'pilot' as const,
  providerExecutionMode: 'disabled' as const,
  liveProvidersAuthorized: false,
});

const savedEnv = process.env[PROVIDER_READ_PILOT_ALLOWLIST_ENV];
afterEach(() => {
  if (savedEnv === undefined) delete process.env[PROVIDER_READ_PILOT_ALLOWLIST_ENV];
  else process.env[PROVIDER_READ_PILOT_ALLOWLIST_ENV] = savedEnv;
});

describe('provider-scoped-activation (EPX-03 fail-closed allowlist)', () => {
  it('defaults to 100% disabled empty allowlist with zero egress', () => {
    const parsed = parseScopedReadPilotAllowlist({});
    expect(parsed).toEqual({ entries: [], invalid: false, error: null });
    expect(hasAnyActiveScopedReadPilot(undefined, {})).toBe(false);

    const decision = evaluateScopedReadPilot({
      workspaceId: WS_PILOT,
      connectorId: 'pancake-page-token-api',
      operation: 'discover',
      env: {},
    });
    expect(decision).toEqual({ allowed: false, reason: 'ALLOWLIST_EMPTY', expiresAt: null });
  });

  it('fails the entire allowlist closed on malformed JSON, wildcards, unknown connectors, or write/send/mutate ops', () => {
    const badPayloads = [
      'not-json{',
      '{"workspaceId":"ws-1"}',
      JSON.stringify([{ workspaceId: '*', connectorIds: ['pancake-page-token-api'], operations: ['read'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['*'], operations: ['read'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['unknown-connector'], operations: ['read'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['zalo-personal-companion'], operations: ['read'], expiresAt: '2099-01-01T00:00:00.000Z' }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'], expiresAt: '2099-01-01T00:00:00.000Z', allowedPageIds: ['*'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'], expiresAt: '2099-01-01T00:00:00.000Z', allowedPageIds: [] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'], expiresAt: '2099-01-01T00:00:00.000Z', maxMessages: 0 }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'], expiresAt: '2099-01-01T00:00:00.000Z', maxConversations: 500 }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read', 'write'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['send'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['mutate'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'] }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'], expiresAt: null }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'], expiresAt: 'not-a-date' }]),
      JSON.stringify([{ workspaceId: WS_PILOT, connectorIds: ['pancake-page-token-api'], operations: ['read'], extraField: true }]),
    ];

    for (const payload of badPayloads) {
      const env = { [PROVIDER_READ_PILOT_ALLOWLIST_ENV]: payload };
      const parsed = parseScopedReadPilotAllowlist(env);
      expect(parsed.invalid).toBe(true);
      expect(parsed.entries).toEqual([]);
      expect(
        evaluateScopedReadPilot({
          workspaceId: WS_PILOT,
          connectorId: 'pancake-page-token-api',
          operation: 'read',
          env,
        }),
      ).toMatchObject({ allowed: false, reason: 'ALLOWLIST_INVALID' });
    }
  });

  it('enforces exact workspace, connector, read-only operation, expiry, and runtime mode isolation', () => {
    const now = new Date('2026-12-10T08:00:00.000Z');
    const env = {
      [PROVIDER_READ_PILOT_ALLOWLIST_ENV]: JSON.stringify([
        {
          workspaceId: WS_PILOT,
          connectorIds: ['pancake-page-token-api'],
          operations: ['read', 'discover'],
          expiresAt: '2026-12-10T12:00:00.000Z',
        },
      ]),
    };

    expect(
      evaluateScopedReadPilot({ workspaceId: WS_PILOT, connectorId: 'pancake-page-token-api', operation: 'discover', env, now }),
    ).toEqual({ allowed: true, reason: 'SCOPED_PILOT_ALLOWED', expiresAt: '2026-12-10T12:00:00.000Z' });

    // Unapproved workspace denied
    expect(
      evaluateScopedReadPilot({ workspaceId: WS_OTHER, connectorId: 'pancake-page-token-api', operation: 'discover', env, now }),
    ).toMatchObject({ allowed: false, reason: 'WORKSPACE_NOT_ALLOWLISTED' });

    // Unapproved connector in approved workspace denied
    expect(
      evaluateScopedReadPilot({ workspaceId: WS_PILOT, connectorId: 'meta-ads-oauth', operation: 'discover', env, now }),
    ).toMatchObject({ allowed: false, reason: 'CONNECTOR_NOT_ALLOWLISTED' });

    // Unapproved read-only operation denied
    expect(
      evaluateScopedReadPilot({ workspaceId: WS_PILOT, connectorId: 'pancake-page-token-api', operation: 'sync', env, now }),
    ).toMatchObject({ allowed: false, reason: 'OPERATION_NOT_ALLOWLISTED' });

    // Write/send/mutate ALWAYS denied even on allowlisted workspace & connector
    for (const writeOp of ['write', 'send', 'mutate', 'delete', 'publish', 'tag']) {
      expect(
        evaluateScopedReadPilot({ workspaceId: WS_PILOT, connectorId: 'pancake-page-token-api', operation: writeOp, env, now }),
      ).toMatchObject({ allowed: false, reason: 'WRITE_OPERATION_FORBIDDEN' });
    }

    // Expired allowlist denied
    const expiredNow = new Date('2026-12-10T12:00:01.000Z');
    expect(
      evaluateScopedReadPilot({ workspaceId: WS_PILOT, connectorId: 'pancake-page-token-api', operation: 'discover', env, now: expiredNow }),
    ).toMatchObject({ allowed: false, reason: 'ALLOWLIST_EXPIRED' });

    // Forbidden deployment/identity modes denied
    expect(
      resolveScopedConnectorExecutionMode(
        { deploymentMode: 'sandbox', providerExecutionMode: 'disabled', liveProvidersAuthorized: false },
        { workspaceId: WS_PILOT, connectorId: 'pancake-page-token-api', operations: ['discover'], env, now },
      ),
    ).toBeNull();
    expect(
      resolveScopedConnectorExecutionMode(
        { deploymentMode: 'pilot', identityMode: 'oidc-fixture', providerExecutionMode: 'disabled', liveProvidersAuthorized: false },
        { workspaceId: WS_PILOT, connectorId: 'pancake-page-token-api', operations: ['discover'], env, now },
      ),
    ).toBeNull();
  });

  it('wires scoped read-only pilot into PancakeTokenConnectorService, MetaAdsOAuthConnectorService, and IntegrationSyncService with zero egress on denial', async () => {
    const fixedNow = () => new Date('2026-12-10T08:00:00.000Z');
    const connId = '11111111-1111-4111-8111-111111111111';
    let savedConn: SourceConnection | null = null;
    const source: PancakeTokenConnectorSourcePort = {
      createConnection: vi.fn(async (ctx, input) => {
        savedConn = {
          id: connId, workspaceId: ctx.workspaceId, provider: input.provider,
          route: input.route, pageId: input.pageId, status: 'active', health: 'LIVE_READ_ONLY',
        };
        return savedConn;
      }),
      connection: vi.fn(async () => savedConn!),
      revokeConnection: vi.fn(async () => ({ ...savedConn!, status: 'revoked' as const })),
      intake: vi.fn(async (_ctx, cId, obs) => ({
        receiptId: (obs as { receiptId: string }).receiptId, connectionId: cId, leadId: null, envelopeId: null,
        disposition: 'stored' as const, quarantineReason: null, verification: 'UNVERIFIED' as const, completeness: 'UNKNOWN' as const,
      })),
    };
    const fetcher = vi.fn<PancakeHttpFetcher>(async (url) => {
      if (url.includes('/api/v1/pages')) {
        return { status: 200, ok: true, json: async () => ({ success: true, pages: [{ id: 'pg-1', name: 'Pilot Page' }] }) };
      }
      return { status: 200, ok: true, json: async () => ({ success: true, conversations: [] }) };
    });
    const broker = new AesGcmCredentialBroker(randomBytes(32), fixedNow);
    const pancakeSvc = new PancakeTokenConnectorService(source, broker, fetcher, PILOT_DISABLED_RUNTIME, fixedNow);
    const metaFetcher = vi.fn();
    const metaSvc = new MetaAdsOAuthConnectorService(
      { createConnection: vi.fn(), connection: vi.fn(), revokeConnection: vi.fn() },
      broker, metaFetcher, PILOT_DISABLED_RUNTIME, fixedNow,
    );

    // 1. Default disabled mode: ZERO egress
    delete process.env[PROVIDER_READ_PILOT_ALLOWLIST_ENV];
    await expect(
      pancakeSvc.discoverPages(ADMIN_PILOT, { accessToken: 'pk_secret_token_123456', baseUrl: 'https://pages.fm' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED', status: 403 });
    expect(fetcher).not.toHaveBeenCalled();

    // 2. Enable scoped read-only pilot ONLY for WS_PILOT + pancake-page-token-api
    process.env[PROVIDER_READ_PILOT_ALLOWLIST_ENV] = JSON.stringify([
      {
        workspaceId: WS_PILOT,
        connectorIds: ['pancake-page-token-api'],
        operations: ['discover', 'read', 'sync'],
        expiresAt: '2026-12-10T10:00:00.000Z',
      },
    ]);

    const discovered = await pancakeSvc.discoverPages(ADMIN_PILOT, {
      accessToken: 'pk_secret_token_123456', baseUrl: 'https://pages.fm',
    });
    expect(discovered.pages).toHaveLength(1);

    const connected = await pancakeSvc.validateAndConnect(ADMIN_PILOT, {
      pageId: 'pg-1', pageAccessToken: 'pk_secret_token_123456', baseUrl: 'https://pages.fm',
    });
    expect(connected.executionMode).toBe('live');

    // Sync via IntegrationSyncService succeeds for allowlisted workspace+connector
    const dispatcher = new CompositeConnectorSyncDispatcher([new PancakeTokenSyncHandler(pancakeSvc, broker)]);
    const syncSvc = new IntegrationSyncService(source, null, PILOT_DISABLED_RUNTIME, fixedNow, dispatcher);
    const syncRes = await syncSvc.triggerSync(ADMIN_PILOT, connId, { mode: 'manual', idempotencyKey: 'pilot-k1' });
    expect(syncRes.state).toBe('COMPLETED');
    expect(syncRes.executionMode).toBe('live');

    // 3. Other workspace in SAME process still denied with ZERO egress
    const callsBeforeOther = fetcher.mock.calls.length;
    await expect(
      pancakeSvc.discoverPages(ADMIN_OTHER, { accessToken: 'pk_secret_token_123456', baseUrl: 'https://pages.fm' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED', status: 403 });
    expect(fetcher.mock.calls.length).toBe(callsBeforeOther);

    // 4. Unlisted connector (meta-ads-oauth) in approved workspace still denied with ZERO egress
    await expect(
      metaSvc.validateAndConnect(ADMIN_PILOT, { adAccountId: 'act_1001', accessToken: 'EAA_secret_123456' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED', status: 403 });
    expect(metaFetcher).not.toHaveBeenCalled();

    // 5. Expired allowlist denied with ZERO egress
    process.env[PROVIDER_READ_PILOT_ALLOWLIST_ENV] = JSON.stringify([
      {
        workspaceId: WS_PILOT,
        connectorIds: ['pancake-page-token-api'],
        operations: ['discover', 'read', 'sync'],
        expiresAt: '2026-12-10T07:59:59.000Z',
      },
    ]);
    const callsBeforeExpired = fetcher.mock.calls.length;
    await expect(
      pancakeSvc.discoverPages(ADMIN_PILOT, { accessToken: 'pk_secret_token_123456', baseUrl: 'https://pages.fm' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_EXECUTION_DISABLED', status: 403 });
    expect(fetcher.mock.calls.length).toBe(callsBeforeExpired);
  });

  it('redacts sensitive URL query tokens (access_token, page_access_token, api_key) and headers in Pancake errors', () => {
    const secretJwt = 'eyJhbGciOiJIUzI1NiJ9.supersecret.sig123';
    const secretApiKey = 'pos_secret_key_987654321';
    const raw = `GET https://pages.fm/api/v1/pages?access_token=${secretJwt}&page_access_token=pk_tok_999&api_key=${secretApiKey} failed Authorization: Bearer ${secretJwt} x-api-key: ${secretApiKey}`;
    const redacted = redactSensitiveUrlTokens(raw);

    expect(redacted).not.toContain(secretJwt);
    expect(redacted).not.toContain('pk_tok_999');
    expect(redacted).not.toContain(secretApiKey);
    expect(redacted).toContain('access_token=[REDACTED]');
    expect(redacted).toContain('page_access_token=[REDACTED]');
    expect(redacted).toContain('api_key=[REDACTED]');

    const tokErr = new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, raw);
    expect(tokErr.message).not.toContain(secretJwt);
    expect(tokErr.message).not.toContain(secretApiKey);

    const posErr = new PancakePosConnectorError('PROVIDER_UNAVAILABLE', 502, raw);
    expect(posErr.message).not.toContain(secretApiKey);
  });

  it('rejects zalo-personal-companion in scoped pilot allowlist and resolves bounded page/conversation limits (GR02-D-03 / GR02-E-03)', () => {
    const now = new Date('2026-12-14T08:00:00.000Z');
    const zaloEnv = {
      [PROVIDER_READ_PILOT_ALLOWLIST_ENV]: JSON.stringify([
        {
          workspaceId: WS_PILOT,
          connectorIds: ['zalo-personal-companion'],
          operations: ['read'],
          expiresAt: '2026-12-15T00:00:00.000Z',
        },
      ]),
    };
    expect(parseScopedReadPilotAllowlist(zaloEnv).invalid).toBe(true);
    expect(
      evaluateScopedReadPilot({ workspaceId: WS_PILOT, connectorId: 'zalo-personal-companion', operation: 'read', env: zaloEnv, now }),
    ).toMatchObject({ allowed: false });

    const boundedEnv = {
      [PROVIDER_READ_PILOT_ALLOWLIST_ENV]: JSON.stringify([
        {
          workspaceId: WS_PILOT,
          connectorIds: ['pancake-page-token-api'],
          operations: ['discover', 'read', 'sync'],
          expiresAt: '2026-12-15T00:00:00.000Z',
          allowedPageIds: ['page-a', 'page-b'],
          allowedConversationIds: ['conv-1'],
          maxMessages: 10,
          maxConversations: 1,
        },
      ]),
    };
    expect(parseScopedReadPilotAllowlist(boundedEnv).invalid).toBe(false);
    expect(
      resolveScopedPilotResourceBounds({
        workspaceId: WS_PILOT,
        connectorId: 'pancake-page-token-api',
        operation: 'sync',
        env: boundedEnv,
        now,
      }),
    ).toEqual({
      allowedPageIds: ['page-a', 'page-b'],
      allowedConversationIds: ['conv-1'],
      maxMessages: 10,
      maxConversations: 1,
    });
  });
});
