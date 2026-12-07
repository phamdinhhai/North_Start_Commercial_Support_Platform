import { describe, expect, it } from 'vitest';
import { resolveRuntimeClassification, RuntimePolicyError } from './runtime-policy';

describe('resolveRuntimeClassification — explicit dimensions & fail-closed matrix', () => {
  it('separates pilot with real OIDC from synthetic mode instead of conflating non-production with synthetic', () => {
    const result = resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'pilot',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://id.northstart.example/realms/north-start',
      PROVIDER_EXECUTION_MODE: 'live',
    });
    expect(result).toEqual({
      deploymentMode: 'pilot',
      identityMode: 'oidc-live',
      providerExecutionMode: 'live',
      dataClassification: 'real',
      syntheticOnly: false,
      liveProvidersAuthorized: true,
    });
  });

  it('keeps pilot providers disabled by default unless explicitly configured', () => {
    const result = resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'pilot',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://id.northstart.example/realms/north-start',
    });
    expect(result.deploymentMode).toBe('pilot');
    expect(result.providerExecutionMode).toBe('disabled');
    expect(result.syntheticOnly).toBe(false);
    expect(result.liveProvidersAuthorized).toBe(false);
    expect(result.dataClassification).toBe('real');
  });

  it('classifies isolated test environment with loopback OIDC and synthetic fixtures accurately', () => {
    const result = resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'test',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:3411',
      SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
    });
    expect(result.deploymentMode).toBe('test');
    expect(result.identityMode).toBe('oidc-fixture');
    expect(result.providerExecutionMode).toBe('synthetic');
    expect(result.syntheticOnly).toBe(true);
    expect(result.liveProvidersAuthorized).toBe(false);
  });

  it('fails closed on forbidden combinations', () => {
    // Production + synthetic provider
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'production',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://id.northstart.example/realms/north-start',
      PROVIDER_EXECUTION_MODE: 'synthetic',
    })).toThrow(RuntimePolicyError);

    // Production + loopback fixture IdP
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'production',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:3411',
    })).toThrow(RuntimePolicyError);

    // Test + live provider
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'test',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:3411',
      PROVIDER_EXECUTION_MODE: 'live',
    })).toThrow(RuntimePolicyError);

    // Pilot + live + synthetic fixtures mixed
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'pilot',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://id.northstart.example/realms/north-start',
      PROVIDER_EXECUTION_MODE: 'live',
      SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
    })).toThrow(RuntimePolicyError);

    // Pilot + legacy auth
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'pilot',
      AUTH_MODE: 'legacy',
    })).toThrow(RuntimePolicyError);

    // Staging + loopback fixture IdP
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'staging',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'http://127.0.0.1:3411',
    })).toThrow(RuntimePolicyError);

    // Production + synthetic fixtures flag without explicit PROVIDER_EXECUTION_MODE
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'production',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://id.northstart.example/realms/north-start',
      SOURCE_INTEGRATION_SYNTHETIC_ENABLED: 'true',
    })).toThrow(RuntimePolicyError);

    // Unsupported deployment mode or provider execution mode
    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'unknown-mode',
    })).toThrow(RuntimePolicyError);

    expect(() => resolveRuntimeClassification({
      DEPLOYMENT_MODE: 'development',
      PROVIDER_EXECUTION_MODE: 'magic',
    })).toThrow(RuntimePolicyError);
  });
});
