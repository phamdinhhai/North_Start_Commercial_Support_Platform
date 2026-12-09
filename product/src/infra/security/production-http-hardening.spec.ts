import { describe, expect, it } from 'vitest';
import {
  buildSecurityHeaders,
  registerProductionSecurityHeaders,
  TransportSecurityConfigError,
  validateProductionTransportConfig,
  type HeaderReplyLike,
} from './production-http-hardening';

describe('production-http-hardening', () => {
  it('emits baseline security headers without HSTS in local HTTP mode', () => {
    const headers = buildSecurityHeaders({ NODE_ENV: 'development', DEPLOYMENT_MODE: 'local' });
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(headers['strict-transport-security']).toBeUndefined();
  });

  it('adds HSTS when production or HTTPS_ENFORCED=true', () => {
    expect(buildSecurityHeaders({ DEPLOYMENT_MODE: 'production' })['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
    expect(buildSecurityHeaders({ HTTPS_ENFORCED: 'true' })['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('fails closed in production when public URL is missing, non-HTTPS, or cookies are insecure', () => {
    expect(() => validateProductionTransportConfig({ DEPLOYMENT_MODE: 'local' })).not.toThrow();
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        PUBLIC_BASE_URL: 'https://crm.northstart.example',
      }),
    ).not.toThrow();
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        OIDC_BROWSER_ORIGIN: 'https://app.northstart.example',
      }),
    ).not.toThrow();
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        OIDC_REDIRECT_URI: 'https://app.northstart.example/v1/auth/callback',
      }),
    ).not.toThrow();
    expect(() => validateProductionTransportConfig({ DEPLOYMENT_MODE: 'production' })).toThrow(
      TransportSecurityConfigError,
    );
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        PUBLIC_BASE_URL: 'http://crm.northstart.example',
      }),
    ).toThrow(/https:\/\//);
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        OIDC_BROWSER_ORIGIN: 'http://app.northstart.example',
      }),
    ).toThrow(/https:\/\//);
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        PUBLIC_BASE_URL: 'https://user:pass@crm.northstart.example',
      }),
    ).toThrow(/credentials or fragment/);
    expect(() =>
      validateProductionTransportConfig({
        DEPLOYMENT_MODE: 'production',
        PUBLIC_BASE_URL: 'https://crm.northstart.example',
        COOKIE_SECURE: 'false',
      }),
    ).toThrow(/COOKIE_SECURE=false/);
  });

  it('applies missing security headers via Fastify onSend hook without overwriting existing headers', async () => {
    let capturedHook: ((req: unknown, reply: HeaderReplyLike, payload: unknown) => Promise<unknown>) | undefined;
    registerProductionSecurityHeaders(
      {
        addHook(_name, hook) {
          capturedHook = hook;
        },
      },
      { DEPLOYMENT_MODE: 'production' },
    );

    const store = new Map<string, string>([['x-frame-options', 'SAMEORIGIN']]);
    const reply: HeaderReplyLike = {
      getHeader: (k) => store.get(k),
      header: (k, v) => {
        store.set(k, v);
      },
    };
    const out = await capturedHook!({}, reply, 'ok');
    expect(out).toBe('ok');
    expect(store.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(store.get('x-content-type-options')).toBe('nosniff');
    expect(store.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
  });
});
