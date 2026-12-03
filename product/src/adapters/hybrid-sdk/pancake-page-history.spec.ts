import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfiguredHybridFixtureReader } from './fixture-reader';

const pageId = 'fixture-page', conversationId = 'fixture-conversation';
const token = 'pancake-fixture-page-token';
const scope = { workspaceId: 'fixture-workspace', connectionId: 'fixture-connection', pageId, accountId: pageId,
  providerSurface: 'pancake-conversations', target: { pageId, conversationId } } as const;
const message = { id: 'fixture-comment', page_id: pageId, conversation_id: conversationId, type: 'COMMENT',
  has_phone: true, original_message: 'private-original', parent_id: 'fixture-parent',
  attachments: [{ url: 'private-url' }], inserted_at: '2026-12-03T06:30:00Z' };
const documentedPage = { success: true, conversation_id: conversationId, messages: [message],
  conv_from: { email: 'private@example.invalid' } };

describe('Pancake Conversations documented Page-token probe', () => {
  let baseUrl: string;
  let requests: { method?: string; path: string; query: Record<string, string>; hasAuthorization: boolean }[];
  let reply: (req: IncomingMessage, res: ServerResponse) => void;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', baseUrl);
    requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams),
      hasAuthorization: req.headers.authorization !== undefined });
    reply(req, res);
  });

  beforeEach(async () => {
    requests = [];
    reply = (_req, res) => { res.end(JSON.stringify(documentedPage)); };
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/';
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  function reader(pancakePageHistory: { currentCount?: number } = {}) {
    return new ConfiguredHybridFixtureReader(JSON.stringify([{ ...scope, baseUrl, accessToken: token,
      expiresAt: '2099-01-01T00:00:00Z', pancakePageHistory }]));
  }

  it('uses a positional Page-token GET and minimizes the documented response without a top-level page ID', async () => {
    const output = await reader({ currentCount: 30 }).readPancakeTechnicalHistory(scope);
    expect(requests).toEqual([{ method: 'GET', path: `/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`,
      query: { page_access_token: token, current_count: '30' }, hasAuthorization: false }]);
    expect(output).toMatchObject({ facts: { continuation: 'UNKNOWN', messages: { 'fixture-comment': {
      channel: 'COMMENT', phoneDetection: 'DETECTED', attachmentPresence: 'PRESENT', originalTextAvailability: 'PRESENT',
      parentCommentId: 'fixture-parent', occurredAt: '2026-12-03T06:30:00.000000Z',
    } } } });
    expect(JSON.stringify(output)).not.toMatch(/pancake-fixture-page-token|private-original|private-url|private@example.invalid/u);
  });

  it('leaves continuation UNKNOWN for an empty read and ignores simulator cursors', async () => {
    reply = (_req, res) => { res.end(JSON.stringify({ ...documentedPage, messages: [], next_cursor: 'fixture-cursor' })); };
    const output = await reader().readPancakeTechnicalHistory(scope);
    expect(requests[0].query).toEqual({ page_access_token: token });
    expect(output.facts).toEqual({ continuation: 'UNKNOWN', messages: {} });
  });

  it('rejects unbound or malformed positions and foreign message scope', async () => {
    expect(() => reader({ currentCount: 1.5 })).toThrow('HYBRID_FIXTURE_CONFIG_INVALID');
    await expect(reader().readPancakeTechnicalHistory({ ...scope, pageId: 'fixture-foreign' }))
      .rejects.toMatchObject({ code: 'PROVIDER_OPERATION_SCOPE_MISMATCH' });
    expect(requests).toHaveLength(0);
    reply = (_req, res) => { res.end(JSON.stringify({ ...documentedPage, messages: [{ ...message, page_id: 'fixture-foreign' }] })); };
    await expect(reader().readPancakeTechnicalHistory(scope)).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID' });
  });

  it('discards credential echoes and never follows redirects from the loopback provider', async () => {
    reply = (_req, res) => { res.end(JSON.stringify({ ...documentedPage, conv_from: { email: token } })); };
    await expect(reader().readPancakeTechnicalHistory(scope)).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID', message: 'PROVIDER_RESPONSE_INVALID',
    });
    reply = (_req, res) => { res.writeHead(302, { location: '/redirect-target' }).end(); };
    await expect(reader().readPancakeTechnicalHistory(scope)).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_INVALID' });
    expect(requests).toHaveLength(2);
  });
});
