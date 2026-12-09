import { describe, expect, it } from 'vitest';
import { syntheticSourceMode } from './synthetic-source-mode';
import { liveSourceMode, operationalSourceMode } from '../../application/runtime/runtime-policy';

describe('synthetic source enablement', () => {
  const allowed = { SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true', DEPLOYMENT_MODE: 'test', AUTH_MODE: 'oidc', PILOT_STORE_MODE: 'postgres', NODE_ENV: 'test' };
  it('is off by default and never changes pilot configuration', () => {
    expect(syntheticSourceMode({})).toBe(false);
    expect(syntheticSourceMode({ ...allowed, SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'false' })).toBe(false);
    expect(syntheticSourceMode(allowed)).toBe(true);
  });
  it.each([{ DEPLOYMENT_MODE: 'pilot' }, { DEPLOYMENT_MODE: 'production' }, { NODE_ENV: 'production' },
    { AUTH_MODE: 'legacy' }, { PILOT_STORE_MODE: 'memory' }, { SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'TRUE' }])('refuses unsafe bootstrap %j', patch => {
      expect(() => syntheticSourceMode({ ...allowed, ...patch })).toThrow('SOURCE_SYNTHETIC_CONFIGURATION_INVALID');
    });
});

describe('liveSourceMode & operationalSourceMode — unified authoritative predicate matrix', () => {
  const validLivePilot = {
    DEPLOYMENT_MODE: 'pilot',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://id.northstart.example/realms/north-start',
    PROVIDER_EXECUTION_MODE: 'live',
    PILOT_STORE_MODE: 'postgres',
  };

  it('authorizes live operational mode for pilot/staging/production/local with OIDC + postgres and non-fixture IdP', () => {
    expect(liveSourceMode(validLivePilot)).toBe(true);
    expect(operationalSourceMode(syntheticSourceMode(validLivePilot), validLivePilot)).toBe(true);

    expect(liveSourceMode({
      ...validLivePilot,
      DEPLOYMENT_MODE: 'staging',
    })).toBe(true);

    expect(liveSourceMode({
      ...validLivePilot,
      DEPLOYMENT_MODE: 'production',
    })).toBe(true);

    expect(liveSourceMode({
      DEPLOYMENT_MODE: 'local',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start',
      PROVIDER_EXECUTION_MODE: 'live',
      PILOT_STORE_MODE: 'postgres',
    })).toBe(true);
  });

  it.each([
    ['disabled provider mode', { ...validLivePilot, PROVIDER_EXECUTION_MODE: 'disabled' }],
    ['missing PROVIDER_EXECUTION_MODE', { DEPLOYMENT_MODE: 'pilot', AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://id.northstart.example/realms/north-start', PILOT_STORE_MODE: 'postgres' }],
    ['fixture IdP with live (pilot)', { ...validLivePilot, OIDC_FIXTURE_IDP: 'true' }],
    ['fixture IdP with live (local)', { DEPLOYMENT_MODE: 'local', AUTH_MODE: 'oidc', OIDC_ISSUER: 'http://127.0.0.1:3411', OIDC_FIXTURE_IDP: 'true', PROVIDER_EXECUTION_MODE: 'live', PILOT_STORE_MODE: 'postgres' }],
    ['mixed live + SOURCE_INTEGRATION_SYNTHETIC_ENABLED', { ...validLivePilot, SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true' }],
    ['mixed live + EXTERNAL_OAUTH_FIXTURE_ENABLED', { ...validLivePilot, EXTERNAL_OAUTH_FIXTURE_ENABLED: 'true' }],
    ['local + legacy auth + live', { DEPLOYMENT_MODE: 'local', AUTH_MODE: 'legacy', PROVIDER_EXECUTION_MODE: 'live', PILOT_STORE_MODE: 'postgres' }],
    ['local + missing AUTH_MODE + live', { DEPLOYMENT_MODE: 'local', PROVIDER_EXECUTION_MODE: 'live', PILOT_STORE_MODE: 'postgres' }],
    ['local + memory store + live', { DEPLOYMENT_MODE: 'local', AUTH_MODE: 'oidc', OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start', PROVIDER_EXECUTION_MODE: 'live', PILOT_STORE_MODE: 'memory' }],
    ['pilot + missing PILOT_STORE_MODE + live', { DEPLOYMENT_MODE: 'pilot', AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://id.northstart.example/realms/north-start', PROVIDER_EXECUTION_MODE: 'live' }],
    ['test deployment + live', { DEPLOYMENT_MODE: 'test', AUTH_MODE: 'oidc', OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start', PROVIDER_EXECUTION_MODE: 'live', PILOT_STORE_MODE: 'postgres' }],
    ['sandbox deployment + live', { DEPLOYMENT_MODE: 'sandbox', AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://id.northstart.example/realms/north-start', PROVIDER_EXECUTION_MODE: 'live', PILOT_STORE_MODE: 'postgres' }],
    ['production + loopback IdP + live', { ...validLivePilot, DEPLOYMENT_MODE: 'production', OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start' }],
    ['staging + loopback IdP + live', { ...validLivePilot, DEPLOYMENT_MODE: 'staging', OIDC_ISSUER: 'http://127.0.0.1:8081/realms/north-start' }],
    ['unsupported deployment mode', { ...validLivePilot, DEPLOYMENT_MODE: 'invalid-env' }],
  ])('fails closed (false) for %s', (_label, env) => {
    expect(liveSourceMode(env)).toBe(false);
  });

  it('enables operationalSourceMode in authorized synthetic mode while keeping liveSourceMode false', () => {
    const syntheticEnv = {
      SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
      DEPLOYMENT_MODE: 'test',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:3411',
      PILOT_STORE_MODE: 'postgres',
      NODE_ENV: 'test',
    };
    expect(syntheticSourceMode(syntheticEnv)).toBe(true);
    expect(liveSourceMode(syntheticEnv)).toBe(false);
    expect(operationalSourceMode(syntheticSourceMode(syntheticEnv), syntheticEnv)).toBe(true);
  });
});
