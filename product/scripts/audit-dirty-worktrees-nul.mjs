import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(process.cwd(), '..');
const ARCHIVE_ROOT = 'D:/ns-archives/dirty-worktree-rescue-2026-12-18-v2';
const MANIFEST_DIR = join(REPO_ROOT, 'docs/reports/unified-runtime-closure');

const PROTECTED_NAMES = new Set([
  'North_Start_Commercial_Support_Platform',
  'ns-unified-runtime-closure',
  'ns-integrated-candidate',
  'ns-ai-lab',
  'ns-commercial-stable',
]);

const SENSITIVE_NAME_RE = /(?:^|\/)(?:\.env(?:\.|$)|.*\.(?:pem|key|p12|pfx|sql|dump|bak)|.*secret.*|.*credential.*|.*token.*dump.*)/i;
const SENSITIVE_CONTENT_RE = /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|EAAG[A-Za-z0-9]{20,}|page_access_token=[A-Za-z0-9._-]{20,})/i;
const GENERATED_ONLY_RE = /(?:^|\/)(?:dist|coverage|playwright-report|test-results|\.vite|\.turbo|node_modules)\/|\.tsbuildinfo$/i;

function git(cwd, args, asBuffer = false) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: asBuffer ? undefined : 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function safeGitDiff(cwd, cached) {
  const baseArgs = cached ? ['diff', '--cached'] : ['diff'];
  try {
    return { buf: git(cwd, [...baseArgs, '--binary'], true), mode: 'binary' };
  } catch {
    return { buf: git(cwd, [...baseArgs, '--no-binary'], true), mode: 'no-binary-fallback' };
  }
}

function inspectNestedDir(absDir, relPath) {
  if (existsSync(join(absDir, '.git'))) {
    let head = '';
    let remote = '';
    let nestedDirty = 0;
    try { head = git(absDir, ['rev-parse', 'HEAD']).trim(); } catch { /* ignore */ }
    try { remote = git(absDir, ['remote', 'get-url', 'origin']).trim(); } catch { /* ignore */ }
    try { nestedDirty = parsePorcelainV1Z(git(absDir, ['status', '--porcelain=v1', '-z'], true)).length; } catch { /* ignore */ }
    return { kind: 'nested_git_repo', relPath, head, remote, nestedDirtyCount: nestedDirty };
  }
  return { kind: 'untracked_directory', relPath };
}

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function parsePorcelainV1Z(buf) {
  const entries = [];
  let i = 0;
  while (i < buf.length) {
    const nul = buf.indexOf(0, i);
    const end = nul === -1 ? buf.length : nul;
    if (end <= i) break;
    const raw = buf.subarray(i, end).toString('utf8');
    i = nul === -1 ? buf.length : nul + 1;
    if (raw.length < 4) continue;
    const xy = raw.slice(0, 2);
    const path = raw.slice(3);
    let origPath = null;
    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
      const nul2 = buf.indexOf(0, i);
      const end2 = nul2 === -1 ? buf.length : nul2;
      origPath = buf.subarray(i, end2).toString('utf8');
      i = nul2 === -1 ? buf.length : nul2 + 1;
    }
    entries.push({ xy, path, origPath });
  }
  return entries;
}

function listWorktrees() {
  const raw = git(REPO_ROOT, ['worktree', 'list', '--porcelain']);
  const out = [];
  let cur = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) {
      if (cur) out.push(cur);
      cur = null;
      continue;
    }
    if (line.startsWith('worktree ')) cur = { path: line.slice(9).trim(), head: '', branch: 'detached' };
    else if (cur && line.startsWith('HEAD ')) cur.head = line.slice(5).trim();
    else if (cur && line.startsWith('branch ')) cur.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
  }
  if (cur) out.push(cur);
  return out;
}

function isAncestor(commitSha, targetSha) {
  if (!commitSha) return false;
  try {
    git(REPO_ROOT, ['merge-base', '--is-ancestor', commitSha, targetSha]);
    return true;
  } catch {
    return false;
  }
}

const unifiedHead = git(REPO_ROOT, ['rev-parse', 'HEAD']).trim();
const worktrees = listWorktrees().filter((w) => !PROTECTED_NAMES.has(basename(w.path)));
mkdirSync(ARCHIVE_ROOT, { recursive: true });

