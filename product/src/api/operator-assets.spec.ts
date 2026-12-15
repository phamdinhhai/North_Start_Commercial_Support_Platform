import { describe, it, expect } from 'vitest';
import { Script } from 'node:vm';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { OPERATOR_CLIENT_CSP, OperatorClientController } from '../app.module';
import { OPERATOR_CLIENT_HTML } from './operator-client';
import { OPERATOR_SCRIPT } from './operator-script';
import { OPERATOR_SOURCES_SCRIPT } from './operator-sources';

describe('operator asset packaging', () => {
  it('packages syntactically valid browser code without runtime imports', () => {
    expect(() => new Script(OPERATOR_SCRIPT)).not.toThrow();
    expect(() => new Script(OPERATOR_SOURCES_SCRIPT)).not.toThrow();
    expect(OPERATOR_CLIENT_HTML).toContain('<script>' + OPERATOR_SCRIPT + '</script>');
    expect(OPERATOR_CLIENT_HTML).toContain('<script>' + OPERATOR_SOURCES_SCRIPT + '</script>');
  });

  it('exposes read-only protected conversation context inspection without send paths', () => {
    expect(OPERATOR_SCRIPT).toContain('/v1/source-integrations/conversations/');
    expect(OPERATOR_SCRIPT).toContain('/context');
    expect(OPERATOR_SOURCES_SCRIPT).toContain('renderProtectedConversationContext');
    expect(OPERATOR_SOURCES_SCRIPT).toContain('Sending: disabled');
    expect(OPERATOR_SOURCES_SCRIPT).toContain('Customer / Sender identity: UNKNOWN (never inferred)');
  });

  it('enforces GR02-A-01 security headers (no-store, nosniff, DENY, CSP) on GET /v1/operator', () => {
    const headers = Reflect.getMetadata(HEADERS_METADATA, OperatorClientController.prototype.operator) as Array<{ name: string; value: string }>;
    const byName = new Map(headers.map((h) => [h.name.toLowerCase(), h.value]));
    expect(byName.get('cache-control')).toBe('no-store');
    expect(byName.get('x-content-type-options')).toBe('nosniff');
    expect(byName.get('x-frame-options')).toBe('DENY');
    expect(byName.get('referrer-policy')).toBe('no-referrer');
    expect(byName.get('content-security-policy')).toBe(OPERATOR_CLIENT_CSP);
    expect(OPERATOR_CLIENT_CSP).toContain("frame-ancestors 'none'");
  });
});
