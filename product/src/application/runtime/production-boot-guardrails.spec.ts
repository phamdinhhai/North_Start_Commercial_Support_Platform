import { describe, it, expect } from 'vitest';
import {
  evaluateProductionBootGuardrails,
  ProductionBootGuardrailError,
  validateProductionBootGuardrails,
} from './production-boot-guardrails';

function validProdEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    DEPLOYMENT_MODE: 'production',
    PILOT_STORE_MODE: 'postgres',
    PROVIDER_EXECUTION_MODE: 'live',
    DATABASE_URL: 'postgresql://north_start:strong-secret-pw@postgres:5432/north_start_prod',
    AUTH_MODE: 'oidc',
    PUBLIC_BASE_URL: 'https://crm.enterprise.example',
    OIDC_BROWSER_ENABLED: 'true',
    OIDC_BROWSER_ORIGIN: 'https://crm.enterprise.example',
    OIDC_ISSUER: 'https://id.enterprise.example/realms/north-start',
    OIDC_AUDIENCE: 'north-start-api',
    OIDC_JWKS_URI: 'https://id.enterprise.example/realms/north-start/protocol/openid-connect/certs',
    OIDC_AUTHORIZATION_ENDPOINT: 'https://id.enterprise.example/realms/north-start/protocol/openid-connect/auth',
    OIDC_TOKEN_ENDPOINT: 'https://id.enterprise.example/realms/north-start/protocol/openid-connect/token',
    OIDC_CLIENT_ID: 'north-start-web',
    BROWSER_SESSION_ENCRYPTION_KEY: 'b'.repeat(44),
    NORTH_START_CONTACT_HMAC_KEY: 'prod-unique-contact-hmac-secret-32b!',
    AI_MODEL_CREDENTIAL_ENCRYPTION_KEY: 'a'.repeat(44),
    NORTH_START_REQUIRE_IMMUTABLE_MANIFEST: 'true',
    KNOWLEDGE_ENABLED: 'true',
    KNOWLEDGE_SYNTHETIC_ONLY: 'false',
    ...overrides,
  };
}

describe('P01/P11 Production Boot Guardrails', () => {
  it('passes cleanly for a properly hardened production environment', () => {
    expect(() => validateProductionBootGuardrails(validProdEnv())).not.toThrow();
  });

  it('is a no-op for local/test development environments', () => {
    const res = evaluateProductionBootGuardrails({ DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', AUTH_MODE: 'legacy' });
    expect(res.isProduction).toBe(false);
    expect(res.violations).toEqual([]);
  });

  it('refuses legacy AUTH_MODE, fixture IdP, demo workspaces, and bootstrap token in production', () => {
    const res = evaluateProductionBootGuardrails(validProdEnv({
      AUTH_MODE: 'legacy',
      OIDC_FIXTURE_IDP: 'true',
      DEMO_WORKSPACES: 'true',
      BOOTSTRAP_TOKEN: 'leaked-bootstrap',
    }));
    expect(res.violations).toEqual(expect.arrayContaining([
      expect.stringContaining('AUTH_MODE must be "oidc"'),
      expect.stringContaining('OIDC_FIXTURE_IDP=true'),
      expect.stringContaining('DEMO_WORKSPACES=true'),
      expect.stringContaining('BOOTSTRAP_TOKEN must be unset'),
    ]));
  });

  it('refuses synthetic flags, dynamic *_FIXTURE_ENABLED flags, test_double models, and SSRF loopback bypass', () => {
    const res = evaluateProductionBootGuardrails(validProdEnv({
      PILOT_SYNTHETIC_ONLY: 'true',
      PANCAKE_WEBHOOK_FIXTURE_ENABLED: 'true',
      MODEL_PROVIDER_MODE: 'test_double',
      NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK: 'true',
      KNOWLEDGE_SYNTHETIC_ONLY: 'true',
    }));
    expect(res.violations).toEqual(expect.arrayContaining([
      expect.stringContaining('PILOT_SYNTHETIC_ONLY=true'),
      expect.stringContaining('PANCAKE_WEBHOOK_FIXTURE_ENABLED=true'),
      expect.stringContaining('MODEL_PROVIDER_MODE=test_double'),
      expect.stringContaining('NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK=true'),
      expect.stringContaining('KNOWLEDGE_SYNTHETIC_ONLY=false'),
    ]));
  });

  it('refuses default contact HMAC pepper, missing AI credential key, and default Postgres password', () => {
    const env = validProdEnv({
      NORTH_START_CONTACT_HMAC_KEY: 'north-start-local-contact-hmac-v1',
      AI_MODEL_CREDENTIAL_ENCRYPTION_KEY: '',
      POSTGRES_PASSWORD: 'north_star',
    });
    delete env.DATABASE_URL;
    expect(() => validateProductionBootGuardrails(env)).toThrow(ProductionBootGuardrailError);
    const res = evaluateProductionBootGuardrails(env);
    expect(res.violations).toEqual(expect.arrayContaining([
      expect.stringContaining('NORTH_START_CONTACT_HMAC_KEY'),
      expect.stringContaining('AI_MODEL_CREDENTIAL_ENCRYPTION_KEY'),
      expect.stringContaining('POSTGRES_PASSWORD'),
    ]));
  });
});
