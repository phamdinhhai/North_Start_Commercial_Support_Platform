import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import type { AuthContext } from '../../ports/auth';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgAdsMcpAuthority } from '../mcp/pg-ads-mcp-authority';
import { LiveAdsAuthorityError, PgLiveAdsAuthority } from './pg-live-ads-authority';

interface SourceRow {
  id: string;
  workspace_id: string;
  provider: string;
  route: string;
  page_id: string;
  status: 'active' | 'revoked';
}

interface CredRow {
  workspace_id: string;
  connection_id: string;
  connector_id: string;
  auth_strategy: string;
  resource_id: string;
  credential_version: number;
  state: 'active' | 'revoked' | 'expired';
  allowed_capabilities: string[];
  allowed_execution_modes: string[];
  revoked_at: Date | null;
  expires_at: Date | null;
}

interface LiveBindingRow {
  workspace_id: string;
  connection_id: string;
  provider: 'google-ads' | 'meta-ads' | 'tiktok-ads';
  connector_id: string;
  purpose: 'acquisition-reporting';
  account_scope: string;
  credential_version: number;
  execution_mode: 'synthetic' | 'live';
  status: 'active' | 'revoked';
  created_at: Date;
  updated_at: Date;
  revoked_at: Date | null;
}

interface SyntheticBindingRow {
  workspace_id: string;
  connection_id: string;
  provider: 'google-ads' | 'meta-ads' | 'tiktok-ads';
  accountId: string;
  credentialVersion: number;
}

interface AuditRow {
  entity_type: string;
  entity_id: string;
  workspace_id: string;
  actor: string;
  new_value: Record<string, unknown>;
  event_type: string;
}

const makeResult = <T extends QueryResultRow>(rows: unknown[], rowCount = rows.length): QueryResult<T> =>
  ({ rows: rows as T[], rowCount, command: 'SELECT', oid: 0, fields: [] });

function createFakeLiveAdsDb(nowFn: () => Date) {
  const sources: SourceRow[] = [];
  const creds: CredRow[] = [];
  const liveBindings: LiveBindingRow[] = [];
  const syntheticBindings: SyntheticBindingRow[] = [];
  const audits: AuditRow[] = [];

  const execute = async <T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> => {
    if (sql.includes('FROM source_connection') && !sql.includes('JOIN')) {
      const found = sources.find((s) => s.workspace_id === params[0] && s.id === params[1]);
      return makeResult<T>(found ? [found] : []);
    }
    if (sql.includes('FROM connector_credential') && !sql.includes('JOIN')) {
      const found = creds.find((c) => c.workspace_id === params[0] && c.connection_id === params[1]);
      return makeResult<T>(found ? [found] : []);
    }
    if (sql.includes('INSERT INTO live_ads_provider_binding')) {
      const [ws, connId, provider, connectorId, accountScope, version, mode, ts] = params;
      const now = new Date(String(ts));
      const existing = liveBindings.find((b) => b.workspace_id === ws && b.connection_id === connId);
      if (existing) {
        existing.provider = provider as LiveBindingRow['provider'];
        existing.connector_id = String(connectorId);
        existing.account_scope = String(accountScope);
        existing.credential_version = Number(version);
        existing.execution_mode = mode as LiveBindingRow['execution_mode'];
        existing.status = 'active';
        existing.updated_at = now;
        existing.revoked_at = null;
        return makeResult<T>([{ ...existing }], 1);
      }
      const row: LiveBindingRow = {
        workspace_id: String(ws),
        connection_id: String(connId),
        provider: provider as LiveBindingRow['provider'],
        connector_id: String(connectorId),
        purpose: 'acquisition-reporting',
        account_scope: String(accountScope),
        credential_version: Number(version),
        execution_mode: mode as LiveBindingRow['execution_mode'],
        status: 'active',
        created_at: now,
        updated_at: now,
        revoked_at: null,
      };
      liveBindings.push(row);
      return makeResult<T>([{ ...row }], 1);
    }
    if (sql.includes('UPDATE live_ads_provider_binding')) {
      const [ws, connId, ts] = params;
      const existing = liveBindings.find((b) => b.workspace_id === ws && b.connection_id === connId);
      if (!existing) return makeResult<T>([], 0);
      const now = new Date(String(ts));
      existing.status = 'revoked';
      existing.revoked_at = existing.revoked_at ?? now;
      existing.updated_at = now;
      return makeResult<T>([{ ...existing }], 1);
    }
    if (sql.includes('FROM ads_provider_binding b')) {
      const found = syntheticBindings.find((b) => b.workspace_id === params[0] && b.connection_id === params[1]);
      return makeResult<T>(
        found ? [{ provider: found.provider, accountId: found.accountId, credentialVersion: found.credentialVersion }] : [],
      );
    }
    if (sql.includes('FROM live_ads_provider_binding b')) {
      const [ws, connId] = params;
      const b = liveBindings.find(
        (row) => row.workspace_id === ws && row.connection_id === connId && row.status === 'active' && row.revoked_at === null,
      );
      if (!b) return makeResult<T>([]);
      const src = sources.find(
        (s) =>
          s.workspace_id === b.workspace_id &&
          s.id === b.connection_id &&
          s.provider === b.provider &&
          s.page_id === b.account_scope &&
          s.status === 'active' &&
          (b.execution_mode === 'live'
            ? s.route === `${b.provider}-live`
            : s.route === `${b.provider}-reporting` || s.route === `${b.provider}-synthetic`),
      );
      const cred = creds.find(
        (c) =>
          c.workspace_id === b.workspace_id &&
          c.connection_id === b.connection_id &&
          c.connector_id === b.connector_id &&
          c.resource_id === b.account_scope &&
          c.credential_version === b.credential_version &&
          c.state === 'active' &&
          c.revoked_at === null &&
          (c.expires_at === null || c.expires_at.getTime() > nowFn().getTime()) &&
          ['oauth2-bundle', 'service-account', 'system-user-token'].includes(c.auth_strategy) &&
          c.allowed_capabilities.includes('read') &&
          c.allowed_execution_modes.includes(b.execution_mode),
      );
      if (!src || !cred) return makeResult<T>([]);
      return makeResult<T>([{
        provider: b.provider,
        connectorId: b.connector_id,
        accountId: b.account_scope,
        credentialVersion: b.credential_version,
        executionMode: b.execution_mode,
        purpose: 'acquisition-reporting',
      }]);
    }
    if (sql.includes('INSERT INTO audit_record')) {
      const [entityType, entityId, workspaceId, actor, newValue, eventType] = params;
      audits.push({
        entity_type: String(entityType),
        entity_id: String(entityId),
        workspace_id: String(workspaceId),
        actor: String(actor),
        new_value: JSON.parse(String(newValue)) as Record<string, unknown>,
        event_type: String(eventType),
      });
      return makeResult<T>([], 1);
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  };

  const db = {
    query: execute,
    async withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      return fn({ query: execute });
    },
  } as unknown as PostgresService;

  return { db, sources, creds, liveBindings, syntheticBindings, audits };
}

