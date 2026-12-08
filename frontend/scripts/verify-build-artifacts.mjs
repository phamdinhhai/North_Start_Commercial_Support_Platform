import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REQUIRED_VENDOR_CHUNKS = Object.freeze([
  { name: 'vendor-react', pattern: /^vendor-react-.*\.js$/ },
  { name: 'vendor-admin', pattern: /^vendor-admin-.*\.js$/ },
  { name: 'vendor-ui', pattern: /^vendor-ui-.*\.js$/ },
]);

export function verifyFrontendBuildArtifacts(frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const distDir = resolve(frontendRoot, 'dist');
  const assetsDir = resolve(distDir, 'assets');
  const buildIdentityPath = resolve(distDir, 'build-identity.json');
  const indexHtmlPath = resolve(distDir, 'index.html');

  if (!existsSync(distDir)) {
    throw new Error(`Missing frontend build output directory: ${distDir}`);
  }
  if (!existsSync(indexHtmlPath)) {
    throw new Error(`Missing frontend build index.html: ${indexHtmlPath}`);
  }
  if (!existsSync(assetsDir)) {
    throw new Error(`Missing frontend build assets directory: ${assetsDir}`);
  }

  const assetFiles = readdirSync(assetsDir);
  const matchedChunks = {};
  for (const chunk of REQUIRED_VENDOR_CHUNKS) {
    const match = assetFiles.find((file) => chunk.pattern.test(file));
    if (!match) {
      throw new Error(`Missing required vendor chunk ${chunk.name}-*.js in ${assetsDir}`);
    }
    matchedChunks[chunk.name] = match;
  }

  if (!existsSync(buildIdentityPath)) {
    throw new Error(`Missing frontend build identity artifact: ${buildIdentityPath}`);
  }

  let buildIdentity;
  try {
    buildIdentity = JSON.parse(readFileSync(buildIdentityPath, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON in ${buildIdentityPath}: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!buildIdentity || typeof buildIdentity !== 'object' || Array.isArray(buildIdentity)) {
    throw new Error(`Invalid build-identity.json object in ${buildIdentityPath}`);
  }
  if (typeof buildIdentity.version !== 'string' || !buildIdentity.version.trim()) {
    throw new Error('build-identity.json missing non-empty string version');
  }
  if (typeof buildIdentity.indexHtmlSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(buildIdentity.indexHtmlSha256)) {
    throw new Error('build-identity.json missing valid 64-char hex indexHtmlSha256');
  }
  if (!Number.isInteger(buildIdentity.assetCount) || buildIdentity.assetCount < REQUIRED_VENDOR_CHUNKS.length) {
    throw new Error(`build-identity.json assetCount must be an integer >= ${REQUIRED_VENDOR_CHUNKS.length}`);
  }
  if (typeof buildIdentity.builtAt !== 'string' || Number.isNaN(Date.parse(buildIdentity.builtAt))) {
    throw new Error('build-identity.json missing valid ISO builtAt timestamp');
  }
  if (buildIdentity.source !== 'build-artifact') {
    throw new Error('build-identity.json source must equal "build-artifact"');
  }

  return {
    ok: true,
    assetsDir,
    vendorChunks: matchedChunks,
    buildIdentity: {
      version: buildIdentity.version,
      buildSha: buildIdentity.buildSha ?? null,
      assetCount: buildIdentity.assetCount,
      builtAt: buildIdentity.builtAt,
      source: buildIdentity.source,
    },
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = verifyFrontendBuildArtifacts();
  console.log(JSON.stringify(result));
}
