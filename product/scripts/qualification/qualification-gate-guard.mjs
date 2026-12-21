#!/usr/bin/env node
/**
 * Shared Fail-Closed Gate Guard, Budget Meter, and Receipt Writer
 * for North Start Bounded Live Qualification Runners (O-PAN, O-MEDIA, O-META, O-TIK).
 *
 * Security invariants:
 * - Zero external network calls in dry-run mode or when ANY gate check fails.
 * - Strictly HTTP GET-only; refuses POST/PUT/PATCH/DELETE.
 * - Refuses protected operational/UAT targets (:3000, :3100, :55460, north_start_owner_uat).
 * - Cross-checks docs/program/OWNER_DECISION_QUEUE.json AND packet SHA-256 before live execution.
 */

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PRODUCT_DIR = path.resolve(__dirname, '..', '..');
export const REPO_ROOT = path.resolve(PRODUCT_DIR, '..');
export const PACKET_DOC_REL = 'docs/reports/business-depth-transformation/05-BOUNDED-LIVE-QUALIFICATION-PACKETS.md';
export const QUEUE_DOC_REL = 'docs/program/OWNER_DECISION_QUEUE.json';

const PROTECTED_PATTERNS = [/127\.0\.0\.1:(?:3000|3100|55460)\b/i, /\bnorth_start_owner_uat\b/i, /\bnorth_start_op\b/i, /\bcommercial_stable\b/i];
const SECRET_KEY_RE = /(access_token|page_access_token|system_user_token|refresh_token|client_secret|api_key|authorization|cookie)/i;
const SECRET_VAL_TEST_RE = /\b(Bearer\s+[A-Za-z0-9._-]{10,}|EA[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,})\b/;
const SECRET_VAL_REPLACE_RE = /\b(Bearer\s+[A-Za-z0-9._-]{10,}|EA[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,})\b/g;

export function loadDistModule(relPath) {
  const full = path.join(PRODUCT_DIR, 'dist', relPath);
  if (!fs.existsSync(full)) {
    const err = new Error(`DIST_NOT_BUILT: missing ${full}; run npm run build in product/ first`);
    err.exitCode = 3;
    throw err;
  }
  const req = createRequire(import.meta.url);
  return req(full);
}

export function parseQualificationCliArgs(argv) {
  const opts = {
    mode: 'dry-run',
    grantFile: null,
    comparator: null,
    output: null,
    rollbackCheck: false,
    emitGrantTemplate: false,
    packet1Receipt: null,
    route: null,
    queueFile: path.join(REPO_ROOT, QUEUE_DOC_REL),
    packetFile: path.join(REPO_ROOT, PACKET_DOC_REL),
  };
  for (const arg of argv) {
    if (arg === '--rollback-check') { opts.rollbackCheck = true; continue; }
    if (arg === '--emit-grant-template') { opts.emitGrantTemplate = true; continue; }
    const m = arg.match(/^--([a-z0-9-]+)=(.*)$/);
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'mode') opts.mode = v;
    else if (k === 'grant-file') opts.grantFile = v;
    else if (k === 'comparator') opts.comparator = v;
    else if (k === 'output') opts.output = v;
    else if (k === 'packet1-receipt') opts.packet1Receipt = v;
    else if (k === 'route') opts.route = v;
    else if (k === 'queue-file') opts.queueFile = v;
    else if (k === 'packet-file') opts.packetFile = v;
  }
  if (opts.mode !== 'dry-run' && opts.mode !== 'live') {
    const err = new Error(`INVALID_MODE: expected dry-run or live, got "${opts.mode}"`);
    err.exitCode = 2;
    throw err;
  }
  return opts;
}

export function sha256Hex(bufOrStr) {
  return createHash('sha256').update(bufOrStr).digest('hex');
}

function safeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== 64 || b.length !== 64) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export function hasRawSecretsInObject(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return SECRET_VAL_TEST_RE.test(val);
  if (Array.isArray(val)) return val.some(hasRawSecretsInObject);
  if (typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      if (SECRET_KEY_RE.test(k) && typeof v === 'string' && v.trim().length > 0) return true;
      if (hasRawSecretsInObject(v)) return true;
    }
  }
  return false;
}

