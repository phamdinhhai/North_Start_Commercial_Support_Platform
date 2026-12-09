import { describe, expect, it, vi } from 'vitest';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import { PgQualificationStore } from './pg-qualification.store';
import type { QualificationInput } from '../../ports/qualification';

const WORKSPACE = 'ws-j02';
const LEAD = '11111111-1111-4111-8111-111111111111';
const ACTOR = 'marketing-operator';
const LEAD_ENVELOPE = '22222222-2222-4222-8222-222222222222';
const ADMITTED_ENVELOPE = '33333333-3333-4333-8333-333333333333';
const FOREIGN_ENVELOPE = '44444444-4444-4444-8444-444444444444';

function makeStore(handler: (sql: string, params?: unknown[]) => { rows: unknown[]; rowCount?: number }) {
  const keyring = new InMemoryWorkspaceKeyring();
  keyring.rotate(WORKSPACE, 'k1', new Uint8Array(32).fill(9));
  const tx = { query: vi.fn(async (sql: string, params?: unknown[]) => handler(sql, params)) };
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => handler(sql, params)),
    withTransaction: vi.fn(async <T>(fn: (executor: typeof tx) => Promise<T>) => fn(tx)),
  };
  return { store: new PgQualificationStore(db as never, createHmacContentDigester(keyring)), tx, keyring };
}

function baseInput(patch: Partial<QualificationInput> = {}): QualificationInput {
  return {
    nativeObservationId: 'native-obs-1',
    providerLeadId: '901',
    sourceEvidenceRef: ADMITTED_ENVELOPE,
    contactKind: 'email',
    contactValue: 'parent@fixture.invalid',
    contactValidity: 'valid',
    requirements: 'Grade 6 English',
    decision: 'qualified',
    expectedLeadVersion: 1,
    idempotencyKey: 'qual-key-1',
    ...patch,
  };
}

describe('PgQualificationStore evidence authority and idempotency checks', () => {
  it('binds admitted qualification strictly to exact commercial_envelope_id and workspace-scoped receipt', async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const { store } = makeStore((sql, params) => {
      queries.push({ sql, params });
      if (sql.includes('FROM lead WHERE')) return { rows: [{ version: 1, source_envelope_id: LEAD_ENVELOPE }] };
      if (sql.includes('FROM pilot_meta_observation_admission')) {
        expect(sql).toContain('a.commercial_envelope_id=$3');
        expect(sql).toContain('JOIN integration_enrollment e ON e.id=r.enrollment_id');
        expect(sql).toContain("e.scope->>'workspaceId'=$1");
        return { rows: [{ native_observation_id: 'native-obs-1', provider_lead_id: '901', commercial_envelope_id: ADMITTED_ENVELOPE }] };
      }
      if (sql.includes('FROM pilot_lead_qualification WHERE')) return { rows: [] };
      if (sql.includes('INSERT INTO pilot_lead_qualification')) {
        expect(params?.[6]).toBe(ADMITTED_ENVELOPE);
        return {
          rows: [{
            id: 'qual-1', lead_id: LEAD, workspace_id: WORKSPACE, actor: ACTOR,
            native_observation_id: 'native-obs-1', provider_lead_id: '901', source_evidence_ref: ADMITTED_ENVELOPE,
            contact_kind: 'email', contact_available: true, contact_value_digest: params?.[9],
            contact_validity: 'valid', requirements_digest: params?.[11], decision: 'qualified',
            expected_lead_version: 1, idempotency_key: 'qual-key-1', recorded_at: new Date(0).toISOString(),
          }],
        };
      }
      return { rows: [] };
    });

    const record = await store.record(WORKSPACE, LEAD, ACTOR, baseInput());
    expect(record.sourceEvidenceRef).toBe(ADMITTED_ENVELOPE);
    expect(queries.some(q => q.sql.includes('FROM audit_record a'))).toBe(false);
  });

  it('rejects mismatched sourceEvidenceRef instead of silently substituting the admitted commercial_envelope_id', async () => {
    const { store } = makeStore(sql => {
      if (sql.includes('FROM lead WHERE')) return { rows: [{ version: 1, source_envelope_id: LEAD_ENVELOPE }] };
      if (sql.includes('FROM pilot_meta_observation_admission')) return { rows: [] };
      return { rows: [] };
    });

    await expect(store.record(WORKSPACE, LEAD, ACTOR, baseInput({ sourceEvidenceRef: FOREIGN_ENVELOPE })))
      .rejects.toMatchObject({ code: 'EVIDENCE_NOT_RELATED', status: 422 });
  });

  it('requires workspace-bound enrollment receipt on the non-admitted observation path', async () => {
    const { store } = makeStore(sql => {
      if (sql.includes('FROM lead WHERE')) return { rows: [{ version: 1, source_envelope_id: LEAD_ENVELOPE }] };
      if (sql.includes('FROM pilot_meta_observation_admission')) return { rows: [] };
      if (sql.includes('FROM audit_record a')) {
        expect(sql).toContain('JOIN integration_enrollment e ON e.id=r.enrollment_id');
        expect(sql).toContain("e.scope->>'workspaceId'=$1");
        return { rows: [{ count: 0 }] };
      }
      return { rows: [] };
    });

    await expect(store.record(WORKSPACE, LEAD, ACTOR, baseInput({ sourceEvidenceRef: LEAD_ENVELOPE })))
      .rejects.toMatchObject({ code: 'EVIDENCE_NOT_FOUND', status: 422 });
  });

  it('replays identical idempotent payload and rejects conflicting payload reuse with 409 IDEMPOTENCY_CONFLICT', async () => {
    let savedRow: Record<string, unknown> | undefined;
    const { store } = makeStore((sql, params) => {
      if (sql.includes('FROM lead WHERE')) return { rows: [{ version: 1, source_envelope_id: LEAD_ENVELOPE }] };
      if (sql.includes('FROM pilot_meta_observation_admission')) {
        return { rows: [{ native_observation_id: 'native-obs-1', provider_lead_id: '901', commercial_envelope_id: ADMITTED_ENVELOPE }] };
      }
      if (sql.includes('FROM pilot_lead_qualification WHERE')) return { rows: savedRow ? [savedRow] : [] };
      if (sql.includes('INSERT INTO pilot_lead_qualification')) {
        savedRow = {
          id: 'qual-1', lead_id: LEAD, workspace_id: WORKSPACE, actor: ACTOR,
          native_observation_id: params?.[4], provider_lead_id: params?.[5], source_evidence_ref: params?.[6],
          contact_kind: params?.[7], contact_available: params?.[8], contact_value_digest: params?.[9],
          contact_validity: params?.[10], requirements_digest: params?.[11], decision: params?.[12],
          expected_lead_version: params?.[13], idempotency_key: params?.[14], recorded_at: new Date(0).toISOString(),
        };
        return { rows: [savedRow] };
      }
      return { rows: [] };
    });

    const first = await store.record(WORKSPACE, LEAD, ACTOR, baseInput());
    const replay = await store.record(WORKSPACE, LEAD, ACTOR, baseInput());
    expect(replay).toEqual(first);

    await expect(store.record(WORKSPACE, LEAD, ACTOR, baseInput({ decision: 'rejected' })))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });
    await expect(store.record(WORKSPACE, LEAD, ACTOR, baseInput({ contactValue: 'other@fixture.invalid' })))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', status: 409 });
  });
});
