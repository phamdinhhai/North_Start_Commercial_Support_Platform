import { execFile, spawn } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { IntegrationIntake } from '../../application/integration/intake';
import { PgMembershipStore } from '../membership/pg-membership.store';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;

suite('scoped Pancake POS MCP transport',()=>{
  it('initializes a real stdio process and reuses durable order read and revocation',async()=>{
    const workspaceId='fixture-mcp-'+randomUUID(),connectionId='fixture-pos-order',accessToken='pancake-pos-fixture-mcp';
    const scope={workspaceId,connectionId,accountId:'99',pageId:'99',providerSurface:'pancake-pos',target:{orderId:'fixture-42'}};
    const db=new PostgresService({connectionString:process.env.TEST_DATABASE_URL});
    let app:NestFastifyApplication|undefined;
    let child:ReturnType<typeof spawn>|undefined;
    let pipe:ReturnType<typeof createInterface>|undefined;
    let requests=0;
    const provider=createServer((req,res)=>{
      const url=new URL(req.url??'/','http://127.0.0.1');
      requests++;
      if(req.method!=='GET'||url.pathname!=='/api/v1/shops/99/orders/42'||url.searchParams.get('api_key')!==accessToken){
        res.writeHead(403).end('{}');
        return;
      }
      res.writeHead(200,{'content-type':'application/json'})
        .end(JSON.stringify({id:42,shop_id:99,status:1,note:'fixture-private-mcp-marker'}));
    });
    try {
      await new Promise<void>(done=>provider.listen(0,'127.0.0.1',done));
      await new Migrator(db,loadMigrations()).up();
      await db.query('INSERT INTO workspace(id,name) VALUES($1,$1)',[workspaceId]);
      const membership=await new PgMembershipStore(db).grant({workspaceId,issuer:'https://fixture.invalid',subject:'fixture-mcp-admin',baseRole:'admin'});
      const ctx={workspaceId,userId:membership.userId,role:'admin' as const,isDemo:false};
      const env={DEPLOYMENT_MODE:'test',NODE_ENV:'test',PILOT_STORE_MODE:'memory',AUTH_MODE:'legacy',
        AIL_RESEARCH_ENABLED:'true',HYBRID_FIXTURE_ENABLED:'true',PANCAKE_POS_CONTEXT_FIXTURE_ENABLED:'true',
        AIL_SIGNING_SECRET:randomBytes(32).toString('hex'),AIL_SCOPE_ALLOWLIST:JSON.stringify([scope]),
        HYBRID_API_FIXTURES_JSON:JSON.stringify([{...scope,accessToken,expiresAt:'2099-01-01T00:00:00Z',
          baseUrl:'http://127.0.0.1:'+(provider.address() as AddressInfo).port}])};
      for(const [key,value] of Object.entries(env))vi.stubEnv(key,value);
      const mod=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(PostgresService)
        .useValue(new PostgresService({connectionString:process.env.TEST_DATABASE_URL})).compile();
      app=mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter(),{logger:false});
      app.setGlobalPrefix('v1');
      await app.listen(0,'127.0.0.1');
      const intake=app.get(IntegrationIntake);
      const grant=await intake.enrollAsPrincipal(ctx,{connectionId});
      const spawnEnv={SystemRoot:process.env.SystemRoot,NODE_ENV:'test',DEPLOYMENT_MODE:'test',
        PANCAKE_POS_MCP_FIXTURE_ENABLED:'true',MCP_BACKEND_ORIGIN:await app.getUrl(),
        MCP_ENROLLMENT_TOKEN:grant.token,MCP_ENROLLMENT_ID:grant.enrollmentId,MCP_WORKSPACE_ID:workspaceId,
        MCP_CONNECTION_ID:connectionId,MCP_SHOP_ID:'99',MCP_ORDER_ID:'42'};
      await expect(promisify(execFile)(process.execPath,['scripts/pancake-pos-mcp-stdio.mjs'],{
        env:{...spawnEnv,MCP_WORKSPACE_ID:'fixture-foreign-workspace'},windowsHide:true,timeout:3000,
      })).rejects.toMatchObject({stderr:expect.stringContaining('MCP_BOUND_ENROLLMENT_REQUIRED')});
      child=spawn(process.execPath,['scripts/pancake-pos-mcp-stdio.mjs'],{env:spawnEnv,stdio:'pipe',windowsHide:true});
      const processExit=once(child,'exit');
      child.stderr!.resume();
      pipe=createInterface({input:child.stdout!});
      let id=0;
      const rpc=async(method:string,params?:object)=>{
        const response=once(pipe!,'line',{signal:AbortSignal.timeout(3000)});
        child!.stdin!.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
        const [line]=await Promise.race([response,processExit.then(()=>{throw new Error('MCP process exited');})]);
        const message=JSON.parse(String(line));
        expect(message.id).toBe(id);
        return message;
      };
      expect((await rpc('tools/list')).error.code).toBe(-32000);
      expect((await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}})).result)
        .toMatchObject({protocolVersion:'2025-06-18',capabilities:{tools:{}}});
      child.stdin!.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
      const listed=await rpc('tools/list');
      expect(listed.result.tools).toEqual([expect.objectContaining({name:'lookup_pancake_pos_order',
        inputSchema:expect.objectContaining({additionalProperties:false}),outputSchema:expect.objectContaining({additionalProperties:false})})]);
      const args={captureId:'fixture-mcp-order',sequence:1};
      expect((await rpc('tools/call',{name:'arbitrary_http',arguments:args})).error.code).toBe(-32602);
      expect((await rpc('tools/call',{name:'lookup_pancake_pos_order',arguments:{...args,orderId:'43'}})).error.code).toBe(-32602);
      expect(requests).toBe(0);
      const call=()=>rpc('tools/call',{name:'lookup_pancake_pos_order',arguments:args});
      const stored=(await call()).result;
      expect(stored).toMatchObject({isError:false,structuredContent:{shopId:'99',orderId:'42',nativeStatus:1,disposition:'stored',completeness:'UNKNOWN'}});
      expect(JSON.stringify(stored)).not.toContain('fixture-private-mcp-marker');
      const replay=(await call()).result;
      expect(replay.structuredContent).toMatchObject({receiptId:stored.structuredContent.receiptId,disposition:'duplicate'});
      const revoke = () => intake.revokeAsPrincipal(ctx,{enrollmentId:grant.enrollmentId});
      if (process.env.NS_EXTERNAL_MCP_SDK_VERIFICATION === 'true') {
        const { connectPosFixtureClient } = await import('../../../scripts/mcp-interop/pos-client.mjs');
        const sdkClient = await connectPosFixtureClient(spawnEnv);
        const pid = sdkClient.pid;
        expect(pid).toEqual(expect.any(Number));
        try {
          expect(sdkClient.serverVersion).toMatchObject({name:'north-start-pancake-pos'});
          expect(sdkClient.serverCapabilities).toMatchObject({tools:{}});
          expect((await sdkClient.list()).tools).toEqual([expect.objectContaining({name:'lookup_pancake_pos_order',
            inputSchema:expect.objectContaining({additionalProperties:false}),
            outputSchema:expect.objectContaining({additionalProperties:false})})]);
          await expect(sdkClient.invoke('lookup_pancake_pos_order',{...args,orderId:'43'})).rejects.toMatchObject({code:-32602});
          await expect(sdkClient.invoke('arbitrary_http',args)).rejects.toMatchObject({code:-32602});
          expect(await sdkClient.invoke('lookup_pancake_pos_order',args)).toMatchObject({isError:false,
            structuredContent:{...replay.structuredContent}});
          await revoke();
          expect(await sdkClient.invoke('lookup_pancake_pos_order',args)).toMatchObject({isError:true,
            content:[{type:'text',text:'AUTHORIZATION_UNAVAILABLE'}]});
        } finally {
          await sdkClient.close();
        }
        expect(() => process.kill(pid!,0)).toThrow(/ESRCH/u);
        console.log('Official MCP TypeScript SDK 1.32.2 client negotiated stdio, validated schemas and verified durable replay and revocation');
      } else {
        await revoke();
      }
      expect((await call()).result).toEqual({isError:true,content:[{type:'text',text:'AUTHORIZATION_UNAVAILABLE'}]});
      expect(requests).toBe(1);
      expect((await db.query('SELECT id FROM integration_receipt WHERE enrollment_id=$1',[grant.enrollmentId])).rowCount).toBe(1);
      expect((await db.query('SELECT id FROM lead WHERE workspace_id=$1',[workspaceId])).rowCount).toBe(0);
      child.stdin!.end();
      expect((await processExit)[0]).toBe(0);
    }finally{
      pipe?.close();
      if(child && child.exitCode===null && child.signalCode===null){
        const exiting=once(child,'exit',{signal:AbortSignal.timeout(3000)});
        child.kill();
        await exiting;
      }
      await app?.close();
      provider.closeAllConnections();
      await new Promise<void>(done=>provider.close(()=>done()));
      await db.onModuleDestroy();
      vi.unstubAllEnvs();
    }
  },15_000);
});
