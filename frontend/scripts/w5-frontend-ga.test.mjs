import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