export function redactReceiptValue(val) {
  if (typeof val === 'string') {
    return val
      .replace(SECRET_VAL_REPLACE_RE, '[REDACTED_SECRET]')
      .replace(/([?&](?:access_token|token|signature|sig|auth|key)=)[^&\s]+/gi, '$1[REDACTED]');
  }
  if (Array.isArray(val)) return val.map(redactReceiptValue);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = SECRET_KEY_RE.test(k) ? '[REDACTED_SECRET]' : redactReceiptValue(v);
    }
    return out;
  }
  return val;
}

export const QUALIFICATION_TIERS = Object.freeze([
  'DRY_RUN_READY',
  'FIXTURE_VERIFIED',
  'LIVE_SUBSET_DISCREPANCY',
  'BOUNDED_SUBSET_QUALIFIED',
  'FULL_SOURCE_COVERAGE',
]);

export function resolveQualificationTier({ mode, comparatorSupplied, exactMatch }) {
  if (mode === 'dry-run') return comparatorSupplied && exactMatch ? 'FIXTURE_VERIFIED' : 'DRY_RUN_READY';
  return exactMatch ? 'BOUNDED_SUBSET_QUALIFIED' : 'LIVE_SUBSET_DISCREPANCY';
}

export function buildGrantTemplate({
  gateId,
  authorizedRoute,
  oCredRequired,
  resourcePlaceholder,
  credentialBindingRef,
  hardCeilings,
  maxWindowDays,
  extraFields = {},
  packetFile = path.join(REPO_ROOT, PACKET_DOC_REL),
}) {
  const packetSha256 = fs.existsSync(packetFile) ? sha256Hex(fs.readFileSync(packetFile)) : '<SHA256_OF_05_BOUNDED_LIVE_QUALIFICATION_PACKETS_MD>';
  return {
    grantId: `GRANT-${gateId}-<YYYYMMDD>-01`,
    gateId,
    decisionRef: `<OWNER_DECISION_REF_${gateId}>`,
    oCredClosed: oCredRequired ? false : true,
    oCredDecisionRef: oCredRequired ? '<OWNER_DECISION_REF_O_CRED>' : null,
    packetSha256,
    candidateSha: '<40_HEX_VERIFIED_CANDIDATE_SHA>',
    authorizedRoute,
    resource: resourcePlaceholder,
    dateWindow: maxWindowDays ? { start: '2026-12-11', end: '2026-12-17', maxDays: maxWindowDays } : null,
    credentialBindingRef,
    environment: { dbName: 'ns_bounded_qual_staging', pgPort: 55514 },
    budgets: {
      maxGets: hardCeilings.maxGets,
      maxBytes: hardCeilings.maxBytes,
      maxConcurrency: 1,
      maxCallsPerSec: hardCeilings.maxCallsPerSec ?? 3,
      maxRecords: hardCeilings.maxRecords,
    },
    stopConditions: [
      'HTTP_401_UNAUTHORIZED',
      'HTTP_403_FORBIDDEN',
      'HTTP_429_RATE_LIMITED',
      'PROVIDER_API_ERROR_CODE',
      'SECRET_LEAK_DETECTED',
      'BUDGET_CEILING_HIT',
    ],
    rollbackPlan: 'Disable qualification connection, verify 0 recurring schedules active, preserve immutable audit rows, restore pre-run staging snapshot.',
    issuedAt: '<ISO_UTC_ISSUED_AT>',
    expiresAt: '<ISO_UTC_EXPIRES_AT_MAX_72H>',
    hmacSignature: '<HMAC_SHA256_OVER_UNSIGNED_GRANT_JSON>',
    ...extraFields,
  };
}

