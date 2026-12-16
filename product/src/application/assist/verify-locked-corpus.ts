import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface VerifiedLockedCorpus<T> {
  readonly corpus: T;
  readonly sha256: string;
  readonly rawSha256: string;
  readonly crlfNormalized: boolean;
}

/**
 * Platform-independent SHA-256 verifier for Git-locked JSON evaluation corpora.
 *
 * - Never rewrites expected hashes.
 * - Accepts exact LF raw bytes on every OS.
 * - On Windows checkouts with core.autocrlf=true where CRLF-only line ending conversion occurred
 *   prior to .gitattributes refresh, canonicalizes CRLF -> LF ONLY if zero stray standalone CR bytes
 *   exist and the resulting UTF-8 bytes match the exact immutable expected SHA-256 bit-for-bit.
 * - Any content tamper (even 1 byte) fails closed immediately with LOCKED_CORPUS_INTEGRITY_FAILED.
 */
export function verifyLockedCorpusBytes<T>(
  rawBytes: Buffer,
  expectedShaFileText: string,
  options: { readonly allowWindowsCrlf?: boolean; readonly label?: string } = {},
): VerifiedLockedCorpus<T> {
  const label = options.label ?? 'locked-corpus';
  const expectedSha = expectedShaFileText.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!/^[0-9a-f]{64}$/.test(expectedSha)) {
    throw new Error(`LOCKED_CORPUS_INTEGRITY_FAILED (${label}): invalid expected SHA-256 manifest`);
  }

  const rawSha256 = createHash('sha256').update(rawBytes).digest('hex');
  if (rawSha256 === expectedSha) {
    return {
      corpus: JSON.parse(rawBytes.toString('utf8')) as T,
      sha256: rawSha256,
      rawSha256,
      crlfNormalized: false,
    };
  }

  const allowCrlf = options.allowWindowsCrlf ?? (process.platform === 'win32');
  if (allowCrlf) {
    const text = rawBytes.toString('utf8');
    // Valid JSON escapes literal CR inside strings as \\r; reject any stray non-CRLF \r byte.
    const hasBareCr = /(?<!\r)\r(?!\n)|\r(?!\n)/.test(text);
    if (!hasBareCr && text.includes('\r\n')) {
      const canonicalBytes = Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
      const canonicalSha = createHash('sha256').update(canonicalBytes).digest('hex');
      if (canonicalSha === expectedSha) {
        return {
          corpus: JSON.parse(canonicalBytes.toString('utf8')) as T,
          sha256: canonicalSha,
          rawSha256,
          crlfNormalized: true,
        };
      }
    }
  }

  throw new Error(
    `LOCKED_CORPUS_INTEGRITY_FAILED (${label}): SHA-256 mismatch actual=${rawSha256} expected=${expectedSha}`,
  );
}

export function loadAndVerifyLockedCorpus<T>(
  corpusPath: string,
  shaPath: string,
  options: { readonly allowWindowsCrlf?: boolean; readonly label?: string } = {},
): VerifiedLockedCorpus<T> {
  return verifyLockedCorpusBytes<T>(
    readFileSync(corpusPath),
    readFileSync(shaPath, 'utf8'),
    options,
  );
}
