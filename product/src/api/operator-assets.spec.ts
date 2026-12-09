import { describe, it, expect } from 'vitest';
import { Script } from 'node:vm';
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
});
