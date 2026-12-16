import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const frontendRoot = resolve(import.meta.dirname, '..');
const distDir = resolve(frontendRoot, 'dist');

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

async function freePort() {
  const s = createNetServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('built CSS generates matching data-[orientation=...] rules for Tabs horizontal stacking and vertical layout', (t) => {
  const assetsDir = join(distDir, 'assets');
  if (!existsSync(assetsDir)) {
    t.skip('frontend/dist/assets not built yet (run npm run build before test:contract)');
    return;
  }
  const cssFiles = readFileSync(join(distDir, 'index.html'), 'utf8').match(/assets\/[^"']+\.css/g) ?? [];
  assert.ok(cssFiles.length > 0, 'index.html must reference built CSS');
  const css = cssFiles.map((rel) => readFileSync(join(distDir, rel), 'utf8')).join('\n');

  assert.match(css, /\[data-orientation=horizontal\]\{flex-direction:column\}/);
  assert.match(css, /:where\(\.group\\\/tabs\)\[data-orientation=horizontal\] \*\)\{height:calc\(var\(--spacing\) \* 9\)\}/);
  assert.match(css, /:where\(\.group\\\/tabs\)\[data-orientation=vertical\] \*\)\{flex-direction:column\}/);
  assert.match(css, /:where\(\.group\\\/tabs\)\[data-orientation=vertical\] \*\)\{height:fit-content\}/);
  assert.match(css, /:where\(\.group\\\/tabs\)\[data-orientation=vertical\] \*\)\{width:100%\}/);
});

