import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { connectPosFixtureClient } from './pos-client.mjs';

test('official SDK initializes, discovers and invokes the bounded POS server over stdio', async () => {
  const scope = { providerSurface:'pancake-pos', workspaceId:'fixture-workspace', connectionId:'fixture-pos',
    accountId:'99', target:{orderId:'fixture-42'} };
  const enrollmentId = 'fixture-enrollment';
  const token = 'fixture.' + Buffer.from(JSON.stringify({id:enrollmentId,scope})).toString('base64url') + '.fixture';
  const args = { captureId:'fixture-sdk', sequence:1 };
  let requests = 0, reads = 0, revoked = false;
  let captured;
  const backend = createServer(async (req,res) => {
    requests++;
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const deny = (status) => { res.writeHead(status,{'content-type':'application/json'}).end('{}'); };
    if (req.method !== 'POST' || req.url !== '/v1/hybrid/pancake-pos/order-context' ||
        req.headers.authorization !== 'Bearer '+token || revoked) { deny(401); return; }
    const input = JSON.parse(raw);
    if (JSON.stringify(input) !== JSON.stringify({enrollmentId,...args,shopId:'99',orderId:'42'})) { deny(400); return; }
    const duplicate = Boolean(captured);
    if (!duplicate) { reads++; captured = input; }
    res.writeHead(201,{'content-type':'application/json'}).end(JSON.stringify({
      ...input, workspaceId:scope.workspaceId,connectionId:scope.connectionId,nativeStatus:1,
      disposition:duplicate?'duplicate':'stored',receiptId:'fixture-technical-receipt',completeness:'UNKNOWN',
      note:'fixture-upstream-private-marker',
    }));
  });
  backend.listen(0,'127.0.0.1');
  await once(backend,'listening');
  const env = { DEPLOYMENT_MODE:'test',NODE_ENV:'test',PANCAKE_POS_MCP_FIXTURE_ENABLED:'true',
    MCP_BACKEND_ORIGIN:'http://127.0.0.1:'+backend.address().port, MCP_ENROLLMENT_TOKEN:token,
    MCP_ENROLLMENT_ID:enrollmentId,MCP_WORKSPACE_ID:scope.workspaceId,MCP_CONNECTION_ID:scope.connectionId,
    MCP_SHOP_ID:'99',MCP_ORDER_ID:'42' };
  let client;
  try {
    client = await connectPosFixtureClient(env);
    assert.equal(client.serverVersion?.name,'north-start-pancake-pos');
    assert.deepEqual(client.serverCapabilities,{tools:{}});
    const {tools} = await client.list();
    assert.deepEqual(tools.map(tool => tool.name),['lookup_pancake_pos_order']);
    assert.equal(tools[0].inputSchema.additionalProperties,false);
    assert.equal(tools[0].outputSchema.additionalProperties,false);
    await assert.rejects(client.invoke('arbitrary_http',args),{code:-32602});
    await assert.rejects(client.invoke('lookup_pancake_pos_order',{...args,orderId:'43'}),{code:-32602});
    assert.equal(requests,0);
    const first = await client.invoke('lookup_pancake_pos_order',args);
    assert.equal(first.structuredContent.disposition,'stored');
    assert.equal(first.structuredContent.nativeStatus,1);
    assert.ok(!JSON.stringify(first).includes('fixture-upstream-private-marker'));
    const firstPid = client.pid;
    await client.close();
    assert.throws(() => process.kill(firstPid,0),{code:'ESRCH'});
    client = await connectPosFixtureClient(env);
    await client.list();
    const replay = await client.invoke('lookup_pancake_pos_order',args);
    assert.deepEqual(replay.structuredContent,{...first.structuredContent,disposition:'duplicate'});
    revoked = true;
    const denied = await client.invoke('lookup_pancake_pos_order',args);
    assert.equal(denied.isError,true);
    assert.deepEqual(denied.content,[{type:'text',text:'AUTHORIZATION_UNAVAILABLE'}]);
    assert.equal(reads,1);
    assert.equal(requests,3);
  } finally {
    if (client) {
      const pid = client.pid;
      await client.close();
      if (pid) assert.throws(() => process.kill(pid,0),{code:'ESRCH'});
    }
    backend.closeAllConnections();
    await new Promise((resolve,reject) => backend.close(error=>error?reject(error):resolve()));
  }
});
