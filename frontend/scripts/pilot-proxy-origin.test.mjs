import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const frontendRoot = resolve(import.meta.dirname, '..');

async function freePort() {
  const s = createNetServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('Vite dev server proxy aligns same-origin loopback Origin to backend origin and preserves foreign/missing origins for CSRF rejection', async () => {
  const backendPort = await freePort();
  const vitePort = await freePort();
  const backendOrigin = `http://127.0.0.1:${backendPort}`;
  const viteOrigin = `http://127.0.0.1:${vitePort}`;

  const observed = [];
  const backend = createServer((req, res) => {
    observed.push({ method: req.method, url: req.url, origin: req.headers.origin, csrf: req.headers['x-csrf-token'] });
    // Mirror BrowserSessionService.prepare() exact Origin + CSRF check
    if (req.method !== 'GET' && (req.headers.origin !== backendOrigin || req.headers['x-csrf-token'] !== 'valid-csrf')) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 'CSRF_REQUIRED' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, seenOrigin: req.headers.origin ?? null }));
  });
  await new Promise((r) => backend.listen(backendPort, '127.0.0.1', r));

  const vite = spawn(
    process.execPath,
    [resolve(frontendRoot, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(vitePort)],
    {
      cwd: frontendRoot,
      env: { ...process.env, NORTH_START_BACKEND_URL: backendOrigin },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let logs = '';
  vite.stdout.on('data', (d) => { logs += d.toString(); });
  vite.stderr.on('data', (d) => { logs += d.toString(); });

  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      ready = await fetch(`${viteOrigin}/v1/app/`, { signal: AbortSignal.timeout(500) }).then((r) => r.ok).catch(() => false);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(ready, `Vite dev server did not become ready: ${logs}`);

    // 1. Same-origin POST from Vite dev server origin + valid CSRF succeeds.
    const okRes = await fetch(`${viteOrigin}/v1/auth/logout`, {
      method: 'POST',
      headers: { origin: viteOrigin, 'x-csrf-token': 'valid-csrf', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(okRes.status, 200);
    assert.equal((await okRes.json()).seenOrigin, backendOrigin);

    // 2. Cross-origin POST -> backend still receives https://evil.invalid and rejects with 403 CSRF_REQUIRED.
    const evilRes = await fetch(`${viteOrigin}/v1/auth/logout`, {
      method: 'POST',
      headers: { origin: 'https://evil.invalid', 'x-csrf-token': 'valid-csrf', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(evilRes.status, 403);
    assert.equal((await evilRes.json()).code, 'CSRF_REQUIRED');

    // 3. Different loopback port -> backend still rejects with 403 CSRF_REQUIRED.
    const otherPortRes = await fetch(`${viteOrigin}/v1/auth/logout`, {
      method: 'POST',
      headers: { origin: 'http://127.0.0.1:9999', 'x-csrf-token': 'valid-csrf', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(otherPortRes.status, 403);
    assert.equal((await otherPortRes.json()).code, 'CSRF_REQUIRED');

    // 4. Missing Origin -> backend still rejects with 403 CSRF_REQUIRED.
    const missingOriginRes = await fetch(`${viteOrigin}/v1/auth/logout`, {
      method: 'POST',
      headers: { 'x-csrf-token': 'valid-csrf', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(missingOriginRes.status, 403);
    assert.equal((await missingOriginRes.json()).code, 'CSRF_REQUIRED');

    // 5. Same-origin POST with wrong CSRF token -> backend still rejects with 403 CSRF_REQUIRED.
    const badCsrfRes = await fetch(`${viteOrigin}/v1/auth/logout`, {
      method: 'POST',
      headers: { origin: viteOrigin, 'x-csrf-token': 'wrong', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(badCsrfRes.status, 403);
    assert.equal((await badCsrfRes.json()).code, 'CSRF_REQUIRED');

    assert.equal(observed[1].origin, 'https://evil.invalid');
    assert.equal(observed[2].origin, 'http://127.0.0.1:9999');
    assert.equal(observed[3].origin, undefined);
  } finally {
    vite.kill();
    await new Promise((r) => backend.close(r));
  }
});