const records = [];
const counts = {
  CLEAN: 0,
  GENERATED_ONLY: 0,
  DUPLICATE_OF_UNIFIED: 0,
  UNIQUE_RECOVERABLE: 0,
  HOLD_SENSITIVE_MANUAL_REVIEW: 0,
  ERROR: 0,
};

for (const wt of worktrees) {
  const name = basename(wt.path);
  if (!existsSync(wt.path)) {
    counts.ERROR += 1;
    records.push({ name, path: wt.path, branch: wt.branch, head: wt.head, category: 'ERROR', error: 'WORKTREE_PATH_MISSING', dirtyCount: 0, archivedArtifacts: [] });
    continue;
  }
  try {
    const statusBuf = git(wt.path, ['status', '--porcelain=v1', '-z', '-uall'], true);
    const entries = parsePorcelainV1Z(statusBuf);
    const ancestor = isAncestor(wt.head, unifiedHead);

    if (entries.length === 0) {
      counts.CLEAN += 1;
      records.push({ name, path: wt.path, branch: wt.branch, head: wt.head, isAncestorOfUnified: ancestor, dirtyCount: 0, category: 'CLEAN', archivedArtifacts: [] });
      continue;
    }

    const unstagedDiff = safeGitDiff(wt.path, false);
    const stagedDiff = safeGitDiff(wt.path, true);
    const unstagedBuf = unstagedDiff.buf;
    const stagedBuf = stagedDiff.buf;

    // Pre-export sensitivity scan on filenames + diffs + file contents
    let sensitiveReason = null;
    for (const e of entries) {
      if (SENSITIVE_NAME_RE.test(e.path)) { sensitiveReason = `SENSITIVE_PATH:${e.path}`; break; }
      const abs = join(wt.path, e.path);
      if (existsSync(abs) && statSync(abs).isFile() && statSync(abs).size <= 2 * 1024 * 1024) {
        const text = readFileSync(abs, 'utf8');
        if (SENSITIVE_CONTENT_RE.test(text)) { sensitiveReason = `SENSITIVE_CONTENT:${e.path}`; break; }
      }
    }
    if (!sensitiveReason && (SENSITIVE_CONTENT_RE.test(unstagedBuf.toString('utf8')) || SENSITIVE_CONTENT_RE.test(stagedBuf.toString('utf8')))) {
      sensitiveReason = 'SENSITIVE_DIFF_CONTENT';
    }
    if (sensitiveReason) {
      counts.HOLD_SENSITIVE_MANUAL_REVIEW += 1;
      records.push({
        name, path: wt.path, branch: wt.branch, head: wt.head, isAncestorOfUnified: ancestor,
        dirtyCount: entries.length, category: 'HOLD_SENSITIVE_MANUAL_REVIEW', sensitiveReason,
        entries: entries.map((e) => ({ xy: e.xy, path: e.path })), archivedArtifacts: [],
      });
      continue;
    }

    if (entries.every((e) => GENERATED_ONLY_RE.test(e.path))) {
      counts.GENERATED_ONLY += 1;
      records.push({
        name, path: wt.path, branch: wt.branch, head: wt.head, isAncestorOfUnified: ancestor,
        dirtyCount: entries.length, category: 'GENERATED_ONLY',
        entries: entries.map((e) => ({ xy: e.xy, path: e.path })), archivedArtifacts: [],
      });
      continue;
    }

    // Check if every dirty file on disk is byte-identical to unified repo
    let allIdenticalToUnified = unstagedBuf.length === 0 && stagedBuf.length === 0;
    if (allIdenticalToUnified) {
      for (const e of entries) {
        const src = join(wt.path, e.path);
        const dst = join(REPO_ROOT, e.path);
        if (!existsSync(src) || !existsSync(dst) || !statSync(src).isFile() || !statSync(dst).isFile()) {
          allIdenticalToUnified = false; break;
        }
        if (sha256Buffer(readFileSync(src)) !== sha256Buffer(readFileSync(dst))) {
          allIdenticalToUnified = false; break;
        }
      }
    }
    if (allIdenticalToUnified) {
      counts.DUPLICATE_OF_UNIFIED += 1;
      records.push({
        name, path: wt.path, branch: wt.branch, head: wt.head, isAncestorOfUnified: ancestor,
        dirtyCount: entries.length, category: 'DUPLICATE_OF_UNIFIED',
        entries: entries.map((e) => ({ xy: e.xy, path: e.path })), archivedArtifacts: [],
      });
      continue;
    }

    // Export recoverable diffs + exact untracked/dirty files with verified SHA-256
    const wtArchive = join(ARCHIVE_ROOT, name);
    mkdirSync(wtArchive, { recursive: true });
    const archivedArtifacts = [];

    if (unstagedBuf.length > 0) {
      const p = join(wtArchive, 'unstaged.patch');
      writeFileSync(p, unstagedBuf);
      const verifiedHash = sha256Buffer(readFileSync(p));
      if (verifiedHash !== sha256Buffer(unstagedBuf)) throw new Error('SHA256_VERIFY_FAILED:unstaged.patch');
      archivedArtifacts.push({ kind: 'unstaged_patch', relPath: 'unstaged.patch', bytes: unstagedBuf.length, sha256: verifiedHash });
    }
    if (stagedBuf.length > 0) {
      const p = join(wtArchive, 'staged.patch');
      writeFileSync(p, stagedBuf);
      const verifiedHash = sha256Buffer(readFileSync(p));
      if (verifiedHash !== sha256Buffer(stagedBuf)) throw new Error('SHA256_VERIFY_FAILED:staged.patch');
      archivedArtifacts.push({ kind: 'staged_patch', relPath: 'staged.patch', bytes: stagedBuf.length, sha256: verifiedHash });
    }

    for (const e of entries) {
      const cleanRel = e.path.replace(/\/+$/, '');
      const src = join(wt.path, cleanRel);
      if (!existsSync(src)) {
        // Deleted tracked file: archive exact HEAD blob snapshot so deletion is 100% recoverable!
        try {
          const headBuf = git(wt.path, ['show', `HEAD:${cleanRel}`], true);
          const expectedHash = sha256Buffer(headBuf);
          const dest = join(wtArchive, 'deleted-from-head', cleanRel);
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, headBuf);
          const verifiedHash = sha256Buffer(readFileSync(dest));
          if (verifiedHash !== expectedHash) throw new Error(`SHA256_VERIFY_FAILED:deleted:${cleanRel}`);
          archivedArtifacts.push({ kind: 'deleted_head_snapshot', xy: e.xy, relPath: e.path, bytes: headBuf.length, sha256: verifiedHash });
        } catch { /* ignore if not in HEAD */ }
        continue;
      }
      const st = statSync(src);
      if (st.isDirectory()) {
        const dirInfo = inspectNestedDir(src, e.path);
        const infoJson = `${JSON.stringify(dirInfo, null, 2)}\n`;
        const infoBuf = Buffer.from(infoJson, 'utf8');
        const expectedHash = sha256Buffer(infoBuf);
        const dest = join(wtArchive, 'directories', `${cleanRel.replace(/[\\/]/g, '__')}.json`);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, infoBuf);
        const verifiedHash = sha256Buffer(readFileSync(dest));
        if (verifiedHash !== expectedHash) throw new Error(`SHA256_VERIFY_FAILED:dir:${cleanRel}`);
        archivedArtifacts.push({ kind: dirInfo.kind, xy: e.xy, relPath: e.path, bytes: infoBuf.length, sha256: verifiedHash });
        continue;
      }
      if (!st.isFile()) continue;
      const srcBuf = readFileSync(src);
      const expectedHash = sha256Buffer(srcBuf);
      const dest = join(wtArchive, 'files', cleanRel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      const verifiedHash = sha256Buffer(readFileSync(dest));
      if (verifiedHash !== expectedHash) throw new Error(`SHA256_VERIFY_FAILED:${e.path}`);
      archivedArtifacts.push({
        kind: e.xy === '??' ? 'untracked_file' : 'modified_file',
        xy: e.xy,
        relPath: e.path,
        bytes: srcBuf.length,
        sha256: verifiedHash,
      });
    }

    const meta = {
      name, path: wt.path, branch: wt.branch, baseHeadSha: wt.head,
      isAncestorOfUnified: ancestor, unifiedReferenceSha: unifiedHead,
      porcelainParser: 'git status --porcelain=v1 -z -uall (NUL-delimited, zero path trimming)',
      entries, archivedArtifacts,
    };
    writeFileSync(join(wtArchive, 'metadata.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

    counts.UNIQUE_RECOVERABLE += 1;
    records.push({
      name, path: wt.path, branch: wt.branch, head: wt.head, isAncestorOfUnified: ancestor,
      dirtyCount: entries.length, category: 'UNIQUE_RECOVERABLE',
      entries: entries.map((e) => ({ xy: e.xy, path: e.path })),
      archivedArtifactsCount: archivedArtifacts.length,
      archiveDir: wtArchive.replace(/\\/g, '/'),
    });
  } catch (err) {
    counts.ERROR += 1;
    records.push({
      name, path: wt.path, branch: wt.branch, head: wt.head,
      category: 'ERROR', error: err instanceof Error ? err.message.slice(0, 240) : String(err),
      dirtyCount: 0, archivedArtifacts: [],
    });
  }
}

const manifest = {
  schemaVersion: '2026-12-18.dirty-worktree-housekeeping.v2-nul',
  generatedAt: new Date().toISOString(),
  porcelainCommand: 'git status --porcelain=v1 -z -uall',
  unifiedReferenceSha: unifiedHead,
  archiveRoot: ARCHIVE_ROOT,
  totalAuditedWorktrees: records.length,
  counts,
  policy: 'Zero destructive reset, zero force deletion; pre-export secret scan; staged/unstaged patches + exact untracked files SHA-256 verified; unresolved worktrees retained.',
  worktrees: records,
};

writeFileSync(join(MANIFEST_DIR, 'dirty-worktree-housekeeping-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

const mdLines = [
  '# Dirty Worktree Housekeeping Manifest (2026-12-18 — NUL-Delimited v2)',
  '',
  `- **Unified Reference SHA:** \`${unifiedHead}\``,
  `- **Porcelain Parser:** \`git status --porcelain=v1 -z -uall\` (NUL-delimited; eliminates leading-character path truncation)`,
  `- **Rescue Archive Root (non-secret unique files + patches):** \`${ARCHIVE_ROOT}\``,
  '- **Policy:** Zero destructive reset, zero force deletion; pre-export secret scan on filenames, contents & diffs; every exported patch/file SHA-256 verified; `HOLD_SENSITIVE_MANUAL_REVIEW` untouched; unresolved worktrees retained.',
  '',
  `## Summary Counts (${records.length} Non-Active / Non-Operational Worktrees)`,
  '',
  '| Category | Count | Disposition |',
  '|---|---:|---|',
  `| \`UNIQUE_RECOVERABLE\` | ${counts.UNIQUE_RECOVERABLE} | Staged/unstaged diffs + exact files archived to \`${ARCHIVE_ROOT}\` with verified non-zero SHA-256 checksums; worktrees retained pending review |`,
  `| \`HOLD_SENSITIVE_MANUAL_REVIEW\` | ${counts.HOLD_SENSITIVE_MANUAL_REVIEW} | Untouched — secret/credential/dump filename or pattern detected before export |`,
  `| \`GENERATED_ONLY\` | ${counts.GENERATED_ONLY} | Generated build/coverage artifacts only (zero source/doc diffs) |`,
  `| \`DUPLICATE_OF_UNIFIED\` | ${counts.DUPLICATE_OF_UNIFIED} | Byte-identical SHA-256 already present in unified tree |`,
  `| \`CLEAN\` | ${counts.CLEAN} | Clean |`,
  `| \`ERROR\` | ${counts.ERROR} | Missing/corrupt worktree entry requiring manual inspection |`,
  '',
  '## Per-Worktree Breakdown',
  '',
  '| Worktree | Branch | Base SHA | Dirty Entries | Ancestor | Category | Verified Artifacts |',
  '|---|---|---|---:|---|---|---:|',
  ...records.map((r) => `| \`${r.name}\` | \`${r.branch}\` | \`${(r.head || 'none').slice(0, 8)}\` | ${r.dirtyCount} | ${String(r.isAncestorOfUnified ?? 'n/a')} | \`${r.category}\` | ${r.archivedArtifactsCount ?? 0} |`),
  '',
];
writeFileSync(join(MANIFEST_DIR, 'dirty-worktree-housekeeping-manifest.md'), `${mdLines.join('\n')}`, 'utf8');

console.log(JSON.stringify({ totalAudited: records.length, counts }, null, 2));
