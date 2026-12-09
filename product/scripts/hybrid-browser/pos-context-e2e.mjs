import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { openSync, closeSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { Client } from 'pg';
import { fixtureDatabaseName } from './durable-e2e-policy.mjs';
import { packageHybrid } from './package.mjs';

if (process.env.DATABASE_URL || process.env.TEST_DATABASE_URL) throw Error('DIRECT_DATABASE_URL_FORBIDDEN');
const adminUrl = new URL(process.env.NS_EXTERNAL_PG_ADMIN_URL ?? 'invalid:');
assert.ok(['postgresql:', 'postgres:'].includes(adminUrl.protocol) && adminUrl.hostname === '127.0.0.1' &&
  adminUrl.port && adminUrl.pathname === '/postgres' && !adminUrl.search && !adminUrl.hash, 'LOCAL_PG_MAINTENANCE_REQUIRED');
assert.ok(process.env.R414_TEMP_ROOT, 'EXPLICIT_EVIDENCE_DIRECTORY_REQUIRED');
const root = await mkdtemp(join(process.env.R414_TEMP_ROOT, 'north-pos-context-'));
const product = fileURLToPath(new URL('../../', import.meta.url));
const database = fixtureDatabaseName('qa_browser_r414_' + randomBytes(5).toString('hex'));
const isolatedUrl = new URL(adminUrl);
isolatedUrl.pathname = '/' + database;
const admin = new Client({ connectionString:adminUrl.href, connectionTimeoutMillis:3000 });
const scope = { workspaceId:'qa-browser-a', connectionId:'fixture-pos-context', accountId:'99',
  pageId:'fixture-pos-page', providerSurface:'pancake-pos', target:{orderId:'fixture-42'} };
const path = '/v1/hybrid/pancake-pos/order-context';
const privateMarker = 'fabricated-private-pos-marker';
const providerCalls = [];
const requests = [];
const acknowledgments = [];
const steps = [];
let child, browser, created = false, dropAck = true;
const servers = [];

async function listen(handler) {
  const server = createServer(handler);
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  servers.push(server);
  return server.address().port;
}
async function closeServer(server) {
  server.closeAllConnections();
  await new Promise((resolve,reject) => server.close(error => error ? reject(error) : resolve()));
}
async function until(read, label) {
  for (let i = 0; i < 100; i++) {
    const result = await read();
    if (result) return result;
    await delay(100);
  }
  throw Error(label);
}
const origin = port => 'http://127.0.0.1:' + port;

try {
  await admin.connect();
  const { rows:[version] } = await admin.query('SHOW server_version_num');
  assert.equal(Math.floor(Number(version.server_version_num) / 10000),16);
  await admin.query('CREATE DATABASE ' + database + ' TEMPLATE template0');
  created = true;
  const reservations = [await listen(),await listen(),await listen()];
  const [appPort,idpPort,controlPort] = reservations;
  for (let i = 0; i < reservations.length; i++) await closeServer(servers.shift());
  const app = origin(appPort);
  const secret = randomBytes(32).toString('hex');
  const apiKey = 'pancake-pos-fixture-context';
  const providerPort = await listen((req,res) => {
    const url = new URL(req.url, origin(80));
    providerCalls.push({method:req.method,path:url.pathname});
    if (req.method !== 'GET' || url.pathname !== '/api/v1/shops/99/orders/42' || url.searchParams.get('api_key') !== apiKey) {
      res.writeHead(403).end('{}');
      return;
    }
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({id:42,shop_id:99,status:1,note:privateMarker}));
  });
  const fixtureEnv = { ...process.env, R414_FIXTURE_CHILD:'true', QA_CONTROL_SECRET:secret, QA_DATABASE_URL:isolatedUrl.href,
    R414_APP_PORT:String(appPort), R414_IDP_PORT:String(idpPort), R414_CONTROL_PORT:String(controlPort),
    AIL_SIGNING_SECRET:randomBytes(32).toString('hex'), AIL_SCOPE_ALLOWLIST:JSON.stringify([scope]),
    PANCAKE_POS_CONTEXT_FIXTURE_ENABLED:'true', CONTENT_DIGEST_KEYS_JSON:JSON.stringify([
      {workspaceId:scope.workspaceId,activeKid:'fixture',keys:[{kid:'fixture',secretBase64:randomBytes(32).toString('base64')}]}]),
    HYBRID_API_FIXTURES_JSON:JSON.stringify([{workspaceId:scope.workspaceId,connectionId:scope.connectionId,
      accountId:scope.accountId,baseUrl:origin(providerPort),accessToken:apiKey,expiresAt:new Date(Date.now()+3600000).toISOString()}]) };
  const log = openSync(join(root,'fixture-app.log'),'a');
  try {
    child = fork(join(product,'scripts/hybrid-browser/durable-fixture.mjs'),[],{
      cwd:product,env:fixtureEnv,stdio:['ignore',log,log,'ipc'],windowsHide:true});
  } finally { closeSync(log); }
  let ready = false;
  child.on('message',message => { ready ||= message?.ready === true; });
  await until(() => {
    if (child.exitCode !== null) throw Error('FIXTURE_BOOT_FAILED');
    return ready;
  },'FIXTURE_READY_TIMEOUT');

  const proxy = origin(await listen(async (req,res) => {
    if (req.method !== 'POST' || req.url !== path) { res.writeHead(404).end(); return; }
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 4096) { res.writeHead(413).end(); return; }
      }
      requests.push(JSON.parse(body));
      const result = await fetch(app+path,{method:'POST',headers:{authorization:req.headers.authorization,
        'content-type':'application/json'},body,signal:AbortSignal.timeout(5000)});
      const response = await result.text();
      acknowledgments.push({status:result.status,body:JSON.parse(response)});
      if (dropAck && result.status === 201) { dropAck=false;res.destroy();return; }
      res.writeHead(result.status,{'content-type':'application/json'}).end(response);
    } catch { res.writeHead(502).end('{}'); }
  }));
  const site = origin(await listen((_req,res) => res.writeHead(200,{'content-type':'text/html'}).end(
    '<!doctype html><title>Synthetic order</title><p>'+privateMarker+'</p>')));
  const extension = join(root,'extension');
  const packaged = await packageHybrid(extension,true);
  let popup, order, auth;
  async function launch() {
    browser = await chromium.launchPersistentContext(join(root,'profile'),{channel:'chromium',headless:true,
      args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
    browser.setDefaultTimeout(12000);
    await browser.route('**/*',route => {
      const url = new URL(route.request().url());
      return url.hostname==='127.0.0.1'||url.protocol==='chrome-extension:' ? route.continue() : route.abort();
    });
    const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker',{timeout:12000});
    popup = await browser.newPage();
    await popup.goto('chrome-extension://'+new URL(worker.url()).host+'/hybrid-browser-runtime/popup.html');
    order = await browser.newPage();
    auth = await browser.newPage();
  }
  await launch();
  async function login(account) {
    await auth.goto(app+'/v1/auth/login');
    await auth.waitForURL(origin(idpPort)+'/authorize?*');
    await auth.getByLabel('Account').selectOption(account);
    await auth.getByRole('button',{name:'Continue'}).click();
    await auth.waitForURL(app+'/v1/operator');
  }
  const enroll = () => auth.evaluate(async connectionId => {
    const session = await (await fetch('/v1/auth/session')).json();
    const res = await fetch('/v1/integration/enrollments',{method:'POST',headers:{
      'content-type':'application/json','x-csrf-token':session.csrfToken},body:JSON.stringify({connectionId})});
    return {status:res.status,body:await res.json()};
  },scope.connectionId);
  await login('foreign');
  assert.equal((await enroll()).status,403);
  steps.push('FOREIGN_WORKSPACE_ENROLLMENT_DENIED');
  await login('admin');
  const grant = await enroll();
  assert.equal(grant.status,201);
  await popup.bringToFront();
  await popup.locator('#origin').fill(proxy);
  await popup.locator('#enrollment').fill(JSON.stringify(grant.body));
  await popup.locator('#configure').click();
  await popup.locator('#pos-context').waitFor({state:'visible'});
  const send = kind => popup.evaluate(kind => chrome.runtime.sendMessage({kind}),kind);
  const storage = () => popup.evaluate(async () => (await chrome.storage.local.get('northStartHybridV1')).northStartHybridV1);
  async function active(shop, id) {
    await order.goto(site+'/pos/shops/'+shop+'/orders/'+id);
    await order.bringToFront();
  }
  async function clickForActiveOrder(selector) {
    await order.bringToFront();
    await popup.locator(selector).evaluate(button => button.click());
  }
  async function browserStatus(status) {
    try { await until(async () => (await storage()).delivery === status,'EXPECTED_'+status); }
    catch (error) {
      const state = await storage();
      throw Error(JSON.stringify({expected:status,delivery:state.delivery,requests:requests.length,
        responses:acknowledgments.map(item => ({status:item.status,code:item.body?.code})),
        popup:JSON.parse(await popup.locator('#health').textContent())}),{cause:error});
    }
  }
  await active(98,42);
  assert.equal((await send('preview-pos-order')).ok,false);
  await active(99,43);
  assert.equal((await send('preview-pos-order')).ok,false);
  const invalid = await fetch(app+path,{method:'POST',headers:{authorization:'Bearer '+grant.body.token,
    'content-type':'application/json'},body:JSON.stringify({enrollmentId:grant.body.enrollmentId,
      captureId:'fixture-wrong-target',sequence:1,shopId:'99',orderId:'43'})});
  assert.equal(invalid.status,403);
  await active(99,42);
  assert.equal((await send('confirm-pos-order')).ok,false);
  await clickForActiveOrder('#preview-pos-order');
  await until(async () => (await popup.locator('#pos-preview').textContent()).includes('Order 42'),'PREVIEW_REQUIRED');
  assert.equal(providerCalls.length,0);
  assert.equal(requests.length,0);
  steps.push('SIGNED_SCOPE_AND_EXPLICIT_CONFIRMATION');
  await clickForActiveOrder('#confirm-pos-order');
  await browserStatus('retry-required');
  const pending = (await storage()).pending;
  assert.equal(acknowledgments[0].body.disposition,'stored');
  await browser.close();
  browser = null;
  await launch();
  assert.deepEqual((await storage()).pending,pending);
  await active(99,42);
  await clickForActiveOrder('#preview-pos-order');
  await until(async () => (await popup.locator('#pos-preview').textContent()).includes('Order 42'),'RESTART_PREVIEW_REQUIRED');
  await clickForActiveOrder('#confirm-pos-order');
  await browserStatus('ready');
  const replay = acknowledgments[1].body;
  assert.deepEqual(requests,[pending,pending]);
  assert.equal(replay.receiptId,acknowledgments[0].body.receiptId);
  assert.equal(replay.disposition,'duplicate');
  assert.deepEqual(providerCalls,[{method:'GET',path:'/api/v1/shops/99/orders/42'}]);
  await until(async () => (await popup.locator('#pos-result').textContent()).includes(replay.receiptId),'RESULT_NOT_RENDERED');
  assert.match(await popup.locator('#pos-result').textContent(),/Native status 1.*Coverage UNKNOWN/u);
  assert.equal(await popup.locator('#confirm-pos-order').isDisabled(),true);
  assert.ok(!JSON.stringify({replay,state:await storage()}).includes(privateMarker));
  await popup.locator('#pos-context').screenshot({path:join(root,'operator-view.png')});
  steps.push('SCOPED_GET_MINIMIZED_DISPLAY_AND_EXACT_REPLAY_AFTER_BROWSER_RESTART');
  const revoke = await fetch(origin(controlPort)+'/revoke-admin',{method:'POST',headers:{'x-qa-control':secret}});
  assert.equal(revoke.status,200);
  await clickForActiveOrder('#preview-pos-order');
  await until(async () => !(await popup.locator('#confirm-pos-order').isDisabled()),'REVOCATION_PREVIEW_REQUIRED');
  await clickForActiveOrder('#confirm-pos-order');
  await browserStatus('unauthorized');
  await until(async () => (await popup.locator('#pos-result').textContent()) === '','REVOKED_RESULT_RETAINED');
  assert.equal(providerCalls.length,1);
  assert.equal(acknowledgments[2].status,401);
  steps.push('PRINCIPAL_REVOCATION_CLEARS_DISPLAY_WITHOUT_PROVIDER_CALL');
  const db = new Client({connectionString:isolatedUrl.href});
  await db.connect();
  try {
    const {rows:[counts]} = await db.query(`SELECT
      (SELECT count(*) FROM integration_receipt)::int AS receipts,
      (SELECT count(*) FROM lead)::int AS leads,(SELECT count(*) FROM customer)::int AS customers,
      (SELECT count(*) FROM commercial_envelope)::int AS envelopes`);
    assert.deepEqual(counts,{receipts:1,leads:0,customers:0,envelopes:0});
  } finally { await db.end(); }
  steps.push('ONE_DURABLE_TECHNICAL_RECEIPT_ZERO_COMMERCIAL_ENTITIES');
  const proof = {result:'PASS',sourceSha:execFileSync('git',['rev-parse','HEAD'],{cwd:product,encoding:'utf8'}).trim(),
    packageSha256:packaged.zipSha256,postgres:Number(version.server_version_num),steps,providerCalls,receiptId:replay.receiptId};
  await writeFile(join(root,'verification.json'),JSON.stringify(proof,null,2)+'\n');
  console.log(JSON.stringify(proof),root);
} finally {
  try {
    const cleanup = [];
    if (browser) cleanup.push(browser.close());
    for (const server of servers) cleanup.push(closeServer(server));
    if (child && child.exitCode === null && child.signalCode === null) {
      cleanup.push(new Promise((resolve,reject) => {
        const timer = setTimeout(() => reject(Error('FIXTURE_SHUTDOWN_TIMEOUT')),5000);
        child.once('exit',() => { clearTimeout(timer);resolve(); });
        child.kill();
      }));
    }
    for (const result of await Promise.allSettled(cleanup)) {
      if (result.status === 'rejected') throw result.reason;
    }
  } finally {
    try {
      if (created) {
        await admin.query('DROP DATABASE '+database);
        assert.equal((await admin.query('SELECT 1 FROM pg_database WHERE datname=$1',[database])).rowCount,0);
        console.log('Dropped '+database);
      }
    } finally { await admin.end(); }
  }
}
