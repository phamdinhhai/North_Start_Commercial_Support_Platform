import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { HybridObservationController } from '../../api/hybrid-observation.controller';
import { IntegrationIntake } from '../../application/integration/intake';
import {
  IntegrationError,
  type Enrollment,
  type IntegrationScope,
  type IntegrationStore,
  type IssuanceAudit,
  type ReceiptAck,
  type RevocationRequest,
  type Upload,
} from '../../ports/integration';
import { ConfiguredHybridFixtureReader } from './fixture-reader';
import { readMetaObservationProjection } from './meta-observation-projection';
import { MetaAdsReadConnector, SdkReadError } from './sdk-connectors';

const servers: Server[] = [];
async function emulator(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

const metaScope: IntegrationScope = {
  workspaceId: 'fixture-workspace',
  connectionId: 'fixture-meta-ads',
  accountId: 'act_12345',
  providerSurface: 'meta-ads',
  pageId: 'fixture-page-ads',
  target: { campaignId: 'fixture-campaign-2' },
};

function makeConfig(baseUrl: string, patch: Record<string, unknown> = {}) {
  return JSON.stringify([{
    workspaceId: metaScope.workspaceId,
    connectionId: metaScope.connectionId,
    accountId: metaScope.accountId,
    baseUrl,
    accessToken: 'meta-fixture-token',
    expiresAt: '2099-01-01T00:00:00Z',
    currency: 'USD',
    timezone: 'Asia/Ho_Chi_Minh',
    ...patch,
  }]);
}

function insightRow(patch: Record<string, unknown> = {}) {
  return {
    account_id: '12345',
    account_currency: 'USD',
    campaign_id: 'fixture-campaign-2',
    campaign_name: 'fixture-meta-v1',
    date_start: '2026-11-01',
    date_stop: '2026-11-20',
    impressions: '42',
    spend: '19.75',
    ...patch,
  };
}

class MemoryHybridIntegrationStore implements IntegrationStore {
  private readonly enrollments = new Map<string, { value: Enrollment; revoked: boolean; checkpoint: number }>();
  private readonly receipts: Array<{ enrollmentId: string; scope: IntegrationScope; receiptId: string; fingerprint: string; upload: Upload }> = [];

  async enroll(value: Enrollment, _audit: IssuanceAudit): Promise<void> {
    this.enrollments.set(value.id, { value: structuredClone(value), revoked: false, checkpoint: 0 });
  }
  async revoke(id: string, request: RevocationRequest): Promise<void> {
    const entry = this.enrollments.get(id);
    if (!entry || (request.workspaceId !== null && entry.value.scope.workspaceId !== request.workspaceId)) {
      throw new IntegrationError('ENROLLMENT_NOT_FOUND', 404);
    }
    entry.revoked = true;
  }
  async append(enrollment: Enrollment, upload: Upload, fingerprint: string): Promise<ReceiptAck> {
    const entry = this.enrollments.get(enrollment.id);
    if (!entry || entry.revoked || Date.parse(entry.value.expiresAt) <= Date.now()) {
      throw new IntegrationError('ENROLLMENT_INACTIVE', 401);
    }
    const existing = this.receipts.find(r => r.enrollmentId === enrollment.id && r.upload.captureId === upload.captureId);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new IntegrationError('RECEIPT_CONFLICT', 409);
      return {
        captureId: upload.captureId, sequence: upload.sequence, enrollmentId: enrollment.id,
        receiptId: existing.receiptId, disposition: 'duplicate', checkpoint: entry.checkpoint, continuity: 'UNKNOWN',
      };
    }
    if (upload.sequence !== entry.checkpoint + 1) throw new IntegrationError('SEQUENCE_GAP', 409);
    const receiptId = randomUUID();
    this.receipts.push({ enrollmentId: enrollment.id, scope: enrollment.scope, receiptId, fingerprint, upload: structuredClone(upload) });
    entry.checkpoint = upload.sequence;
    return {
      captureId: upload.captureId, sequence: upload.sequence, enrollmentId: enrollment.id,
      receiptId, disposition: 'stored', checkpoint: entry.checkpoint, continuity: 'UNKNOWN',
    };
  }
  async readHybrid(enrollment: Enrollment, acrossConnection = false) {
    const entry = this.enrollments.get(enrollment.id);
    if (!entry || entry.revoked || Date.parse(entry.value.expiresAt) <= Date.now()) {
      throw new IntegrationError('ENROLLMENT_INACTIVE', 401);
    }
    const scopeKey = JSON.stringify(enrollment.scope);
    const matching = acrossConnection
      ? this.receipts.filter(r => JSON.stringify(r.scope) === scopeKey)
      : this.receipts.filter(r => r.enrollmentId === enrollment.id);
    return matching.map(r => ({ ...structuredClone(r.upload), receiptId: r.receiptId, fingerprint: r.fingerprint }));
  }
}

