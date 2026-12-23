import { createServer, type Server } from 'node:http';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AiCenterController } from '../../api/ai-center.controller';
import { AUTH_CONTEXT_RESOLVER, type AuthContext } from '../../ports/auth';
import { DurableAgentRuntimeError } from '../../ports/durable-agent-runtime';
import type { ModelManagementStore } from '../../ports/model-management-store';
import { createMultiProviderModelAdapter } from '../../infra/assist/multi-provider-model-adapters';
import { DurableAgentRuntimeService } from './durable-agent-runtime.service';
import { ModelManagementService } from './model-management.service';

const admin: AuthContext = { workspaceId: 'lab-ws', userId: 'admin', role: 'admin', isDemo: false };
const sales: AuthContext = { workspaceId: 'lab-ws', userId: 'sales', role: 'sales', isDemo: false };

function createInMemoryModelStore(): ModelManagementStore {
  const connections = new Map<string, Record<string, unknown>>();
  const models = new Map<string, Record<string, unknown>>();
  const assignments = new Map<string, Record<string, unknown>>();

  const query: ModelManagementStore['query'] = async (sql, params = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('INSERT INTO ai_model_connection')) {
      const [id, workspace_id, provider, display_name, base_url, status] = params;
      connections.set(String(id), { id, workspace_id, provider, display_name, base_url, status, last_checked_at: null, updated_at: new Date() });
      return { rows: [] as any };
    }
    if (q.startsWith('SELECT * FROM ai_model_connection WHERE workspace_id=$1 ORDER BY')) {
      return { rows: [...connections.values()].filter((c) => c.workspace_id === params[0]) as any };
    }
    if (q.startsWith('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2 AND status<>$3')) {
      return { rows: [...connections.values()].filter((c) => c.workspace_id === params[0] && c.id === params[1] && c.status !== params[2]) as any };
    }
    if (q.startsWith('SELECT * FROM ai_model_connection WHERE workspace_id=$1 AND id=$2')) {
      return { rows: [...connections.values()].filter((c) => c.workspace_id === params[0] && c.id === params[1]) as any };
    }
    if (q.startsWith('INSERT INTO ai_model_definition')) {
      const [connection_id, workspace_id, model_id, display_name, capabilitiesJson, qualification] = params;
      models.set(`${connection_id}:${model_id}`, {
        connection_id, workspace_id, model_id, display_name,
        capabilities: JSON.parse(String(capabilitiesJson)), qualification,
      });
      return { rows: [] as any };
    }
    if (q.startsWith('SELECT * FROM ai_model_definition WHERE workspace_id=$1')) {
      return { rows: [...models.values()].filter((m) => m.workspace_id === params[0]) as any };
    }
    if (q.startsWith('SELECT task,connection_id,model_id FROM ai_model_assignment')) {
      return { rows: [...assignments.values()].filter((a) => a.workspace_id === params[0] && a.enabled === true) as any };
    }
    if (q.startsWith('UPDATE ai_model_connection SET status=$1,last_checked_at=now()')) {
      const conn = connections.get(String(params[2]));
      if (conn && conn.workspace_id === params[1]) {
        conn.status = params[0];
        conn.last_checked_at = new Date();
      }
      return { rows: [] as any };
    }
    if (q.startsWith('UPDATE ai_model_connection SET status=$1,updated_at=now()')) {
      const conn = connections.get(String(params[2]));
      if (conn && conn.workspace_id === params[1]) conn.status = params[0];
      return { rows: [] as any };
    }
    if (q.startsWith('UPDATE ai_model_definition SET qualification=$1,capabilities=$2,updated_at=now() WHERE workspace_id=$3 AND connection_id=$4 AND model_id=$5')) {
      const m = models.get(`${params[3]}:${params[4]}`);
      if (m && m.workspace_id === params[2]) {
        m.qualification = params[0];
        m.capabilities = JSON.parse(String(params[1]));
      }
      return { rows: [] as any };
    }
    if (q.includes('FROM ai_model_connection c JOIN ai_model_definition m')) {
      const [ws, connId, modelId] = params;
      const c = connections.get(String(connId));
      const m = models.get(`${connId}:${modelId}`);
      if (!c || !m || c.workspace_id !== ws) return { rows: [] as any };
      return { rows: [{ connection_id: c.id, provider: c.provider, base_url: c.base_url, status: c.status, model_id: m.model_id, qualification: m.qualification }] as any };
    }
    if (q.startsWith('INSERT INTO ai_model_assignment')) {
      const [workspace_id, task, connection_id, model_id] = params;
      assignments.set(`${workspace_id}:${task}`, { workspace_id, task, connection_id, model_id, enabled: true });
      return { rows: [] as any };
    }
    if (q.startsWith('UPDATE ai_model_assignment SET enabled=false')) {
      for (const a of assignments.values()) {
        if (a.workspace_id === params[0] && a.connection_id === params[1]) a.enabled = false;
      }
      return { rows: [] as any };
    }
    throw new Error(`Unhandled SQL in in-memory test store: ${q}`);
  };

  return { query, withTransaction: async (fn) => fn({ query }) };
}