const adminCtx: AuthContext = {
  workspaceId: 'ws-live-ads',
  userId: 'u-admin-1',
  role: 'admin',
  isDemo: false,
};

describe('PgLiveAdsAuthority & PgAdsMcpAuthority live fallback (§5.2–5.3)', () => {
  it('binds, advances version on upsert, resolves active binding, audits secret-free, and revokes cleanly', async () => {
    let clock = Date.parse('2026-12-07T12:00:00.000Z');
    const fake = createFakeLiveAdsDb(() => new Date(clock));
    const connId = randomUUID();
    fake.sources.push({
      id: connId,
      workspace_id: adminCtx.workspaceId,
      provider: 'meta-ads',
      route: 'meta-ads-live',
      page_id: 'act_1000001',
      status: 'active',
    });
    fake.creds.push({
      workspace_id: adminCtx.workspaceId,
      connection_id: connId,
      connector_id: 'meta-system-user-token',
      auth_strategy: 'system-user-token',
      resource_id: 'act_1000001',
      credential_version: 1,
      state: 'active',
      allowed_capabilities: ['read', 'validate', 'sync'],
      allowed_execution_modes: ['live'],
      revoked_at: null,
      expires_at: null,
    });

    const authority = new PgLiveAdsAuthority(fake.db, () => new Date(clock));
    const bound = await authority.bindReportingAccount(fake.db, adminCtx, {
      connectionId: connId,
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountScope: 'act_1000001',
      credentialVersion: 1,
      executionMode: 'live',
    });
    expect(bound).toMatchObject({
      workspaceId: adminCtx.workspaceId,
      connectionId: connId,
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountId: 'act_1000001',
      credentialVersion: 1,
      executionMode: 'live',
      purpose: 'acquisition-reporting',
      status: 'active',
      revokedAt: null,
    });
    expect(fake.audits[0]).toMatchObject({
      event_type: 'ads.live_binding.active',
      entity_id: connId,
    });

    // Resolve succeeds while credential version matches
    expect(await authority.resolveReportingBinding(adminCtx.workspaceId, connId)).toEqual({
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountId: 'act_1000001',
      credentialVersion: 1,
      executionMode: 'live',
      purpose: 'acquisition-reporting',
    });

    // PgAdsMcpAuthority.binding() falls back to live_ads_provider_binding when no synthetic binding matches
    const mcpAuthority = new PgAdsMcpAuthority(fake.db);
    expect(await mcpAuthority.binding(adminCtx.workspaceId, connId)).toEqual({
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountId: 'act_1000001',
      credentialVersion: 1,
      executionMode: 'live',
      purpose: 'acquisition-reporting',
    });

    // Rotating credential to v2 makes v1 binding fail closed until binding is upserted to v2
    fake.creds[0]!.credential_version = 2;
    expect(await authority.resolveReportingBinding(adminCtx.workspaceId, connId)).toBeNull();
    expect(await mcpAuthority.binding(adminCtx.workspaceId, connId)).toBeNull();

    clock += 60_000;
    const upgraded = await authority.bindReportingAccount(null, adminCtx, {
      connectionId: connId,
      provider: 'meta-ads',
      connectorId: 'meta-system-user-token',
      accountScope: 'act_1000001',
      credentialVersion: 2,
      executionMode: 'live',
    });
    expect(upgraded.credentialVersion).toBe(2);
    expect((await authority.resolveReportingBinding(adminCtx.workspaceId, connId))?.credentialVersion).toBe(2);

    // Revocation fails closed and appends audit
    clock += 60_000;
    const revoked = await authority.revokeBinding(adminCtx, connId);
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).not.toBeNull();
    expect(await authority.resolveReportingBinding(adminCtx.workspaceId, connId)).toBeNull();
    expect(fake.audits.map((a) => a.event_type)).toEqual([
      'ads.live_binding.active',
      'ads.live_binding.active',
      'ads.live_binding.revoked',
    ]);
  });

  it('rejects non-admin, wrong auth strategy, missing read capability, expired credential, and route crossover', async () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const fake = createFakeLiveAdsDb(() => now);
    const connId = randomUUID();
    fake.sources.push({
      id: connId,
      workspace_id: adminCtx.workspaceId,
      provider: 'google-ads',
      route: 'google-ads-reporting',
      page_id: '1234567890',
      status: 'active',
    });
    fake.creds.push({
      workspace_id: adminCtx.workspaceId,
      connection_id: connId,
      connector_id: 'google-ads-oauth',
      auth_strategy: 'api-key', // disallowed for live ads authority
      resource_id: '1234567890',
      credential_version: 1,
      state: 'active',
      allowed_capabilities: ['read'],
      allowed_execution_modes: ['synthetic'],
      revoked_at: null,
      expires_at: null,
    });

    const authority = new PgLiveAdsAuthority(fake.db, () => now);
    const input = {
      connectionId: connId,
      provider: 'google-ads' as const,
      connectorId: 'google-ads-oauth',
      accountScope: '1234567890',
      credentialVersion: 1,
      executionMode: 'synthetic' as const,
    };

    await expect(authority.bindReportingAccount(fake.db, { ...adminCtx, role: 'sales' }, input))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(authority.bindReportingAccount(fake.db, { ...adminCtx, isDemo: true }, input))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // Wrong strategy
    await expect(authority.bindReportingAccount(fake.db, adminCtx, input))
      .rejects.toBeInstanceOf(LiveAdsAuthorityError);

    // Fix strategy, remove read capability
    fake.creds[0]!.auth_strategy = 'oauth2-bundle';
    fake.creds[0]!.allowed_capabilities = ['validate'];
    await expect(authority.bindReportingAccount(fake.db, adminCtx, input))
      .rejects.toMatchObject({ code: 'CREDENTIAL_INVALID', status: 403 });

    // Restore read capability, test live mode against synthetic route -> scope mismatch
    fake.creds[0]!.allowed_capabilities = ['read'];
    await expect(authority.bindReportingAccount(fake.db, adminCtx, { ...input, executionMode: 'live' }))
      .rejects.toMatchObject({ code: 'BINDING_SCOPE_MISMATCH', status: 403 });

    // Expired credential -> rejected
    fake.creds[0]!.expires_at = new Date('2026-12-07T11:59:59.000Z');
    await expect(authority.bindReportingAccount(fake.db, adminCtx, input))
      .rejects.toMatchObject({ code: 'CREDENTIAL_INVALID', status: 403 });
  });

  it('preserves existing synthetic ads_provider_binding precedence in PgAdsMcpAuthority', async () => {
    const fake = createFakeLiveAdsDb(() => new Date('2026-12-07T12:00:00.000Z'));
    const connId = randomUUID();
    fake.syntheticBindings.push({
      workspace_id: adminCtx.workspaceId,
      connection_id: connId,
      provider: 'tiktok-ads',
      accountId: '7000000001',
      credentialVersion: 3,
    });
    const mcpAuthority = new PgAdsMcpAuthority(fake.db);
    expect(await mcpAuthority.binding(adminCtx.workspaceId, connId)).toEqual({
      provider: 'tiktok-ads',
      accountId: '7000000001',
      credentialVersion: 3,
    });
  });
});