describe('WP-05 Meta Ads synthetic SDK workflow', () => {
  it('invokes facebook-nodejs-business-sdk against local emulator with bounded pagination and native projection', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    const base = await emulator((req, res) => {
      calls.push({ method: req.method ?? '', url: req.url ?? '' });
      expect(req.method).toBe('GET');
      const parsed = new URL(req.url ?? '/', base);
      expect(parsed.pathname).toBe('/v27.0/act_12345/insights');
      expect(parsed.searchParams.get('access_token')).toBe('meta-fixture-token');
      const after = parsed.searchParams.get('after');
      res.setHeader('content-type', 'application/json');
      if (!after) {
        res.end(JSON.stringify({
          data: [insightRow({ campaign_id: 'fixture-campaign-1', campaign_name: 'fixture-meta-p1', impressions: '10', spend: '2.50' })],
          paging: { cursors: { after: 'cursor-page-2' }, next: 'https://untrusted.invalid/never-follow' },
        }));
        return;
      }
      expect(after).toBe('cursor-page-2');
      res.end(JSON.stringify({
        data: [insightRow({ campaign_id: 'fixture-campaign-2', campaign_name: 'fixture-meta-p2', impressions: '42', spend: '19.75' })],
        paging: { cursors: { after: 'cursor-page-3' } },
      }));
    });

    const connector = new MetaAdsReadConnector(base, 'meta-fixture-token', 'act_12345', 'USD', 'Asia/Ho_Chi_Minh');
    const projection = await readMetaObservationProjection(connector, {
      dateStart: '2026-11-01',
      dateStop: '2026-11-20',
      maxPages: 2,
    });

    expect(calls).toHaveLength(2);
    expect(calls.every(c => c.method === 'GET')).toBe(true);
    expect(projection).toMatchObject({
      system: 'meta_ads',
      sourceAuthority: 'synthetic_fixture',
      transportAuthority: 'official_api',
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
      partial: true,
      pagesRead: 2,
      nextCursor: 'cursor-page-3',
      timezoneSource: 'caller-supplied',
      revenueInference: 'UNSUPPORTED',
      attributionInference: 'UNSUPPORTED',
    });
    expect(projection.records).toHaveLength(2);
    expect(projection.records[1]).toMatchObject({
      system: 'meta_ads',
      accountId: 'act_12345',
      objectType: 'campaign',
      objectId: 'fixture-campaign-2',
      campaignId: 'fixture-campaign-2',
      campaignName: 'fixture-meta-p2',
      impressions: 42,
      spend: 19.75,
      identityStatus: 'PROVIDER_NATIVE_ONLY',
      commercialProjection: 'UNSUPPORTED',
      reportingFacts: {
        currency: { value: 'USD', source: 'provider-reported' },
        timezone: { value: 'Asia/Ho_Chi_Minh', source: 'caller-supplied' },
        reportingWindow: { since: '2026-11-01', until: '2026-11-20' },
        units: { impressions: 'count', spend: 'currency' },
        revenueInference: 'UNSUPPORTED',
        attributionInference: 'UNSUPPORTED',
      },
    });
    expect(JSON.stringify(projection)).not.toMatch(/revenueAmount|attributedLead|canonicalLead|customerId/u);
  });

  it('rejects pagination loops, invalid dates, account/currency mismatches, and malformed responses', async () => {
    const loopBase = await emulator((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [insightRow({ campaign_id: 'fixture-campaign-1' })], paging: { cursors: { after: 'same-cursor' } } }));
    });
    const loopConnector = new MetaAdsReadConnector(loopBase, 'meta-fixture-token', 'act_12345', 'USD', 'UTC');
    await expect(readMetaObservationProjection(loopConnector, { dateStart: '2026-11-01', dateStop: '2026-11-20', maxPages: 5 }))
      .rejects.toThrow('META_PAGINATION_INVALID');
    await expect(loopConnector.readPage('2026-02-30', '2026-03-01')).rejects.toThrow('DATE_RANGE_INVALID');
    await expect(loopConnector.readPage('2026-11-01', '2026-11-20', '')).rejects.toThrow('META_CURSOR_INVALID');
    expect(() => new MetaAdsReadConnector(loopBase, 'meta-fixture-token', 'act_12345', 'usd', 'UTC')).toThrow('META_SCOPE_INVALID');
    expect(() => new MetaAdsReadConnector(loopBase, 'live-prod-token', 'act_12345', 'USD', 'UTC')).toThrow('FABRICATED_FIXTURE_TOKEN_REQUIRED');

    for (const [payload, expectedError] of [
      [{ data: [insightRow({ account_id: '99999' })] }, 'META_SCOPE_MISMATCH'],
      [{ data: [insightRow({ account_currency: 'VND' })] }, 'META_SCOPE_MISMATCH'],
      [{ data: [insightRow({ date_start: '2026-10-31' })] }, 'META_WINDOW_MISMATCH'],
      [{ data: [insightRow({ date_stop: '2026-11-21' })] }, 'META_WINDOW_MISMATCH'],
      [{ data: [insightRow({ impressions: '' })] }, 'META_SCHEMA_INVALID'],
      [{ data: [insightRow({ spend: '-1.5' })] }, 'META_SCHEMA_INVALID'],
      [{ data: [insightRow({ date_start: '2026-02-30' })] }, 'META_SCHEMA_INVALID'],
      [{ data: null }, 'META_SCHEMA_INVALID'],
    ] as const) {
      const base = await emulator((_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(payload));
      });
      await expect(new MetaAdsReadConnector(base, 'meta-fixture-token', 'act_12345', 'USD', 'UTC').readPage('2026-11-01', '2026-11-20'))
        .rejects.toThrow(expectedError);
    }
  });

  it('sanitizes Meta SDK 401/403/429 responses without leaking access tokens', async () => {
    for (const [status, code] of [[401, 'AUTH_EXPIRED'], [403, 'FORBIDDEN'], [429, 'RATE_LIMITED']] as const) {
      const base = await emulator((_req, res) => {
        res.statusCode = status;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: { message: 'meta-fixture-token revoked in provider response' } }));
      });
      try {
        await new MetaAdsReadConnector(base, 'meta-fixture-token', 'act_12345', 'USD', 'UTC').readPage('2026-11-01', '2026-11-20');
        throw new Error('expected SdkReadError');
      } catch (error) {
        expect(error).toBeInstanceOf(SdkReadError);
        expect(error).toMatchObject({ code, status, message: code });
        expect(String((error as Error).message)).not.toContain('meta-fixture-token');
      }
    }
  });

  it('follows Meta pagination in ConfiguredHybridFixtureReader and enforces credential class, scope, and revocation', async () => {
    const paths: string[] = [];
    const base = await emulator((req, res) => {
      paths.push(req.url ?? '');
      const after = new URL(req.url ?? '/', base).searchParams.get('after');
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(after
        ? { data: [insightRow({ campaign_id: 'fixture-campaign-2', campaign_name: 'fixture-meta-target' })] }
        : { data: [insightRow({ campaign_id: 'fixture-campaign-1', campaign_name: 'fixture-meta-other' })], paging: { cursors: { after: 'meta-next-1' } } }));
    });

    const reader = new ConfiguredHybridFixtureReader(makeConfig(base));
    await expect(reader.read(metaScope)).resolves.toMatchObject({
      native: { accountId: 'act_12345', campaignId: 'fixture-campaign-2' },
      facts: {
        label: 'fixture-meta-target', lifecycle: 'present',
        dateStart: '2026-11-01', dateStop: '2026-11-20', impressions: 42, spend: '19.75',
        currency: 'USD', timezone: 'Asia/Ho_Chi_Minh', completeness: 'UNKNOWN',
        reportingFacts: {
          revenueInference: 'UNSUPPORTED', attributionInference: 'UNSUPPORTED',
          reportingWindow: { since: '2026-11-01', until: '2026-11-20' },
        },
      },
    });
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain('/v27.0/act_12345/insights');
    expect(paths[1]).toContain('after=meta-next-1');

    // Revocation fails closed before any provider dispatch.
    reader.revoke(metaScope.workspaceId, metaScope.connectionId);
    await expect(reader.read(metaScope)).rejects.toThrow('CREDENTIAL_UNAVAILABLE');
    expect(paths).toHaveLength(2);

    // Wrong credential class and foreign account fail closed before dispatch.
    const wrongClass = new ConfiguredHybridFixtureReader(makeConfig(base, { accessToken: 'hs-fixture-token' }));
    await expect(wrongClass.read(metaScope)).rejects.toThrow('CREDENTIAL_CLASS_MISMATCH');
    const foreignAccount = new ConfiguredHybridFixtureReader(makeConfig(base, { accountId: 'act_99999' }));
    await expect(foreignAccount.read(metaScope)).rejects.toThrow('CREDENTIAL_UNAVAILABLE');
    expect(paths).toHaveLength(2);
  });

  it('runs bounded Meta SDK intake through HybridObservationController with replay idempotency, conflict refusal, reconciliation, and revocation', async () => {
    let providerReads = 0;
    const base = await emulator((req, res) => {
      providerReads++;
      expect(req.method).toBe('GET');
      const after = new URL(req.url ?? '/', base).searchParams.get('after');
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(after
        ? { data: [insightRow({ campaign_id: 'fixture-campaign-2', campaign_name: 'fixture-meta-v1' })] }
        : { data: [insightRow({ campaign_id: 'fixture-campaign-1', campaign_name: 'fixture-meta-p1' })], paging: { cursors: { after: 'meta-p2' } } }));
    });

    const store = new MemoryHybridIntegrationStore();
    const env: NodeJS.ProcessEnv = {
      AIL_RESEARCH_ENABLED: 'true',
      HYBRID_FIXTURE_ENABLED: 'true',
      DEPLOYMENT_MODE: 'test',
      NODE_ENV: 'test',
      AIL_SIGNING_SECRET: randomBytes(32).toString('hex'),
      AIL_SCOPE_ALLOWLIST: JSON.stringify([metaScope]),
    };
    const intake = new IntegrationIntake(store, env);
    const reader = new ConfiguredHybridFixtureReader(makeConfig(base));
    const controller = new HybridObservationController(intake, reader);
    const admin = { workspaceId: metaScope.workspaceId, userId: 'admin-1', role: 'admin' as const, isDemo: false };

    const apiGrant = await intake.enrollAsPrincipal(admin, { connectionId: metaScope.connectionId });
    const browserGrant = await intake.enrollAsPrincipal(admin, { connectionId: metaScope.connectionId });
    const apiAuth = `Bearer ${apiGrant.token}`;
    const browserAuth = `Bearer ${browserGrant.token}`;

    // Client-supplied authority fields are rejected before provider dispatch.
    await expect(controller.providerRead(apiAuth, {
      enrollmentId: apiGrant.enrollmentId, captureId: 'fixture-meta-api-1', sequence: 1, authority: 'official_api',
    })).rejects.toMatchObject({ status: 400, response: { code: 'INPUT_INVALID' } });
    expect(providerReads).toBe(0);

    // First provider-read dispatches through MetaAdsReadConnector (2 paginated GETs) and persists one receipt.
    const firstAck = await controller.providerRead(apiAuth, {
      enrollmentId: apiGrant.enrollmentId, captureId: 'fixture-meta-api-1', sequence: 1,
    });
    expect(firstAck).toMatchObject({
      disposition: 'stored',
      completeness: 'UNKNOWN',
      continuity: 'UNKNOWN',
      checkpoint: 1,
    });
    expect(providerReads).toBe(2);

    // Exact replay returns duplicate without re-calling the Meta emulator.
    const replayAck = await controller.providerRead(apiAuth, {
      enrollmentId: apiGrant.enrollmentId, captureId: 'fixture-meta-api-1', sequence: 1,
    });
    expect(replayAck).toMatchObject({
      receiptId: firstAck.receiptId,
      disposition: 'duplicate',
      completeness: 'UNKNOWN',
    });
    expect(providerReads).toBe(2);

    // Sequence conflict for an existing captureId fails closed with 409.
    await expect(controller.providerRead(apiAuth, {
      enrollmentId: apiGrant.enrollmentId, captureId: 'fixture-meta-api-1', sequence: 2,
    })).rejects.toMatchObject({ status: 409, response: { code: 'RECEIPT_CONFLICT' } });

    // Before pairing with browser observation, API-only reconciliation keeps completeness UNKNOWN and identityStatus UNKNOWN.
    const apiOnlyView = await controller.reconciliation(apiAuth);
    expect(apiOnlyView).toMatchObject({
      identityStatus: 'UNKNOWN',
      completeness: 'UNKNOWN',
      conflict: false,
      authorities: ['official_api'],
    });
    expect(apiOnlyView.observations[0]).toMatchObject({
      authority: 'official_api',
      trust: 'AUTHENTICATED_TRANSPORT',
      native: {
        system: 'meta_ads',
        accountId: 'act_12345',
        objectType: 'campaign',
        objectId: 'fixture-campaign-2',
        parentId: null,
      },
    });
    expect(apiOnlyView.observations[0].payloadDigest).toBe(
      createHash('sha256').update(JSON.stringify(apiOnlyView.observations[0].payload)).digest('hex'),
    );

    // Pair with a browser observation of the same native campaign; reconciliation verifies identity while keeping completeness UNKNOWN.
    await controller.append(browserAuth, {
      enrollmentId: browserGrant.enrollmentId,
      captureId: 'fixture-meta-browser-1',
      sequence: 1,
      observation: {
        schemaVersion: 1,
        captureId: 'fixture-meta-browser-1',
        provider: 'meta-ads',
        providerSurface: 'meta-ads',
        scope: { workspaceId: metaScope.workspaceId, connectionId: metaScope.connectionId, accountId: metaScope.accountId },
        native: { accountId: metaScope.accountId, campaignId: 'fixture-campaign-2' },
        method: 'browser-dom',
        authenticity: 'CLIENT_OBSERVED',
        completeness: 'UNKNOWN',
        observedAt: '2026-11-21T00:00:00Z',
        sourceRevision: 'fixture-v1',
        facts: { label: 'fixture-meta-v1', lifecycle: 'present' },
      },
    });

    const pairedView = await controller.reconciliation(browserAuth);
    expect(pairedView).toMatchObject({
      identityStatus: 'VERIFIED',
      completeness: 'UNKNOWN',
      // Native identity is verified, while provider-native metrics and browser facts differ.
      conflict: true,
    });
    expect([...pairedView.authorities].sort()).toEqual(['browser_dom', 'official_api']);

    // Revoking the enrollment immediately blocks subsequent provider reads and reconciliation.
    await intake.revokeAsPrincipal(admin, { enrollmentId: apiGrant.enrollmentId });
    await expect(controller.providerRead(apiAuth, {
      enrollmentId: apiGrant.enrollmentId, captureId: 'fixture-meta-api-2', sequence: 2,
    })).rejects.toMatchObject({ status: 401, response: { code: 'ENROLLMENT_INACTIVE' } });
    expect(providerReads).toBe(2);
  });

  it('redacts Meta SDK provider failures at HybridObservationController without leaking credentials', async () => {
    const base = await emulator((_req, res) => {
      res.statusCode = 403;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: { message: 'meta-fixture-token forbidden' } }));
    });
    const store = new MemoryHybridIntegrationStore();
    const env: NodeJS.ProcessEnv = {
      AIL_RESEARCH_ENABLED: 'true',
      HYBRID_FIXTURE_ENABLED: 'true',
      DEPLOYMENT_MODE: 'test',
      NODE_ENV: 'test',
      AIL_SIGNING_SECRET: randomBytes(32).toString('hex'),
      AIL_SCOPE_ALLOWLIST: JSON.stringify([metaScope]),
    };
    const intake = new IntegrationIntake(store, env);
    const reader = new ConfiguredHybridFixtureReader(makeConfig(base));
    const controller = new HybridObservationController(intake, reader);
    const grant = await intake.enrollAsPrincipal(
      { workspaceId: metaScope.workspaceId, userId: 'admin-1', role: 'admin', isDemo: false },
      { connectionId: metaScope.connectionId },
    );

    await expect(controller.providerRead(`Bearer ${grant.token}`, {
      enrollmentId: grant.enrollmentId, captureId: 'fixture-meta-forbidden', sequence: 1,
    })).rejects.toMatchObject({ status: 502, response: { code: 'PROVIDER_READ_FAILED' } });
  });
});
