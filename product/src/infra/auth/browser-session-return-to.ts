import { BrowserSessionError, type BrowserHeaders } from '../../ports/browser-session';
import type { VerifiedInvitationIdentity } from '../../ports/workspace-invitation';
import { digestOpaque, equalOpaque } from './browser-session-protocol';

export const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface PreMembershipSession {
  readonly token: string;
  readonly csrf: string;
  readonly expires: number;
  readonly identity: VerifiedInvitationIdentity;
  readonly inviteTokenHash?: string;
}

/**
 * Only allow safe same-origin North Start app or operator return paths to prevent open redirects.
 * Accepts `/v1/operator`, `/v1/app`, `/v1/app/`, `/v1/app/#/...` (no scheme, protocol-relative `//`,
 * backslash, control characters, or path traversal).
 */
export function sanitizeReturnTo(value?: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 512 || /[\u0000- \u007f\\]/.test(value)) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  if (!value.startsWith('/') || value.startsWith('//')) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  const [pathPart, hashPart] = value.split('#', 2);
  if (value.indexOf('#') !== value.lastIndexOf('#')) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  if (pathPart.includes('?') || pathPart.includes('..')) {
    throw new BrowserSessionError('RETURN_TO_INVALID');
  }
  if (pathPart === '/v1/operator') {
    if (hashPart !== undefined) throw new BrowserSessionError('RETURN_TO_INVALID');
    return '/v1/operator';
  }
  if (pathPart === '/v1/app' || pathPart === '/v1/app/') {
    if (hashPart === undefined) return '/v1/app/';
    const [hashPath, hashQuery] = hashPart.split('?', 2);
    if (hashPart.indexOf('?') !== hashPart.lastIndexOf('?')) {
      throw new BrowserSessionError('RETURN_TO_INVALID');
    }
    if (!/^\/[A-Za-z0-9/_.%:-]{0,256}$/.test(hashPath) || hashPath.includes('..') || /%2e/i.test(hashPath) || /%2f/i.test(hashPath)) {
      throw new BrowserSessionError('RETURN_TO_INVALID');
    }
    if (hashQuery !== undefined && (!/^[A-Za-z0-9_=&.%+-]{0,256}$/.test(hashQuery) || hashQuery.includes('..'))) {
      throw new BrowserSessionError('RETURN_TO_INVALID');
    }
    return `/v1/app/#${hashPart}`;
  }
  throw new BrowserSessionError('RETURN_TO_INVALID');
}

export function cookieValue(headers: BrowserHeaders, name: string): string | undefined {
  if (typeof headers.cookie !== 'string' || headers.cookie.length > 8192) return undefined;
  const found = headers.cookie.split(';').map(p => p.trim()).filter(p => p.startsWith(`${name}=`));
  if (found.length !== 1) return undefined;
  const value = found[0].slice(name.length + 1);
  return OPAQUE.test(value) ? value : undefined;
}

export function hasNamedCookie(headers: BrowserHeaders, name: string): boolean {
  return typeof headers.cookie === 'string' &&
    headers.cookie.split(';').some(part => part.trim().startsWith(`${name}=`));
}

export function mergeVerifiedIdentity(
  primary: VerifiedInvitationIdentity,
  fallback?: { readonly email?: string | null; readonly emailVerified?: boolean | null },
): VerifiedInvitationIdentity {
  const email = primary.email !== undefined ? primary.email : fallback?.email;
  const fallbackEmail = fallback?.email;
  const emailsDisagree = primary.email != null && fallbackEmail != null &&
    primary.email.trim().toLowerCase() !== fallbackEmail.trim().toLowerCase();
  let emailVerified: boolean | null | undefined;
  if (emailsDisagree || primary.emailVerified === false) emailVerified = false;
  else if (primary.email != null && primary.emailVerified === true) emailVerified = true;
  else if (fallbackEmail != null) emailVerified = fallback?.emailVerified;
  return Object.freeze({
    issuer: primary.issuer,
    subject: primary.subject,
    ...(email !== undefined && email !== null ? { email } : {}),
    ...(emailVerified !== undefined && emailVerified !== null ? { emailVerified } : {}),
  });
}

export function checkBrowserMutationCsrf(
  headers: BrowserHeaders,
  method: string,
  expectedOrigin: string,
  expectedCsrf: string,
): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  return headers.origin === expectedOrigin &&
    typeof headers['x-csrf-token'] === 'string' &&
    equalOpaque(expectedCsrf, headers['x-csrf-token']);
}

export class PreMembershipSessionMap {
  private readonly items = new Map<string, PreMembershipSession>();

  get size(): number { return this.items.size; }

  set(id: string, session: PreMembershipSession): void {
    this.items.set(digestOpaque(id), session);
  }

  lookup(id: string, nowMs: number): PreMembershipSession | undefined {
    const key = digestOpaque(id);
    const session = this.items.get(key);
    if (session && session.expires <= nowMs) {
      this.items.delete(key);
      return undefined;
    }
    return session;
  }

  deleteByDigest(digest: string): void {
    this.items.delete(digest);
  }

  prune(nowMs: number): void {
    for (const [key, value] of this.items) if (value.expires <= nowMs) this.items.delete(key);
  }
}
