import {
  appendFileSync, closeSync, fsyncSync, openSync, readFileSync, unlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const windowMs = 24 * 60 * 60 * 1000;

// This directory is provisioned by the operator outside the checkout. Live callers
// select a provisioned grant by ID and cannot choose a new state location.
export const od06GrantDirectory = join(homedir(), '.northstart', 'od06-grants');

function readGrant(directory, id, expected, now) {
  if (!uuid.test(id)) throw new Error('OD-06 requires a provisioned, lowercase UUID grant ID');
  const grant = JSON.parse(readFileSync(join(directory, id + '.json'), 'utf8'));
  const issuedAt = Date.parse(grant.issuedAt);
  const expiresAt = Date.parse(grant.expiresAt);
  if (grant.id !== id || grant.credentialSha256 !== expected.credentialSha256 ||
      grant.corpusSha256 !== expected.corpusSha256 || grant.model !== expected.model ||
      !Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) ||
      new Date(issuedAt).toISOString() !== grant.issuedAt || new Date(expiresAt).toISOString() !== grant.expiresAt ||
      issuedAt > now || expiresAt <= now || expiresAt - issuedAt > windowMs ||
      expiresAt !== expected.expiresAtMs || grant.maxRequests !== expected.maxRequests ||
      grant.concurrency !== expected.concurrency || !Number.isSafeInteger(grant.concurrency) ||
      grant.concurrency < 1 || grant.concurrency > 4 || !Number.isSafeInteger(grant.maxRequests) ||
      grant.maxRequests < 1 || grant.maxRequests > 50 || !Number.isSafeInteger(grant.budgetMicroUsd) ||
      grant.budgetMicroUsd < 1 || grant.budgetMicroUsd > 2_000_000) {
    throw new Error('OD-06 grant binding, expiry, or ceiling mismatch');
  }
  return grant;
}

const reservationMicroUsd = 50_000;

export function openOd06Grant(directory, id, expected, clock = Date.now) {
  if (!/^[a-f0-9]{64}$/.test(expected.credentialSha256)) throw new Error('OD-06 credential binding is invalid');
  const grant = readGrant(directory, id, expected, clock());
  // Key scope is stable across grant files and process invocations for this
  // dedicated key. Changing dates, IDs, branches or output paths cannot reset it.
  const stateBase = join(directory, expected.credentialSha256);
  const lockPath = stateBase + '.lock';
  const lock = openSync(lockPath, 'wx', 0o600);
  let ledger;
  try {
    const ledgerPath = stateBase + '.jsonl';
    // An absent ledger is a provisioning failure, not an empty authorization.
    const lines = readFileSync(ledgerPath, 'utf8').split('\n');
    if (lines.pop() !== '') throw new Error('OD-06 ledger has an incomplete write');
    const [header, ...events] = lines.map(line => JSON.parse(line));
    if (header?.grantId !== id || header.issuedAt !== grant.issuedAt ||
        header.expiresAt !== grant.expiresAt || header.model !== grant.model ||
        header.corpusSha256 !== grant.corpusSha256 || header.maxRequests !== grant.maxRequests ||
        header.budgetMicroUsd !== grant.budgetMicroUsd || header.concurrency !== grant.concurrency) {
      throw new Error('OD-06 ledger belongs to different authority');
    }
    let stopped = false;
    let reserved = 0;
    const pending = new Set();
    for (const event of events) {
      if (event.type === 'reserve' && !stopped && event.sequence === reserved + 1) pending.add(++reserved);
      else if (event.type === 'settle' && pending.delete(event.sequence)) continue;
      else if (event.type === 'stop') stopped = true;
      else throw new Error('OD-06 ledger has invalid events');
    }
    if (stopped || pending.size !== 0) throw new Error('OD-06 ledger is stopped or has pending charges');
    ledger = openSync(ledgerPath, 'a');

    function record(event) {
      if (ledger === undefined) throw new Error('OD-06 ledger is closed');
      try {
        appendFileSync(ledger, JSON.stringify(event) + '\n', 'utf8');
        fsyncSync(ledger);
      } catch {
        // Keep the lock if durable state could not be established. A crash
        // or uncertain storage state requires operator reconciliation.
        stopped = true;
        releaseLock = false;
        throw new Error('OD-06 ledger write failed; operator reconciliation required');
      }
    }
    let releaseLock = true;
    function check() {
      if (stopped || ledger === undefined || clock() >= Date.parse(grant.expiresAt) || clock() < Date.parse(grant.issuedAt)) {
        throw new Error('OD-06 ledger is stopped, closed, or the authorization window is inactive');
      }
    }
    return {
      check,
      reserve() {
        check();
        if (reserved >= grant.maxRequests || (reserved + 1) * reservationMicroUsd > grant.budgetMicroUsd ||
            pending.size >= grant.concurrency) throw new Error('OD-06 authorization ceiling reached');
        const sequence = reserved + 1;
        record({ type: 'reserve', sequence });
        reserved = sequence;
        pending.add(sequence);
        return sequence;
      },
      settle(sequence) {
        if (!pending.has(sequence)) throw new Error('OD-06 reservation is not pending');
        record({ type: 'settle', sequence });
        pending.delete(sequence);
      },
      stop() {
        if (!stopped) record({ type: 'stop' });
        stopped = true;
      },
      snapshot: () => ({ grantId: id, dispatchesReserved: reserved, aggregateReservedMicroUsd: reserved * reservationMicroUsd, stopped }),
      close() {
        if (ledger === undefined) return;
        closeSync(ledger);
        ledger = undefined;
        closeSync(lock);
        if (releaseLock) unlinkSync(lockPath);
      },
    };
  } catch (error) {
    if (ledger !== undefined) closeSync(ledger);
    closeSync(lock);
    unlinkSync(lockPath);
    throw error;
  }
}
