import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyLockedCorpusBytes } from './verify-locked-corpus';

describe('verifyLockedCorpusBytes — cross-platform locked corpus integrity', () => {
  const canonicalJson = '{\n  "version": "1.0",\n  "cases": [\n    { "id": "C-01", "q": "Học phí?" }\n  ]\n}\n';
  const expectedSha = createHash('sha256').update(Buffer.from(canonicalJson, 'utf8')).digest('hex');

  it('passes on exact LF bytes with crlfNormalized=false', () => {
    const res = verifyLockedCorpusBytes<{ version: string }>(
      Buffer.from(canonicalJson, 'utf8'),
      `${expectedSha}  corpus.json\n`,
      { allowWindowsCrlf: false, label: 'unit-lf' },
    );
    expect(res.sha256).toBe(expectedSha);
    expect(res.crlfNormalized).toBe(false);
    expect(res.corpus.version).toBe('1.0');
  });

  it('passes on Windows CRLF-only line endings while verifying the exact original LF SHA-256', () => {
    const crlfBytes = Buffer.from(canonicalJson.replace(/\n/g, '\r\n'), 'utf8');
    const res = verifyLockedCorpusBytes<{ version: string }>(
      crlfBytes,
      expectedSha,
      { allowWindowsCrlf: true, label: 'unit-win-crlf' },
    );
    expect(res.sha256).toBe(expectedSha);
    expect(res.rawSha256).not.toBe(expectedSha);
    expect(res.crlfNormalized).toBe(true);
    expect(res.corpus.version).toBe('1.0');
  });

  it('fails closed on CRLF bytes when strict Linux/CI raw mode is enforced', () => {
    const crlfBytes = Buffer.from(canonicalJson.replace(/\n/g, '\r\n'), 'utf8');
    expect(() =>
      verifyLockedCorpusBytes(crlfBytes, expectedSha, { allowWindowsCrlf: false, label: 'unit-strict' }),
    ).toThrow(/LOCKED_CORPUS_INTEGRITY_FAILED/);
  });

  it('fails closed on single-byte content tampering even when CRLF normalization is enabled', () => {
    const tampered = Buffer.from(canonicalJson.replace('1.0', '1.1').replace(/\n/g, '\r\n'), 'utf8');
    expect(() =>
      verifyLockedCorpusBytes(tampered, expectedSha, { allowWindowsCrlf: true, label: 'unit-tamper' }),
    ).toThrow(/LOCKED_CORPUS_INTEGRITY_FAILED/);
  });

  it('fails closed on stray bare CR bytes or malformed SHA manifest', () => {
    const bareCr = Buffer.from(canonicalJson.replace('\n', '\r'), 'utf8');
    expect(() =>
      verifyLockedCorpusBytes(bareCr, expectedSha, { allowWindowsCrlf: true, label: 'unit-bare-cr' }),
    ).toThrow(/LOCKED_CORPUS_INTEGRITY_FAILED/);
    expect(() =>
      verifyLockedCorpusBytes(Buffer.from(canonicalJson, 'utf8'), 'not-a-sha', { label: 'unit-bad-sha' }),
    ).toThrow(/LOCKED_CORPUS_INTEGRITY_FAILED/);
  });
});
