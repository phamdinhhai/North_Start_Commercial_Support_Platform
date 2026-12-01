import {createServer,type Server} from 'node:http';
import {afterEach,describe,expect,it} from 'vitest';
import {ConfiguredHybridFixtureReader} from './fixture-reader';
import type {IntegrationScope} from '../../ports/integration';

const servers:Server[]=[];
async function fixture(handler:(req:import('node:http').IncomingMessage,res:import('node:http').ServerResponse)=>void) {
 const server=createServer(handler); servers.push(server);
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();
 return `http://127.0.0.1:${typeof address==='object'&&address?address.port:0}`;
}
const scope:IntegrationScope={workspaceId:'fixture-workspace',connectionId:'fixture-hubspot',accountId:'fixture-portal',providerSurface:'hubspot-crm',pageId:'fixture-page',target:{contactId:'fixture-contact-2'}};

afterEach(async()=>{for(const server of servers.splice(0))await new Promise<void>(resolve=>server.close(()=>resolve()));});

describe('configured HubSpot synthetic provider read',()=>{
 it('uses the official SDK page endpoint, follows pagination, and returns only native identity',async()=>{
  const paths:string[]=[];
  const base=await fixture((req,res)=>{
   paths.push(req.url??'');
   expect(req.headers.authorization).toBe('Bearer hs-fixture');
   res.setHeader('content-type','application/json');
   const after=new URL(req.url??'/',base).searchParams.get('after');
   res.end(JSON.stringify(after?{results:[{id:'fixture-contact-2',properties:{firstname:'fixture-F',email:'private@example.test'}}]}:{results:[{id:'fixture-contact-1',properties:{firstname:'Other'}}],paging:{next:{after:'opaque-next'}}}));
  });
  const reader=new ConfiguredHybridFixtureReader(JSON.stringify([{workspaceId:scope.workspaceId,connectionId:scope.connectionId,accountId:scope.accountId,baseUrl:base,accessToken:'hs-fixture',expiresAt:'2099-01-01T00:00:00Z'}]));
  await expect(reader.read(scope)).resolves.toEqual({native:{accountId:'fixture-portal',contactId:'fixture-contact-2'},facts:{label:'fixture-F',lifecycle:'present'}});
  expect(paths).toHaveLength(2); expect(paths[0]).toContain('/crm/v3/objects/contacts'); expect(paths[1]).toContain('after=opaque-next');
 });
 it('rejects a target from another account before provider dispatch',async()=>{
  let calls=0; const base=await fixture((_,res)=>{calls++;res.end(JSON.stringify({results:[]}));});
  const reader=new ConfiguredHybridFixtureReader(JSON.stringify([{workspaceId:scope.workspaceId,connectionId:scope.connectionId,accountId:'foreign-account',baseUrl:base,accessToken:'hs-fixture',expiresAt:'2099-01-01T00:00:00Z'}]));
  await expect(reader.read(scope)).rejects.toThrow('CREDENTIAL_UNAVAILABLE'); expect(calls).toBe(0);
 });
 it('rejects malformed provider pages without fabricating completeness',async()=>{
  const base=await fixture((_,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({results:[{properties:{firstname:'Fixture'}}]}));});
  const reader=new ConfiguredHybridFixtureReader(JSON.stringify([{workspaceId:scope.workspaceId,connectionId:scope.connectionId,accountId:scope.accountId,baseUrl:base,accessToken:'hs-fixture',expiresAt:'2099-01-01T00:00:00Z'}]));
  await expect(reader.read(scope)).rejects.toThrow('HUBSPOT_SCHEMA_INVALID');
 });
});
