import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring, type ContentDigester } from '../../ports/content-digester';
import type { SourceObservation } from '../../ports/source-observation';
import { Migrator, loadMigrations } from '../postgres/migrator';
import { PostgresService } from '../postgres/postgres.service';
import { PgAttentionStore } from './pg-attention.store';
import {
  createAttentionReceiptIntakeObserver,
  type SourceReceiptIntakeObserver,
} from './attention-receipt-intake-observer';

const LIMITS = {
  connectionTimeoutMillis: 5_000,
  query_timeout: 12_000,
  options: '-c statement_timeout=10000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=15000',
};

export interface AttentionWiringHarness {
  readonly db: PostgresService;
  readonly attentionStore: PgAttentionStore;
  readonly wsId: string;
  readonly adminCtx: AuthContext;
  readonly digester: ContentDigester;
  makeEnabledObserver(): SourceReceiptIntakeObserver;
  teardown(): Promise<void>;
}

export async function createAttentionWiringHarness(databaseUrl: string): Promise<AttentionWiringHarness> {
  const dbName = `att_wire_${randomUUID().replace(/-/g, '')}`;
  const baseUrl = new URL(databaseUrl);
  const targetUrl = (name: string) => {
    const u = new URL(baseUrl.toString());
    u.pathname = `/${name}`;
    return u.toString();
  };

  const admin = new Client({ connectionString: targetUrl('postgres'), ...LIMITS });
  let created = false;
  let db: PostgresService | undefined;

  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  created = true;
  db = new PostgresService({ connectionString: targetUrl(dbName), max: 6, ...LIMITS });
  await new Migrator(db, loadMigrations()).up();

  const wsId = `ws-wire-${randomUUID().slice(0, 8)}`;
  await db.query('INSERT INTO workspace(id, name) VALUES ($1,$2)', [wsId, 'Wire WS']);
  const adminCtx: AuthContext = { workspaceId: wsId, userId: 'u-admin', role: 'admin', isDemo: false };

  const kr = new InMemoryWorkspaceKeyring();
  kr.rotate(wsId, 'wire-k1', Buffer.alloc(32, 5));
  const digester = createHmacContentDigester(kr);
  const attentionStore = new PgAttentionStore(db);

  return {
    db,
    attentionStore,
    wsId,
    adminCtx,
    digester,
    makeEnabledObserver: () =>
      createAttentionReceiptIntakeObserver({
        enabled: true,
        attentionStore,
        digester: () => digester,
      })!,
    teardown: async () => {
      const res = await Promise.allSettled([
        db?.onModuleDestroy(),
        created ? admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`) : Promise.resolve(),
      ]);
      res.push(...(await Promise.allSettled([admin.end()])));
      const errs = res.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
      if (errs.length) throw new AggregateError(errs, 'Attention wiring PG integration cleanup failed');
    },
  };
}

export function makeWireObservation(overrides: {
  receiptId?: string;
  provider?: 'pancake' | 'meta-page';
  route?: 'pancake-synthetic' | 'meta-page-synthetic';
  pageId?: string;
  system?: 'pancake' | 'meta' | null;
  conversationId?: string | null;
  messageId?: string | null;
  eventId?: string | null;
  revision?: string | null;
  occurredAt?: string | null;
  lifecycle?: 'upsert-observed' | 'deletion-labelled';
  speaker?: 'customer' | 'staff' | 'unknown';
  original?: Record<string, unknown>;
} = {}): SourceObservation {
  const provider = overrides.provider ?? 'pancake';
  const route = overrides.route ?? (provider === 'pancake' ? 'pancake-synthetic' : 'meta-page-synthetic');
  const pageId = overrides.pageId ?? 'page-w1';
  return {
    schemaVersion: 1,
    provider,
    route,
    accountId: pageId,
    synthetic: true,
    sourceAuthority: 'synthetic_fixture',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    receiptId: overrides.receiptId ?? randomUUID(),
    native: {
      system: overrides.system !== undefined ? overrides.system : 'pancake',
      pageId,
      conversationId: overrides.conversationId !== undefined ? overrides.conversationId : 'conv-w1',
      messageId: overrides.messageId !== undefined ? overrides.messageId : randomUUID(),
      eventId: overrides.eventId ?? null,
      revision: overrides.revision ?? null,
    },
    observedAt: '2026-11-28T10:00:00.000Z',
    occurredAt: overrides.occurredAt !== undefined ? overrides.occurredAt : '2026-11-28T10:00:00.000Z',
    lifecycle: overrides.lifecycle ?? 'upsert-observed',
    displayName: 'Wire Customer',
    rawPayload: {
      utterance: 'WIRE_CONFIDENTIAL_UTTERANCE_NEVER_AUDIT',
      speaker: overrides.speaker ?? 'customer',
      original: overrides.original ?? {},
    },
  };
}
