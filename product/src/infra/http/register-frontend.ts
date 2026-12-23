import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; " +
  "connect-src 'self'; frame-src 'self' https://www.tiktok.com; frame-ancestors 'none'; " +
  "base-uri 'self'; form-action 'self'";

export function resolveFrontendAsset(root: string, requestPath: string): { readonly file: string; readonly type: string } {
  if (
    typeof requestPath !== 'string' ||
    requestPath.includes('\\') ||
    requestPath.includes('\0') ||
    requestPath.split('/').some((part) => part === '.' || part === '..') ||
    !/^[A-Za-z0-9_./-]*$/u.test(requestPath)
  ) {
    throw new Error('ASSET_PATH_INVALID');
  }
  const actualRoot = realpathSync(root);
  const file = realpathSync(resolve(root, requestPath || 'index.html'));
  if (!file.startsWith(actualRoot + sep)) {
    throw new Error('ASSET_OUTSIDE_BUILD');
  }
  const match = Object.entries(MIME_BY_EXT).find(([ext]) => file.endsWith(ext));
  if (!match) {
    throw new Error('ASSET_TYPE_REFUSED');
  }
  return { file, type: match[1] };
}

export function registerFrontendApp(
  server: FastifyInstance,
  buildDir: string = resolve(process.cwd(), '..', 'frontend', 'dist'),
): boolean {
  if (!existsSync(resolve(buildDir, 'index.html'))) {
    return false;
  }
  const serve = (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = req.params as Record<string, string | undefined> | undefined;
      const requested = params?.['*'] ?? '';
      const target = requested && requested.includes('.') ? requested : 'index.html';
      const { file, type } = resolveFrontendAsset(buildDir, target);
      return reply
        .header('cache-control', 'no-store')
        .header('x-content-type-options', 'nosniff')
        .header('referrer-policy', 'no-referrer')
        .header('content-security-policy', CSP_HEADER)
        .type(type)
        .send(readFileSync(file));
    } catch {
      return reply.code(404).send({ code: 'ASSET_NOT_AVAILABLE' });
    }
  };
  server.get('/v1/app', (_req, reply) => reply.redirect('/v1/app/'));
  server.get('/v1/app/', serve);
  server.get('/v1/app/*', serve);
  return true;
}
