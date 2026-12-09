import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { verifyFrontendBuildArtifacts } from './verify-build-artifacts.mjs';

const root = resolve(import.meta.dirname, '..');

test('W5-4 vite.config.ts uses Rolldown codeSplitting with Windows-safe path normalization and emits split vendor chunks', () => {
  const viteConfig = readFileSync(resolve(root, 'vite.config.ts'), 'utf8');

  // Must use current Vite 8 / Rolldown codeSplitting API, not deprecated manualChunks.
  assert.match(viteConfig, /rolldownOptions\s*:\s*\{/);
  assert.match(viteConfig, /codeSplitting\s*:\s*\{/);
  assert.match(viteConfig, /groups\s*:\s*\[/);
  assert.doesNotMatch(viteConfig, /\bmanualChunks\b/);

  // Must normalize Windows backslashes before matching node_modules segments.
  assert.match(viteConfig, /replace\(\/\\\\\/g,\s*'\/'\)/);
  assert.match(viteConfig, /name:\s*'vendor-react'/);
  assert.match(viteConfig, /name:\s*'vendor-admin'/);
  assert.match(viteConfig, /name:\s*'vendor-ui'/);

  // When a prior build artifact exists, prove all three vendor chunks were emitted.
  // CI runs this contract before the production-build step, so absence at this point
  // is not a failure; the build-smoke job validates the artifact after building.
  const assetsDir = resolve(root, 'dist', 'assets');
  if (existsSync(assetsDir)) {
    const assetFiles = readdirSync(assetsDir);
    assert.ok(assetFiles.some((f) => /^vendor-react-.*\.js$/.test(f)), 'dist/assets must contain vendor-react-*.js');
    assert.ok(assetFiles.some((f) => /^vendor-admin-.*\.js$/.test(f)), 'dist/assets must contain vendor-admin-*.js');
    assert.ok(assetFiles.some((f) => /^vendor-ui-.*\.js$/.test(f)), 'dist/assets must contain vendor-ui-*.js');
  }
});

test('W5-4 ConnectWizard inline section omits invalid dialog/aria-modal semantics and preserves C06 safety', () => {
  const wizard = readFileSync(resolve(root, 'src/modules/integrations/ConnectWizard.tsx'), 'utf8');
  const dialog = readFileSync(resolve(root, 'src/components/ui/dialog.tsx'), 'utf8');

  // Inline ConnectWizard JSX must NOT claim role="dialog" or aria-modal="true" on its <section>.
  const sectionMatch = wizard.match(/<section[\s\S]*?>/);
  assert.ok(sectionMatch, 'ConnectWizard must render an inline <section>');
  assert.doesNotMatch(sectionMatch[0], /role="dialog"/);
  assert.doesNotMatch(sectionMatch[0], /aria-modal="true"/);
  assert.match(sectionMatch[0], /aria-labelledby="connect-wizard-title"/);
  assert.match(wizard, /role="status"\s+aria-live="polite"/);

  // Real modal DialogContent retains role="dialog" and aria-modal="true".
  assert.match(dialog, /role="dialog"/);
  assert.match(dialog, /aria-modal="true"/);

  // Escape handler respects open modal dialogs and C06 secret clearing via closeRef.
  assert.match(wizard, /if \(event\.key !== 'Escape' \|\| event\.defaultPrevented\) return;/);
  assert.match(wizard, /document\.querySelector\('\[role="dialog"\]\[aria-modal="true"\]'\)/);
});

test('W5-4 NativeConversationPanel Escape handler does not unmount context while a nested Dialog is open', () => {
  const panel = readFileSync(resolve(root, 'src/modules/inbox/NativeConversationPanel.tsx'), 'utf8');

  assert.match(panel, /if \(event\.key !== 'Escape' \|\| event\.defaultPrevented\) return;/);
  assert.match(
    panel,
    /if \(document\.querySelector\('\[role="dialog"\]\[aria-modal="true"\], \[data-slot="dialog-content"\]'\)\) return;/,
  );
  assert.match(panel, /resetProtectedContext\(\);/);
});

test('W5-4 IntegrationsPage surfaces AIL disabled state consistently across metrics, API synthetic card, and Browser Companion card', () => {
  const page = readFileSync(resolve(root, 'src/modules/integrations/IntegrationsPage.tsx'), 'utf8');

  // Must handle 404 on /v1/integration/health gracefully as disabled rather than an error.
  assert.match(page, /\/v1\/integration\/health/);
  assert.match(page, /cause instanceof HttpError && cause\.status === 404/);
  assert.match(page, /setHybridState\(\{ loading: false, disabled: true \}\)/);

  // Both diagnostic cards surface the disabled state consistently.
  assert.match(page, /data-testid="ail-telemetry-disabled"/);
  assert.match(page, /data-testid="ail-telemetry-disabled-companion"/);
  const disabledNotices = page.match(/Experimental AIL telemetry disabled \(normal in live mode\)/g) ?? [];
  assert.equal(disabledNotices.length, 2, 'Both API synthetic and Browser Companion cards must surface AIL disabled notice');

  // Both metric tiles show Tắt (Live) when disabled.
  const disabledMetricLabels = page.match(/hybridState\.disabled \? 'Tắt \(Live\)'/g) ?? [];
  assert.equal(disabledMetricLabels.length, 2, 'Both AIL diagnostic metric tiles must surface Tắt (Live) when disabled');

  // Loading receipt placeholders use aria-live without competing role="status" so strict E2E Receipt status locators stay unambiguous.
  assert.doesNotMatch(page, /<p[^>]*role="status"[^>]*>Đang tải receipt…<\/p>/);
});

test('W5-4 live regions preserve aria-live announcements without empty unconditional role="status" wrappers', () => {
  const layout = readFileSync(resolve(root, 'src/app/Layout.tsx'), 'utf8');
  const copilot = readFileSync(resolve(root, 'src/modules/assist/AiCopilotPanel.tsx'), 'utf8');
  const orders = readFileSync(resolve(root, 'src/modules/revenue/LeadOrdersPanel.tsx'), 'utf8');

  assert.match(layout, /<div aria-live="polite" aria-atomic="true" className="sr-only">/);
  assert.doesNotMatch(layout, /<div role="status" aria-live="polite" className="sr-only">/);
  assert.match(copilot, /<div aria-live="polite" aria-atomic="true" className="sr-only">/);
  assert.doesNotMatch(copilot, /<div role="status" aria-live="polite" className="sr-only">/);
  assert.match(orders, /<div aria-live="polite" aria-atomic="true">/);
  assert.doesNotMatch(orders, /<div role="status" aria-live="polite">/);
});

test('§20 verifyFrontendBuildArtifacts unconditionally enforces dist/assets, vendor chunks, and valid build-identity.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'north-fe-verify-'));
  try {
    // Missing dist fails closed.
    assert.throws(() => verifyFrontendBuildArtifacts(dir), /Missing frontend build output directory/);

    // Missing vendor chunks fails closed.
    mkdirSync(join(dir, 'dist', 'assets'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), '<div id="root"></div>', 'utf8');
    writeFileSync(join(dir, 'dist', 'assets', 'vendor-react-abc123.js'), '// react', 'utf8');
    assert.throws(() => verifyFrontendBuildArtifacts(dir), /Missing required vendor chunk vendor-admin/);

    // Missing build-identity.json fails closed.
    writeFileSync(join(dir, 'dist', 'assets', 'vendor-admin-def456.js'), '// admin', 'utf8');
    writeFileSync(join(dir, 'dist', 'assets', 'vendor-ui-ghi789.js'), '// ui', 'utf8');
    assert.throws(() => verifyFrontendBuildArtifacts(dir), /Missing frontend build identity artifact/);

    // Invalid build-identity.json fails closed.
    writeFileSync(join(dir, 'dist', 'build-identity.json'), JSON.stringify({ version: '0.1.0', source: 'wrong' }), 'utf8');
    assert.throws(() => verifyFrontendBuildArtifacts(dir), /indexHtmlSha256/);

    // Complete valid build passes and returns matched vendor chunks + build identity.
    writeFileSync(
      join(dir, 'dist', 'build-identity.json'),
      JSON.stringify({
        version: '0.1.0',
        buildSha: 'a'.repeat(40),
        indexHtmlSha256: 'b'.repeat(64),
        assetCount: 4,
        builtAt: '2026-12-08T00:00:00.000Z',
        source: 'build-artifact',
      }),
      'utf8',
    );
    const result = verifyFrontendBuildArtifacts(dir);
    assert.equal(result.ok, true);
    assert.equal(result.vendorChunks['vendor-react'], 'vendor-react-abc123.js');
    assert.equal(result.vendorChunks['vendor-admin'], 'vendor-admin-def456.js');
    assert.equal(result.vendorChunks['vendor-ui'], 'vendor-ui-ghi789.js');
    assert.equal(result.buildIdentity.source, 'build-artifact');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
