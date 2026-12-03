const fail = code => { throw Error(code); };
if (process.env.DEPLOYMENT_MODE !== 'test' || process.env.NODE_ENV !== 'test' ||
    process.env.PANCAKE_POS_MCP_FIXTURE_ENABLED !== 'true' ||
    /^(prod|production|pilot)$/iu.test(process.env.APP_MODE?.trim() ?? '')) fail('MCP_FIXTURE_DISABLED');
const base = new URL(process.env.MCP_BACKEND_ORIGIN ?? 'invalid:');
if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port ||
    base.pathname !== '/' || base.search || base.hash || base.username || base.password) fail('MCP_LOOPBACK_ORIGIN_REQUIRED');
const {MCP_ENROLLMENT_TOKEN:token,MCP_ENROLLMENT_ID:enrollmentId,MCP_WORKSPACE_ID:workspaceId,
  MCP_CONNECTION_ID:connectionId,MCP_SHOP_ID:shopId,MCP_ORDER_ID:orderId} = process.env;
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value);
if (!token || token.length > 4096 || /\s/u.test(token) || ![enrollmentId,workspaceId,connectionId].every(validId) ||
    ![shopId,orderId].every(value => typeof value === 'string' && /^[1-9]\d{0,19}$/u.test(value))) {
  fail('MCP_BOUND_ENROLLMENT_REQUIRED');
}
// These claims bind private deployment settings. The backend authenticates the token
// and checks that its issuing membership and enrollment are still active on every call.
let advertised;
try { advertised=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')); }
catch { fail('MCP_BOUND_ENROLLMENT_REQUIRED'); }
if (advertised?.id!==enrollmentId || advertised.scope?.providerSurface!=='pancake-pos' ||
    advertised.scope.workspaceId!==workspaceId || advertised.scope.connectionId!==connectionId ||
    advertised.scope.accountId!==shopId || advertised.scope.target?.orderId!=='fixture-'+orderId) {
  fail('MCP_BOUND_ENROLLMENT_REQUIRED');
}
const name = 'lookup_pancake_pos_order';
const inputSchema = {type:'object',additionalProperties:false,required:['captureId','sequence'],
  properties:{captureId:{type:'string',pattern:'^[A-Za-z0-9_.:-]{1,256}$'},sequence:{type:'integer',minimum:1}}};
const outputSchema = {type:'object',additionalProperties:false,required:['receiptId','shopId','orderId','nativeStatus','disposition','completeness'],
  properties:{receiptId:{type:'string'},shopId:{type:'string'},orderId:{type:'string'},nativeStatus:{type:['integer','null']},
    disposition:{enum:['stored','duplicate']},completeness:{const:'UNKNOWN'}}};
const write = value => process.stdout.write(JSON.stringify(value)+'\n');
const error = (id,code,message=code) => write({jsonrpc:'2.0',id,error:{code,message}});
const result = (id,value) => write({jsonrpc:'2.0',id,result:value});
async function body(response) {
  const reader = response.body?.getReader();
  if (!reader) fail('BACKEND_BODY_REQUIRED');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) { await reader.cancel(); fail('BACKEND_BODY_TOO_LARGE'); }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { reader.releaseLock(); }
}
async function call(id,params) {
  if (!params || params.name !== name || Object.keys(params).sort().join() !== 'arguments,name') return error(id,-32602,'tool unavailable');
  const args = params.arguments;
  if (!args || Object.keys(args).sort().join() !== 'captureId,sequence' || typeof args.captureId !== 'string' ||
      !/^[A-Za-z0-9_.:-]{1,256}$/u.test(args.captureId) || !Number.isSafeInteger(args.sequence) || args.sequence < 1) {
    return error(id,-32602,'invalid arguments');
  }
  try {
    const response = await fetch(new URL('v1/hybrid/pancake-pos/order-context',base),{method:'POST',redirect:'error',
      cache:'no-store',signal:AbortSignal.timeout(5000),headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({enrollmentId,captureId:args.captureId,sequence:args.sequence,shopId,orderId})});
    const value = await body(response);
    if (!response.ok) return result(id,{isError:true,content:[{type:'text',text:[401,403].includes(response.status)?'AUTHORIZATION_UNAVAILABLE':'BACKEND_REJECTED'}]});
    if (!value || value.workspaceId !== workspaceId || value.enrollmentId !== enrollmentId || value.connectionId !== connectionId ||
        value.shopId !== shopId || value.orderId !== orderId || value.captureId !== args.captureId || value.sequence !== args.sequence ||
        !validId(value.receiptId) || !['stored','duplicate'].includes(value.disposition) || value.completeness !== 'UNKNOWN' ||
        (value.nativeStatus !== null && !Number.isSafeInteger(value.nativeStatus))) return error(id,-32000,'invalid bounded result');
    const bounded = {receiptId:value.receiptId,shopId:value.shopId,orderId:value.orderId,nativeStatus:value.nativeStatus,
      disposition:value.disposition,completeness:value.completeness};
    return result(id,{content:[{type:'text',text:JSON.stringify(bounded)}],structuredContent:bounded,isError:false});
  } catch { return error(id,-32000,'backend unavailable'); }
}
let phase = 'new';
async function line(raw) {
  let message;
  try { message=JSON.parse(raw); } catch { return error(null,-32700,'parse error'); }
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return error(null,-32600,'invalid request');
  if (message.id === undefined) {
    if (message.method === 'notifications/initialized' && phase === 'initializing') phase='ready';
    return;
  }
  if (!Number.isSafeInteger(message.id) && !(typeof message.id === 'string' && message.id.length <= 128)) return error(null,-32600,'invalid id');
  if (message.method === 'initialize') {
    if (phase !== 'new' || typeof message.params?.protocolVersion !== 'string') return error(message.id,-32602,'invalid initialization');
    phase = 'initializing';
    return result(message.id,{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'north-start-pancake-pos',version:'0.1.0'}});
  }
  if (message.method === 'ping') return result(message.id,{});
  if (phase !== 'ready') return error(message.id,-32000,'MCP initialization required');
  if (message.method === 'tools/list') return result(message.id,{tools:[{name,description:'Scoped Pancake POS order lookup',inputSchema,outputSchema}]});
  if (message.method === 'tools/call') return call(message.id,message.params);
  return error(message.id,-32601,'method not found');
}
let pending = Buffer.alloc(0);
for await (const chunk of process.stdin) {
  let start = 0;
  while (start < chunk.length) {
    const end = chunk.indexOf(10,start);
    const part = chunk.subarray(start,end < 0 ? chunk.length : end);
    if (pending.length + part.length > 32768) {
      error(null,-32600,'message too large');
      process.exit(1);
    }
    pending = Buffer.concat([pending,part]);
    if (end < 0) break;
    await line(pending.toString('utf8'));
    pending = Buffer.alloc(0);
    start = end + 1;
  }
}
