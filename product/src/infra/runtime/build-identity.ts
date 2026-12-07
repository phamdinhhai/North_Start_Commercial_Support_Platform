import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BuildIdentity } from '../../ports/runtime-policy';

let cached: BuildIdentity | null = null;

/**
 * Loads build-time generated identity (`dist/build-identity.json`) so runtime identity
 * reflects the actual compiled executable rather than only git HEAD or env vars.
 */
export function loadBuildIdentity(env: NodeJS.ProcessEnv = process.env): BuildIdentity {
  if (cached) return cached;
  const candidates = [
    resolve(__dirname, '../../build-identity.json'),
    resolve(process.cwd(), 'dist/build-identity.json'),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<BuildIdentity>;
      if (typeof parsed.version === 'string') {
        cached = Object.freeze({
          version: parsed.version,
          buildSha: typeof parsed.buildSha === 'string' && parsed.buildSha ? parsed.buildSha : null,
          builtAt: typeof parsed.builtAt === 'string' && parsed.builtAt ? parsed.builtAt : null,
          source: 'build-artifact',
        });
        return cached;
      }
    } catch {
      // Fall through to env fallback if build artifact is unreadable.
    }
  }
  const sha = (env.APP_BUILD_SHA ?? env.GITHUB_SHA ?? '').trim() || null;
  return Object.freeze({
    version: env.npm_package_version ?? '0.1.0',
    buildSha: sha,
    builtAt: null,
    source: 'env-fallback',
  });
}
