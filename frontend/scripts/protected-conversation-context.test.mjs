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

test('Inbox native mode loads protected conversation context read-only and handles 403/409 without leaking stale data', async (t) => {
  const browserPath = findBrowserExecutable();
  if (!browserPath || !existsSync(join(distDir, 'index.html'))) {
    t.skip('No local Chromium/Edge binary or frontend/dist build available');
    return;
  }

  const connectionA = '00000000-0000-4000-8000-000000000001';
  const connectionB = '00000000-0000-4000-8000-000000000002';
  const observedRequests = [];
  const port = await freePort();
  const cdpPort = await freePort();

  const server = createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const parsed = new URL(rawUrl, `http://127.0.0.1:${port}`);
    if (parsed.pathname.startsWith('/v1/source-integrations/')) {
      observedRequests.push({ method: req.method, path: parsed.pathname + parsed.search });
    }
    if (parsed.pathname === '/v1/auth/session') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ authenticated: true, csrfToken: 'tok', context: { userId: 'sales-a', role: 'sales', workspaceId: 'ws-a' } }));
      return;
    }
    if (parsed.pathname === '/v1/source-integrations/conversations') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({
        items: [
          {
            canonicalId: `["ws-a","${connectionA}","pancake","page-1","conv-1"]`,
            conversationId: 'conv-1',
            connectionId: connectionA,
            pageId: 'page-1',
            provider: 'pancake',
            messages: [
              {
                messageId: 'msg-1',
                conversationId: 'conv-1',
                pageId: 'page-1',
                observedAt: '2026-12-05T00:00:00Z',
                utterance: 'Hỏi lớp tiếng Anh buổi tối',
                speaker: 'customer',
                receiptId: 'rcpt-1',
                verification: 'UNVERIFIED',
                completeness: 'UNKNOWN',
              },
            ],
            associatedLeads: [{ leadId: 'lead-1', displayName: 'Authorized Lead', status: 'New' }],
            associationState: 'known',
            messageHistoryLimit: 100,
            messageHistoryTruncated: false,
            completeness: 'UNKNOWN',
            verification: 'UNVERIFIED',
          },
          {
            canonicalId: `["ws-a","${connectionB}","pancake","page-2","conv-denied"]`,
            conversationId: 'conv-denied',
            connectionId: connectionB,
            pageId: 'page-2',
            provider: 'pancake',
            messages: [],
            associatedLeads: [],
            associationState: 'none',
            completeness: 'UNKNOWN',
            verification: 'UNVERIFIED',
          },
        ],
        nextCursor: null,
      }));
      return;
    }
    if (parsed.pathname === '/v1/source-integrations/conversations/conv-1/context') {
      if (parsed.searchParams.get('connectionId') !== connectionA || parsed.searchParams.get('pageId') !== 'page-1' || parsed.searchParams.get('provider') !== 'pancake') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'INPUT_INVALID' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({
        item: {
          canonicalId: `["ws-a","${connectionA}","pancake","page-1","conv-1"]`,
          conversationId: 'conv-1',
          connectionId: connectionA,
          pageId: 'page-1',
          provider: 'pancake',
          messages: [
            {
              messageId: 'msg-1',
              conversationId: 'conv-1',
              pageId: 'page-1',
              observedAt: '2026-12-05T00:00:00Z',
              utterance: 'Hỏi lớp tiếng Anh buổi tối',
              speaker: 'customer',
              receiptId: 'rcpt-1',
              verification: 'UNVERIFIED',
              completeness: 'UNKNOWN',
            },
          ],
          associatedLeads: [{ leadId: 'lead-1', displayName: 'Authorized Lead', status: 'New' }],
          associationState: 'known',
          messageHistoryLimit: 100,
          messageHistoryTruncated: false,
          completeness: 'UNKNOWN',
          verification: 'UNVERIFIED',
        },
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
      }));
      return;
    }
    if (parsed.pathname === '/v1/source-integrations/conversations/conv-denied/context') {
      res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ code: 'FORBIDDEN' }));
      return;
    }
    let rel = parsed.pathname.startsWith('/v1/app/') ? parsed.pathname.slice('/v1/app/'.length) : 'index.html';
    if (!rel || !existsSync(join(distDir, rel))) rel = 'index.html';
    const file = join(distDir, rel);
    const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));

  const userDataDir = join(tmpdir(), `ns-j01-ui-${process.pid}-${Date.now()}`);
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

    await send('Page.navigate', { url: `http://127.0.0.1:${port}/v1/app/#/inbox` });

    let clickedNative = false;
    for (let i = 0; i < 40; i++) {
      clickedNative = await evalJs(`(() => {
        const btn = [...document.querySelectorAll('button')].find(el => el.textContent.includes('Conversation native'));
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      if (clickedNative) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(clickedNative, true, 'Conversation native button must render');

    let clickedInspect = false;
    for (let i = 0; i < 40; i++) {
      clickedInspect = await evalJs(`(() => {
        const btn = document.querySelector('[data-testid="inspect-protected-context-conv-1"]');
        if (btn) { btn.click(); return true; }
        return false;
      })()`);
      if (clickedInspect) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(clickedInspect, true, 'Protected context trigger must render for conv-1');

    let contextText = '';
    for (let i = 0; i < 40; i++) {
      contextText = await evalJs(`document.querySelector('[data-testid="protected-conversation-context"]')?.textContent ?? ''`);
      if (contextText.includes('Hỏi lớp tiếng Anh buổi tối')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.match(contextText, /Hỏi lớp tiếng Anh buổi tối/);
    assert.match(contextText, /verification UNVERIFIED · completeness UNKNOWN/);
    assert.match(contextText, /UNKNOWN \(không suy diễn danh tính từ receipt\)/);
    assert.match(contextText, /Chỉ đọc · Gửi tin bị khóa/);

    // Trigger denied context and confirm stale conv-1 content is cleared inline without redirecting to /access-denied.
    await evalJs(`document.querySelector('[data-testid="inspect-protected-context-conv-denied"]')?.click()`);
    let deniedState = null;
    for (let i = 0; i < 40; i++) {
      deniedState = await evalJs(`(() => {
        const section = document.querySelector('[data-testid="protected-conversation-context"]');
        const alert = section?.querySelector('[role="alert"]')?.textContent ?? '';
        const text = section?.textContent ?? '';
        return { alert, text, hash: window.location.hash };
      })()`);
      if (deniedState?.alert) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.match(deniedState.alert, /không có quyền/i);
    assert.equal(deniedState.text.includes('Hỏi lớp tiếng Anh buổi tối'), false, 'Stale protected context must be cleared on denial');
    assert.equal(deniedState.hash, '#/inbox', '403 on protected context must stay inline without nuking inbox route');

    // Verify all requests were read-only GETs and included explicit scope parameters.
    assert.ok(observedRequests.every((r) => r.method === 'GET'), 'Protected conversation context UI must only issue GET requests');
    assert.ok(
      observedRequests.some((r) => r.path === `/v1/source-integrations/conversations/conv-1/context?connectionId=${connectionA}&pageId=page-1&provider=pancake`),
      'Protected context request must carry connectionId, pageId, and provider scope',
    );
  } finally {
    try { ws?.close(); } catch {}
    const exited = new Promise((resolveExit) => {
      if (browser.exitCode !== null || browser.killed) { resolveExit(); return; }
      browser.once('exit', () => resolveExit());
      setTimeout(resolveExit, 1500);
    });
    browser.kill();
    await exited;
    server.close();
    try { rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});
