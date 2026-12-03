import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { ConfiguredHybridFixtureReader } from '../../adapters/hybrid-sdk/fixture-reader';
import { decodePancakeSynthetic } from '../../adapters/pancake-synthetic/pancake-synthetic';
import { PancakeWebhookController } from '../../api/pancake-webhook.controller';
import { IntegrationIntake } from '../../application/integration/intake';
import type { ManagedFixtureCredential } from '../../ports/hybrid-fixture-reader';
import type { IntegrationStore } from '../../ports/integration';
import { PANCAKE_J01_CONVERSATION_FIXTURE } from '../../ports/pancake-message-sighting';
import { createManagedPancakeTechnicalRequest } from './pancake-http-sync';

describe('Pancake technical acquisition parity', () => {
  it('projects the same documented fields from two history transports and the signed webhook fixture', async () => {
    const pageId = 'fixture-page', conversationId = 'fixture-conversation', messageId = 'fixture-comment';
    const scope = { workspaceId: 'fixture-workspace', connectionId: 'fixture-connection', pageId, accountId: pageId,
      providerSurface: 'pancake-conversations', target: { pageId, conversationId } } as const;
    const staticToken = 'pancake-fixture-technical';
    const bearer = 'oauth-fixture-' + 'a'.repeat(32);
    const at = '2026-12-03T10:00:00.000Z';
    const message = { id: messageId, page_id: pageId, conversation_id: conversationId, inserted_at: at,
      type: 'COMMENT', has_phone: true, attachments: [{ url: 'fixture-private-attachment' }],
      parent_id: 'fixture-parent', message: PANCAKE_J01_CONVERSATION_FIXTURE.message,
      original_message: 'fixture-private-original',
      from: { id: 'fixture-private-sender' }, phone_info: [{ phone_number: 'fixture-private-phone' }] };
    const transports: string[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://fixture.invalid');
      const transport = req.headers.authorization === 'Bearer ' + bearer && !url.searchParams.has('page_access_token')
        ? 'managed' : !req.headers.authorization && url.searchParams.get('page_access_token') === staticToken ? 'page' : undefined;
      if (!transport || req.method !== 'GET' ||
          url.pathname !== `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`) {
        return res.writeHead(403).end();
      }
      transports.push(transport);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        success: true, page_id: pageId, conversation_id: conversationId, next_cursor: null, messages: [message],
      }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/';
    const secret = randomBytes(32).toString('hex');
    const env = { NODE_ENV: 'test', DEPLOYMENT_MODE: 'test', APP_MODE: 'test', AIL_RESEARCH_ENABLED: 'true',
      HYBRID_FIXTURE_ENABLED: 'true', AIL_SCOPE_ALLOWLIST: JSON.stringify([scope]), AIL_SIGNING_SECRET: secret,
      PANCAKE_HTTP_SYNC_FIXTURE_ENABLED: 'true', PANCAKE_J01_CONTACT_FIXTURE_ENABLED: 'true',
      PANCAKE_WEBHOOK_FIXTURE_ENABLED: 'true', PANCAKE_WEBHOOK_FIXTURE_SECRET: secret };
    try {
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      const expected = { channel: 'COMMENT', phoneDetection: 'DETECTED', attachmentPresence: 'PRESENT', originalTextAvailability: 'PRESENT',
        parentCommentId: 'fixture-parent' };
      const reader = new ConfiguredHybridFixtureReader(JSON.stringify([
        { ...scope, baseUrl, accessToken: staticToken, expiresAt: '2099-01-01T00:00:00Z' },
      ]));
      const onDemand = await reader.readPancakeTechnicalHistory(scope);
      expect(onDemand.facts).toMatchObject({ messages: { [messageId]: expected } });

      const managed: ManagedFixtureCredential = {
        endpoint: () => baseUrl, owns: () => true, supports: () => true,
        status: async () => ({ state: 'UNAVAILABLE' }),
        verify: async () => undefined,
        resolve: async () => ({ ...scope, provider: 'pancake', scopes: ['messages.read'], expiresAt: null,
          credentialId: 'fixture-managed', secret: bearer, version: 3 }),
      };
      const recurring = await createManagedPancakeTechnicalRequest(scope, managed, async () => undefined, env)(
        null, AbortSignal.timeout(2000));
      expect(recurring).toMatchObject({ status: 'page', credentialFence: { credentialId: 'fixture-managed', version: 3 },
        page: { observations: [{ facts: { messages: { [messageId]: expected } } }] } });
      expect(transports).toEqual(['page', 'managed']);

      const append = vi.fn<IntegrationStore['append']>().mockResolvedValue({} as Awaited<ReturnType<IntegrationStore['append']>>);
      const intake = new IntegrationIntake({ enroll: vi.fn(), revoke: vi.fn(), append }, env);
      const grant = await intake.enrollAsPrincipal({ workspaceId: scope.workspaceId, userId: 'fixture-operator', role: 'admin',
        isDemo: false }, { connectionId: scope.connectionId });
      const controller = new PancakeWebhookController(intake,
        { decode: (_provider, input) => decodePancakeSynthetic(input), example: () => null });
      const bytes = Buffer.from(JSON.stringify({ synthetic: true, receiptId: 'fixture-event', displayName: 'Fabricated',
        observedAt: at, payload: { page_id: pageId, event_type: 'messaging', data: { message } } }));
      const body = { enrollmentId: grant.enrollmentId, captureId: 'fixture-capture', sequence: 1,
        payloadBase64: bytes.toString('base64') };
      await expect(controller.receive('Bearer ' + grant.token, 'invalid', body)).rejects.toMatchObject({ status: 401 });
      expect(append).not.toHaveBeenCalled();
      await controller.receive('Bearer ' + grant.token, 'sha256=' + createHmac('sha256', secret).update(bytes).digest('hex'), body);
      const upload = append.mock.calls[0][1];
      expect(upload.observation.facts).toMatchObject({ ...expected, contactFixture: 'SYNTHETIC_EVENING_CLASS_INQUIRY' });
      expect(JSON.stringify([upload, onDemand.facts, recurring])).not.toMatch(
        /fixture-private-(?:attachment|sender|phone|original)|j01-learner@example.invalid/u,
      );
    } finally {
      vi.unstubAllEnvs();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