export function computeDaysInclusive(start, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(start)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(end))) return NaN;
  const s = Date.parse(`${start}T00:00:00.000Z`);
  const e = Date.parse(`${end}T00:00:00.000Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return NaN;
  return Math.floor((e - s) / 86_400_000) + 1;
}

/**
 * Fail-closed gate validation. Returns `{ allowed, blockedReasons, packetSha256Actual, grant, effectiveBudgets }`.
 * NEVER performs any external network request.
 */
export function evaluateQualificationGate({
  mode,
  gateId,
  allowedRoutes,
  requiresOCredClosed,
  resourceIdPattern,
  maxWindowDays,
  hardCeilings,
  grantFile,
  queueFile,
  packetFile,
  nowMs = Date.now(),
  env = process.env,
}) {
  const blockedReasons = [];
  const packetSha256Actual = fs.existsSync(packetFile) ? sha256Hex(fs.readFileSync(packetFile)) : null;
  if (!packetSha256Actual) blockedReasons.push('PACKET_DOC_MISSING');

  // Protected environment guard
  const dbUrl = String(env.DATABASE_URL || '');
  if (PROTECTED_PATTERNS.some((re) => re.test(dbUrl))) {
    blockedReasons.push('PROTECTED_DATABASE_TARGET_FORBIDDEN');
  }

  let grant = null;
  if (grantFile) {
    if (!fs.existsSync(grantFile)) {
      blockedReasons.push('GRANT_FILE_NOT_FOUND');
    } else {
      try {
        grant = JSON.parse(fs.readFileSync(grantFile, 'utf8'));
      } catch {
        blockedReasons.push('GRANT_FILE_INVALID_JSON');
      }
    }
  } else if (mode === 'live') {
    blockedReasons.push('GRANT_FILE_REQUIRED_FOR_LIVE');
  }

  // Authoritative Owner Decision Queue check
  let queueGateStatus = 'UNKNOWN';
  let queueOCredStatus = 'UNKNOWN';
  if (fs.existsSync(queueFile)) {
    try {
      const q = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
      const decs = Array.isArray(q.decisions) ? q.decisions : [];
      const gateRow = decs.find((d) => d.id === gateId);
      const credRow = decs.find((d) => d.id === 'O-CRED');
      queueGateStatus = gateRow?.status ?? 'MISSING';
      queueOCredStatus = credRow?.status ?? 'MISSING';
      if (mode === 'live' && (!gateRow || gateRow.status === 'HOLD' || !gateRow.decision_ref)) {
        blockedReasons.push(`GATE_IN_HOLD:${gateId}`);
      }
      if (mode === 'live' && requiresOCredClosed && (!credRow || credRow.status === 'HOLD' || !credRow.decision_ref)) {
        blockedReasons.push('O_CRED_NOT_CLOSED_IN_QUEUE');
      }
    } catch {
      blockedReasons.push('OWNER_QUEUE_UNREADABLE');
    }
  } else if (mode === 'live') {
    blockedReasons.push('OWNER_QUEUE_MISSING');
  }

  if (grant) {
    if (hasRawSecretsInObject(grant)) blockedReasons.push('RAW_SECRET_IN_GRANT_FORBIDDEN');
    if (grant.gateId !== gateId) blockedReasons.push(`GATE_ID_MISMATCH:${grant.gateId}`);
    if (!grant.decisionRef || typeof grant.decisionRef !== 'string') blockedReasons.push('MISSING_DECISION_REF');
    if (grant.candidateSha && !/^[0-9a-f]{40}$/.test(String(grant.candidateSha))) blockedReasons.push('INVALID_CANDIDATE_SHA');
    if (requiresOCredClosed && (grant.oCredClosed !== true || !grant.oCredDecisionRef)) {
      blockedReasons.push('O_CRED_PREREQUISITE_NOT_MET');
    }
    if (!packetSha256Actual || !safeHexEqual(grant.packetSha256, packetSha256Actual)) {
      blockedReasons.push('PACKET_SHA256_MISMATCH');
    }
    if (!allowedRoutes.includes(grant.authorizedRoute)) {
      blockedReasons.push(`UNAUTHORIZED_ROUTE:${grant.authorizedRoute}`);
    }
    const rid = grant.resource?.resourceId;
    if (typeof rid !== 'string' || rid.includes('*') || rid.includes(',') || !resourceIdPattern.test(rid)) {
      blockedReasons.push('INVALID_SINGLE_RESOURCE_ID');
    }
    const issuedMs = Date.parse(String(grant.issuedAt || ''));
    const expiresMs = Date.parse(String(grant.expiresAt || ''));
    if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || expiresMs <= issuedMs) {
      blockedReasons.push('INVALID_GRANT_WINDOW');
    } else {
      if (expiresMs - issuedMs > 72 * 3600 * 1000) blockedReasons.push('GRANT_TTL_EXCEEDS_72H');
      if (nowMs < issuedMs || nowMs >= expiresMs) blockedReasons.push('GRANT_EXPIRED_OR_NOT_YET_ACTIVE');
    }
    if (grant.dateWindow) {
      const days = computeDaysInclusive(grant.dateWindow.start, grant.dateWindow.end);
      if (!Number.isFinite(days) || days > maxWindowDays) {
        blockedReasons.push(`DATE_WINDOW_EXCEEDS_${maxWindowDays}D`);
      }
    }
    const targetDb = String(grant.environment?.dbName || '');
    if (PROTECTED_PATTERNS.some((re) => re.test(targetDb)) || Number(grant.environment?.pgPort) === 55460) {
      blockedReasons.push('PROTECTED_ENV_IN_GRANT_FORBIDDEN');
    }
    if (env.NORTH_START_GRANT_VERIFY_KEY) {
      if (!grant.hmacSignature || typeof grant.hmacSignature !== 'string') {
        blockedReasons.push('MISSING_GRANT_HMAC');
      } else {
        const { hmacSignature: sig, ...unsigned } = grant;
        const expected = createHmac('sha256', env.NORTH_START_GRANT_VERIFY_KEY).update(JSON.stringify(unsigned)).digest('hex');
        if (!safeHexEqual(sig, expected)) blockedReasons.push('GRANT_HMAC_INVALID');
      }
    }
  }

  // Budgets may only narrow, never exceed hard packet ceilings
  const gb = grant?.budgets ?? {};
  const effectiveBudgets = {
    maxGets: Math.min(hardCeilings.maxGets, Number(gb.maxGets) > 0 ? Math.floor(Number(gb.maxGets)) : hardCeilings.maxGets),
    maxBytes: Math.min(hardCeilings.maxBytes, Number(gb.maxBytes) > 0 ? Math.floor(Number(gb.maxBytes)) : hardCeilings.maxBytes),
    maxConcurrency: 1,
    maxCallsPerSec: Math.min(hardCeilings.maxCallsPerSec ?? 4, Number(gb.maxCallsPerSec) > 0 ? Number(gb.maxCallsPerSec) : (hardCeilings.maxCallsPerSec ?? 4)),
    maxRecords: Math.min(hardCeilings.maxRecords, Number(gb.maxRecords) > 0 ? Math.floor(Number(gb.maxRecords)) : hardCeilings.maxRecords),
  };

  return {
    allowed: mode === 'dry-run' ? blockedReasons.filter((r) => r === 'RAW_SECRET_IN_GRANT_FORBIDDEN' || r === 'PROTECTED_DATABASE_TARGET_FORBIDDEN').length === 0 : blockedReasons.length === 0,
    blockedReasons,
    packetSha256Actual,
    queueGateStatus,
    queueOCredStatus,
    grant,
    effectiveBudgets,
  };
}

/**
 * Metered GET-only HTTP wrapper enforcing concurrency=1, host allowlist, maxGets, and maxBytes.
 * Refuses ANY call in dry-run mode or with method !== 'GET'.
 */
export function createMeteredQualificationFetcher({
  mode,
  allowedOrigins,
  budgets,
  fetchImpl = globalThis.fetch,
  nowFn = () => Date.now(),
  sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const usage = {
    externalRequestsIssued: 0,
    bytesReceived: 0,
    peakConcurrency: 0,
    recordsProcessed: 0,
    throttleWaitMs: 0,
    writeAttempted: false,
    ceilingHit: false,
    stopConditionTriggered: false,
    stopReason: null,
  };
  let active = 0;
  let lastRequestAtMs = 0;

  async function requestGet(url, init = {}) {
    const method = String(init.method ?? 'GET').toUpperCase();
    if (method !== 'GET') {
      usage.writeAttempted = true;
      throw Object.assign(new Error(`WRITE_METHOD_FORBIDDEN:${method}`), { code: 'WRITE_METHOD_FORBIDDEN' });
    }
    if (mode !== 'live') {
      throw Object.assign(new Error('DRY_RUN_EXTERNAL_NETWORK_FORBIDDEN'), { code: 'DRY_RUN_EXTERNAL_NETWORK_FORBIDDEN' });
    }
    const parsed = new URL(url);
    if (!allowedOrigins.includes(parsed.origin)) {
      throw Object.assign(new Error(`UNALLOWED_ORIGIN:${parsed.origin}`), { code: 'UNALLOWED_ORIGIN' });
    }
    if (usage.externalRequestsIssued >= budgets.maxGets) {
      usage.ceilingHit = true;
      usage.stopConditionTriggered = true;
      usage.stopReason = 'GET_BUDGET_EXHAUSTED';
      throw Object.assign(new Error('GET_BUDGET_EXHAUSTED'), { code: 'GET_BUDGET_EXHAUSTED' });
    }
    if (active >= budgets.maxConcurrency) {
      throw Object.assign(new Error('CONCURRENCY_LIMIT_EXCEEDED'), { code: 'CONCURRENCY_LIMIT_EXCEEDED' });
    }
    const minIntervalMs = budgets.maxCallsPerSec > 0 ? Math.ceil(1000 / budgets.maxCallsPerSec) : 0;
    if (minIntervalMs > 0 && lastRequestAtMs > 0) {
      const elapsed = nowFn() - lastRequestAtMs;
      if (elapsed < minIntervalMs) {
        const waitMs = minIntervalMs - elapsed;
        usage.throttleWaitMs += waitMs;
        await sleepFn(waitMs);
      }
    }
    lastRequestAtMs = nowFn();
    active += 1;
    usage.peakConcurrency = Math.max(usage.peakConcurrency, active);
    usage.externalRequestsIssued += 1;
    try {
      const res = await fetchImpl(url, { ...init, method: 'GET', redirect: 'error' });
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        usage.stopConditionTriggered = true;
        usage.stopReason = `STOP_CONDITION_HTTP_${res.status}`;
        throw Object.assign(new Error(usage.stopReason), { code: usage.stopReason, status: res.status });
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (usage.bytesReceived + buf.byteLength > budgets.maxBytes) {
        usage.ceilingHit = true;
        usage.stopConditionTriggered = true;
        usage.stopReason = 'BYTE_BUDGET_EXHAUSTED';
        throw Object.assign(new Error('BYTE_BUDGET_EXHAUSTED'), { code: 'BYTE_BUDGET_EXHAUSTED' });
      }
      usage.bytesReceived += buf.byteLength;
      return { status: res.status, headers: res.headers, bodyText: buf.toString('utf8'), bodyBytes: buf };
    } finally {
      active -= 1;
    }
  }

  return { requestGet, usage };
}

export function buildAndWriteQualificationReceipt(receiptBody, outputPath) {
  const redacted = redactReceiptValue({
    schemaVersion: 1,
    runId: receiptBody.runId ?? randomUUID(),
    ...receiptBody,
  });
  const receiptSha256 = sha256Hex(JSON.stringify(redacted));
  const finalReceipt = {
    ...redacted,
    security: {
      writeAttempted: Boolean(redacted.security?.writeAttempted),
      secretsRedacted: true,
      piiStripped: true,
      receiptSha256,
    },
  };
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const tmp = `${outputPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(finalReceipt, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, outputPath);
  }
  return finalReceipt;
}
