import type { AuthMode } from './auth';

export class AuthModeConfigurationError extends Error {
  constructor(message: string) {
    super(`AUTH_MODE configuration invalid: ${message}`);
    this.name = 'AuthModeConfigurationError';
  }
}

export function resolveAuthMode(env: NodeJS.ProcessEnv = process.env): AuthMode {
  const raw = (env.AUTH_MODE ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'legacy' || raw === 'stub') return 'legacy';
  if (raw === 'oidc') return 'oidc';
  throw new AuthModeConfigurationError(`unsupported AUTH_MODE '${raw.slice(0, 32)}'`);
}