test('LeadDetail horizontal Tabs stacks above the audit timeline and source links without aside pointer interception at 1440px', async (t) => {
  const browserPath = findBrowserExecutable();
  if (!browserPath || !existsSync(join(distDir, 'index.html'))) {
    t.skip('No local Chromium/Edge binary or frontend/dist build available');
    return;
  }

  const port = await freePort();
  const cdpPort = await freePort();
  const server = createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    if (url === '/v1/auth/session') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ authenticated: true, csrfToken: 'tok', context: { userId: 'admin-1', role: 'admin', workspaceId: 'ws-1' } }));
      return;
    }
    if (url === '/v1/pilot/leads/lead-1') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        lead: { id: 'lead-1', displayName: 'Layout Check Lead', status: 'Contacting', owner: 'admin-1' },
        version: 3,
        currentContext: 'Initial commercial context',
        sourceEnvelopeId: 'env-1',
        workItems: [],
        outcomes: [],
      }));
      return;
    }
    if (url === '/v1/pilot/leads/lead-1/contact-attempts') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [], truth: {} }));
      return;
    }
    if (url === '/v1/pilot/leads/lead-1/qualification' || url === '/v1/pilot/meta-observation-admissions/observations') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(url.endsWith('/qualification') ? { completeness: 'UNKNOWN' } : { items: [] }));
      return;
    }
    if (url === '/v1/pilot/leads/lead-1/timeline' || url === '/v1/pilot/leads/lead-1/evidence') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(url.endsWith('/timeline') ? {
        history: [{
          id: 'event-1',
          eventType: 'lead_transition',
          actor: 'admin-1',
          previousValue: 'Accepted',
          newValue: 'Contacting',
          reason: 'Tiếp tục tư vấn',
          timestamp: '2026-12-08T11:00:00.000Z',
        }],
      } : { items: [{ envelopeId: 'env-1', rawPayload: { utterance: 'Primary evidence' } }] }));
      return;
    }
    if (url === '/v1/source-integrations/leads/lead-1/source-links') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        items: [{
          id: 'lnk-1',
          leadId: 'lead-1',
          connectionId: 'conn-1',
          receiptId: 'rcpt-1234567890',
          evidenceEnvelopeId: 'env-1',
          version: 1,
          action: 'link',
          linkage: 'explicit',
          verification: 'UNVERIFIED',
        }],
      }));
      return;
    }
    if (url === '/v1/source-integrations/leads/lead-1/evidence') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        items: [{
          receipt: { connectionId: 'conn-1', receiptId: 'rcpt-1234567890', envelopeId: 'env-1' },
          observation: { displayName: 'Pancake Customer', provider: 'pancake' },
        }],
      }));
      return;
    }
    if (url === '/v1/pilot/leads') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [{ leadId: 'lead-2', displayName: 'Target Lead', ownerUserId: 'admin-1' }] }));
      return;
    }
    if (url.startsWith('/v1/') && !url.startsWith('/v1/app/')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 'UNEXPECTED_FIXTURE_ROUTE' }));
      return;
    }
    let rel = url.startsWith('/v1/app/') ? url.slice('/v1/app/'.length) : 'index.html';
    if (!rel || !existsSync(join(distDir, rel))) rel = 'index.html';
    const file = join(distDir, rel);
    const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));

  const userDataDir = join(tmpdir(), `ns-tabs-layout-${process.pid}-${Date.now()}`);
  mkdirSync(userDataDir, { recursive: true });
  const browser = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--window-size=1440,900',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let ws;
  const trace = [];
  try {
    let wsUrl;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json());
        const page = list.find((entry) => entry.type === 'page');
        if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(wsUrl, 'Headless browser CDP endpoint did not become ready');

    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let msgId = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { resolve: ok, reject: fail } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) fail(new Error(m.error.message)); else ok(m.result);
      }
      if (m.method === 'Network.responseReceived') {
        const { url, status } = m.params.response;
        if (url.startsWith(`http://127.0.0.1:${port}/`)) trace.push({ url: new URL(url).pathname, status });
      }
      if (m.method === 'Network.loadingFailed') trace.push({ networkError: m.params.errorText });
      if (m.method === 'Runtime.exceptionThrown') {
        const { text, exception } = m.params.exceptionDetails;
        trace.push({ exception: exception?.description ?? text });
      }
      if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
        trace.push({ console: m.params.type, message: m.params.args.map(value => value.description ?? value.value) });
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return r.result.value;
    };

    await Promise.all([send('Runtime.enable'), send('Network.enable')]);
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/v1/app/#/leads/lead-1/show` });

    // Wait for LeadDetail tabs to render
    let foundHistoryTab = false;
    for (let i = 0; i < 30; i++) {
      foundHistoryTab = await evalJs(`(() => {
        const header = document.querySelector('[data-testid="lead-sales-decision-header"]');
        const btn = header?.querySelector('button');
        if (header?.querySelectorAll('dt').length === 5 && btn) { btn.click(); return true; }
        return false;
      })()`);
      if (foundHistoryTab) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!foundHistoryTab) {
      const dom = await evalJs(`({ path: location.hash, title: document.title, text: document.body.innerText.slice(0, 1000),
        tabs: [...document.querySelectorAll('[role="tab"]')].map(el => ({ label: el.textContent, selected: el.getAttribute('aria-selected') })) })`);
      assert.fail(`Five Sales summary questions and a link to the history tab must render. ${JSON.stringify({ dom, trace })}`);
    }

    // Wait for SourceAssociationPanel links and evidence to render and verify history tab is active
    let panelReady = false;
    for (let i = 0; i < 30; i++) {
      panelReady = await evalJs(`(() => {
        const btn = [...document.querySelectorAll('[role="tab"]')].find(el => el.textContent.includes('Lịch sử'));
        if (btn?.getAttribute('aria-selected') !== 'true') return false;
        const panel = document.querySelector('[data-testid="source-link-rcpt-1234567890"]')?.closest('[data-slot="tabs-content"]');
        const timeline = document.querySelector('[data-testid="lead-audit-timeline"]');
        return Boolean(panel && !panel.hidden && panel.offsetParent !== null &&
          timeline?.innerText.includes('Cập nhật trạng thái') &&
          timeline?.innerText.includes('Tiếp tục tư vấn') &&
          timeline?.querySelector('details:not([open])'));
      })()`);
      if (panelReady) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(panelReady, true, 'SourceAssociationPanel must render visible inside History tab');

    // Select admin-owned target lead so the Link button is enabled too
    await evalJs(`(() => {
      const select = document.querySelector('select[aria-label="Lead đích cho source association"]');
      if (select) {
        select.value = 'lead-2';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    await new Promise((r) => setTimeout(r, 100));

    const layout = await evalJs(`(() => {
      const tabs = document.querySelector('[data-slot="tabs"]');
      const tabsList = document.querySelector('[data-slot="tabs-list"]');
      const tabsContent = document.querySelector('[data-testid="source-associations"]').closest('[data-slot="tabs-content"]');
      const aside = document.querySelector('aside');
      const buttons = [...tabsContent.querySelectorAll('button')];
      const listRect = tabsList.getBoundingClientRect();
      const contentRect = tabsContent.getBoundingClientRect();
      const asideRect = aside.getBoundingClientRect();

      const hitChecks = buttons.map((b) => {
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          text: b.textContent.trim(),
          right: Math.round(r.right),
          asideLeft: Math.round(asideRect.left),
          overlapsAside: r.right > asideRect.left,
          hitSelf: Boolean(hit && (hit === b || b.contains(hit))),
          interceptedByAside: Boolean(hit && hit.closest('aside')),
        };
      });

      const horizontalFlexDirection = getComputedStyle(tabs).flexDirection;
      const horizontalListFlexDirection = getComputedStyle(tabsList).flexDirection;
      tabs.setAttribute('data-orientation', 'vertical');
      const verticalFlexDirection = getComputedStyle(tabs).flexDirection;
      const verticalListFlexDirection = getComputedStyle(tabsList).flexDirection;
      tabs.setAttribute('data-orientation', 'horizontal');

      return {
        horizontalFlexDirection,
        horizontalListFlexDirection,
        verticalFlexDirection,
        verticalListFlexDirection,
        listBottom: Math.round(listRect.bottom),
        contentTop: Math.round(contentRect.top),
        contentRight: Math.round(contentRect.right),
        asideLeft: Math.round(asideRect.left),
        hitChecks,
      };
    })()`);

    assert.equal(layout.horizontalFlexDirection, 'column');
    assert.equal(layout.horizontalListFlexDirection, 'row');
    assert.equal(layout.verticalFlexDirection, 'row');
    assert.equal(layout.verticalListFlexDirection, 'column');
    assert.ok(layout.contentTop >= layout.listBottom - 1, `TabsContent (${layout.contentTop}) must stack below TabsList (${layout.listBottom})`);
    assert.ok(layout.contentRight <= layout.asideLeft, `TabsContent right (${layout.contentRight}) must not overlap aside left (${layout.asideLeft})`);

    const labels = layout.hitChecks.map((c) => c.text);
    for (const expected of ['Nhật ký', 'Bằng chứng gốc', 'Unlink', 'Reject', 'Link']) {
      assert.ok(labels.includes(expected), `Expected button "${expected}" in History tab, saw ${JSON.stringify(labels)}`);
    }
    for (const check of layout.hitChecks) {
      assert.equal(check.overlapsAside, false, `Button "${check.text}" must not overlap aside (${check.right} vs ${check.asideLeft})`);
      assert.equal(check.interceptedByAside, false, `Button "${check.text}" pointer center must not be intercepted by aside`);
      assert.equal(check.hitSelf, true, `Button "${check.text}" pointer center must hit the button itself`);
    }
  } finally {
    ws?.close();
    const exited = new Promise((resolve) => browser.once('exit', resolve));
    browser.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
    await new Promise((r) => server.close(r));
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows Crashpad may hold a handle briefly on temp profile cleanup; ignore cleanup race.
    }
  }
});