describe('ModelManagementService', () => {
  const servers: Server[] = [];
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('requires a durable store for mutations and reports all 7 providers as executable in catalog', async () => {
    const service = new ModelManagementService();
    expect(() => service.catalog(sales)).toThrowError(DurableAgentRuntimeError);
    const catalog = service.catalog(admin);
    expect(catalog).toHaveLength(7);
    expect(catalog.every((item) => item.adapter === 'executable')).toBe(true);
    await expect(service.addConnection(admin, { provider: 'openai_compatible', displayName: 'Lab loopback', baseUrl: 'http://127.0.0.1:4123' })).rejects.toThrow(DurableAgentRuntimeError);
  });

  it('rejects non-loopback endpoints for openai_compatible and arbitrary hosts for hosted providers', async () => {
    const service = new ModelManagementService();
    await expect(service.addConnection(admin, { provider: 'anthropic', displayName: 'Claude catalog' })).rejects.toThrow(DurableAgentRuntimeError);
    await expect(service.addConnection(admin, { provider: 'openai_compatible', displayName: 'bad', baseUrl: 'https://example.com' })).rejects.toThrow(/loopback/i);
    await expect(service.addConnection(admin, { provider: 'openai', displayName: 'bad-host', baseUrl: 'https://evil.example.com' })).rejects.toThrow(DurableAgentRuntimeError);
  });

  it('testConnection verifies transport ONLY without blanket model qualification; qualifyModel promotes ONLY the tested model', async () => {
    const challengedModels: string[] = [];
    const server = createServer((req, res) => {
      const bufs: Buffer[] = [];
      req.on('data', (d: Buffer) => bufs.push(d));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(bufs).toString('utf8')) as { model?: string; messages?: Array<{ role?: string; content: string }> };
        if (body.model === 'connection-test') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        challengedModels.push(String(body.model));
        const userMsg = body.messages?.find((m) => m.role === 'user' && m.content.includes('probeSourceId'))?.content ?? '';
        const jsonMatch = /\{"modelId"[\s\S]*?"probeSourceId"[^}]*\}/.exec(userMsg);
        const challenge = jsonMatch ? (JSON.parse(jsonMatch[0]) as { modelId: string; nonce: string; probeSourceId: string }) : null;

        if (body.model === 'model-broken') {
          // Return malformed challenge payload -> must fail qualification!
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ status: 'ok', qualifiedModelId: 'wrong-id', echoNonce: 'bad', citations: [{ sourceId: challenge?.probeSourceId, quote: 'bad' }] }) } }] }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          model: body.model,
          choices: [{
            message: {
              content: JSON.stringify({
                status: 'ok',
                qualifiedModelId: challenge?.modelId,
                echoNonce: challenge?.nonce,
                citations: [{ sourceId: challenge?.probeSourceId, quote: challenge?.nonce }],
              }),
            },
          }],
          usage: { prompt_tokens: 15, completion_tokens: 10 },
        }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const port = (server.address() as { port: number }).port;

    const store = createInMemoryModelStore();
    const service = new ModelManagementService(
      store,
      ({ provider, baseUrl, modelId }) => createMultiProviderModelAdapter({
        provider: provider === 'deterministic' ? 'openai_compatible' : provider,
        baseUrl,
        modelId,
        allowLoopbackForTest: true,
      }),
    );

    const conn = await service.addConnection(admin, { provider: 'openai', displayName: 'OpenAI Lab', baseUrl: `http://127.0.0.1:${port}` });
    await service.registerModel(admin, conn.connectionId, { modelId: 'gpt-4.1-mini', displayName: 'GPT 4.1 Mini' });
    await service.registerModel(admin, conn.connectionId, { modelId: 'gpt-4.1-untested', displayName: 'GPT 4.1 Untested' });
    await service.registerModel(admin, conn.connectionId, { modelId: 'model-broken', displayName: 'Broken Model' });

    // 1. testConnection marks connection offline_verified ONLY — all 3 models remain registry_only!
    const tested = await service.testConnection(admin, conn.connectionId);
    expect(tested.status).toBe('offline_verified');
    expect(tested.models.map((m) => [m.modelId, m.qualification])).toEqual([
      ['gpt-4.1-mini', 'registry_only'],
      ['gpt-4.1-untested', 'registry_only'],
      ['model-broken', 'registry_only'],
    ]);

    // Unqualified model CANNOT be assigned yet!
    await expect(service.assign(admin, { task: 'complex_reasoning', connectionId: conn.connectionId, modelId: 'gpt-4.1-mini' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    // 2. Broken model fails qualification challenge and remains registry_only
    await expect(service.qualifyModel(admin, conn.connectionId, 'model-broken'))
      .rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 422 });

    // 3. Qualify ONLY gpt-4.1-mini via HTTP route POST /v1/ai-center/models/connections/:connectionId/models/:modelId/qualify
    const users: Record<string, AuthContext> = { admin, sales };
    const mod = await Test.createTestingModule({
      controllers: [AiCenterController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }: { headers: Record<string, string | undefined> }) => (headers.authorization ? users[headers.authorization] ?? null : null) } },
        { provide: DurableAgentRuntimeService, useValue: {} },
        { provide: ModelManagementService, useValue: service },
      ],
    }).compile();
    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();

    // Non-admin & unauth blocked fail-closed
    expect((await app.inject({ method: 'POST', url: `/v1/ai-center/models/connections/${conn.connectionId}/models/gpt-4.1-mini/qualify` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: `/v1/ai-center/models/connections/${conn.connectionId}/models/gpt-4.1-mini/qualify`, headers: { authorization: 'sales' } })).statusCode).toBe(403);

    const qualRes = await app.inject({
      method: 'POST',
      url: `/v1/ai-center/models/connections/${conn.connectionId}/models/gpt-4.1-mini/qualify`,
      headers: { authorization: 'admin' },
    });
    expect(qualRes.statusCode).toBe(200);
    expect(qualRes.headers['cache-control']).toBe('no-store');
    expect(qualRes.json()).toMatchObject({ modelId: 'gpt-4.1-mini', qualification: 'offline_contract_verified', challengeVerified: true });
    expect(challengedModels).toContain('gpt-4.1-mini');

    // Sibling model STILL registry_only, ONLY gpt-4.1-mini promoted!
    const snap = await service.snapshot(admin);
    const updatedConn = snap.connections.find((c) => c.connectionId === conn.connectionId)!;
    expect(updatedConn.models.find((m) => m.modelId === 'gpt-4.1-mini')?.qualification).toBe('offline_contract_verified');
    expect(updatedConn.models.find((m) => m.modelId === 'gpt-4.1-untested')?.qualification).toBe('registry_only');
    expect(updatedConn.models.find((m) => m.modelId === 'model-broken')?.qualification).toBe('registry_only');

    // Now gpt-4.1-mini can be assigned, while gpt-4.1-untested STILL cannot!
    const assigned = await service.assign(admin, { task: 'complex_reasoning', connectionId: conn.connectionId, modelId: 'gpt-4.1-mini' });
    expect(assigned.assignments.complex_reasoning).toBe(`${conn.connectionId}:gpt-4.1-mini`);
    await expect(service.assign(admin, { task: 'reply_draft', connectionId: conn.connectionId, modelId: 'gpt-4.1-untested' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('discovers live provider models via GET /discover and falls back to presets when offline', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/api/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          data: [
            { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL', context_length: 131072, architecture: { modality: 'text+image->text' }, pricing: { prompt: '0', completion: '0' } },
            { id: 'tencent/hy4-flash', name: 'Hunyuan 4 Flash', context_length: 65536, architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0.0000002', completion: '0.0000004' } },
          ],
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const port = (server.address() as { port: number }).port;

    const store = createInMemoryModelStore();
    const service = new ModelManagementService(store);
    const liveConn = await service.addConnection(admin, { provider: 'openrouter', displayName: 'OR Lab', baseUrl: `http://127.0.0.1:${port}/api/v1` });

    const users: Record<string, AuthContext> = { admin, sales };
    const mod = await Test.createTestingModule({
      controllers: [AiCenterController],
      providers: [
        { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }: { headers: Record<string, string | undefined> }) => (headers.authorization ? users[headers.authorization] ?? null : null) } },
        { provide: DurableAgentRuntimeService, useValue: {} },
        { provide: ModelManagementService, useValue: service },
      ],
    }).compile();
    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('v1');
    await app.init();

    // Fail-closed auth checks
    expect((await app.inject({ method: 'GET', url: `/v1/ai-center/models/connections/${liveConn.connectionId}/discover` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/v1/ai-center/models/connections/${liveConn.connectionId}/discover`, headers: { authorization: 'sales' } })).statusCode).toBe(403);

    const res = await app.inject({
      method: 'GET',
      url: `/v1/ai-center/models/connections/${liveConn.connectionId}/discover`,
      headers: { authorization: 'admin' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json() as { provider: string; source: string; models: Array<{ modelId: string; supportsVision: boolean; pricingHint?: string }> };
    expect(body.provider).toBe('openrouter');
    expect(body.source).toBe('live');
    expect(body.models.map((m) => m.modelId)).toEqual(['nvidia/nemotron-3.5-super-vl:free', 'tencent/hy4-flash']);
    expect(body.models[0].supportsVision).toBe(true);
    expect(body.models[0].pricingHint).toBe('Miễn phí');

    // Offline fallback returns curated presets without throwing
    const offlineConn = await service.addConnection(admin, { provider: 'anthropic', displayName: 'Claude Preset' });
    const fallback = await service.discoverModels(admin, offlineConn.connectionId);
    expect(fallback.source).toBe('preset');
    expect(fallback.models.length).toBeGreaterThan(0);
  });
});
