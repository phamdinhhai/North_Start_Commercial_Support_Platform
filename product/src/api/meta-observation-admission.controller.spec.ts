import { describe, expect, it } from 'vitest';
import { MetaObservationAdmissionController } from './meta-observation-admission.controller';

const auth = { resolve: () => ({ workspaceId: 'workspace-a', userId: 'manager-a', role: 'manager' as const, isDemo: false }) };
import { PilotDomainError } from '../ports/pilot-loop.types';

const allowLead = { view: async () => undefined };
const observations = {
  listMetaLeadQualifications: async () => ({ workspaceId: 'workspace-b', items: [], completeness: 'UNKNOWN' as const }),
  resolveMetaLeadSyntheticContact: async () => ({ kind: 'email' as const, value: 'fixture@example.invalid', provenance: { workspaceId: 'workspace-a', nativeObservationId: 'native', receiptId: '00000000-0000-4000-8000-000000000001' } }),
};
const admissions = { admit: async () => { throw new Error('not used'); }, find: async () => ({ receiptId: '00000000-0000-4000-8000-000000000001' }), hasLeadAdmission: async () => true };

describe('Meta observation review workspace authority', () => {
  it('rejects a provider grant whose workspace differs from the operator workspace', async () => {
    const old = process.env.NS_J02_META_REVIEW_TOKEN;
    const oldMode = process.env.DEPLOYMENT_MODE;
    const oldNode = process.env.NODE_ENV;
    const oldForm = process.env.NS_J02_META_FORM_ID;
    process.env.NS_J02_META_REVIEW_TOKEN = 'fixture-grant';
    process.env.NS_J02_META_FORM_ID = '202';
    process.env.DEPLOYMENT_MODE = 'test';
    process.env.NODE_ENV = 'test';
    try {
      const controller = new MetaObservationAdmissionController(auth, observations as never, admissions as never, allowLead as never, {} as never);
      await expect(controller.observations({ authorization: 'operator' })).rejects.toMatchObject({ status: 422, response: { code: 'EVIDENCE_NOT_RELATED' } });
    } finally {
      for (const [key, value] of [['NS_J02_META_REVIEW_TOKEN', old], ['NS_J02_META_FORM_ID', oldForm], ['DEPLOYMENT_MODE', oldMode], ['NODE_ENV', oldNode]] as const) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  it('denies a same-workspace Sales actor without Lead access before contact resolution', async () => {
    const old = { ...process.env };
    Object.assign(process.env, { NS_J02_META_REVIEW_TOKEN: 'fixture-grant', DEPLOYMENT_MODE: 'test', NODE_ENV: 'test' });
    let providerReads = 0;
    try {
      const sales = { resolve: () => ({ ...auth.resolve(), role: 'sales' as const }) };
      const controller = new MetaObservationAdmissionController(sales, {
        ...observations, resolveMetaLeadSyntheticContact: async () => {
          providerReads++;
          return observations.resolveMetaLeadSyntheticContact();
        },
      } as never, admissions as never, { view: async () => {
        throw new PilotDomainError('LEAD_ACCESS_DENIED', 403, 'forbidden');
      } } as never, {} as never);
      await expect(controller.contact({}, {
        formId: '202', nativeLeadId: '303', leadId: '00000000-0000-4000-8000-000000000002', receiptId: '00000000-0000-4000-8000-000000000001',
      })).rejects.toMatchObject({ status: 403, response: { code: 'LEAD_ACCESS_DENIED' } });
      expect(providerReads).toBe(0);
    } finally {
      for (const key of ['NS_J02_META_REVIEW_TOKEN', 'DEPLOYMENT_MODE', 'NODE_ENV']) {
        if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
      }
    }
  });

  it('resolves protected Sales context from the qualified admitted Handoff evidence only', async () => {
    const previous = { ...process.env };
    Object.assign(process.env, {
      NS_J02_META_REVIEW_TOKEN: 'fixture-grant', NS_J02_META_FORM_ID: '202', DEPLOYMENT_MODE: 'test', NODE_ENV: 'test',
    });
    const evidenceRef = '00000000-0000-4000-8000-000000000003';
    const leadId = '00000000-0000-4000-8000-000000000002';
    const actor = { ...auth.resolve(), role: 'sales' as const };
    const scoped = { resolve: () => actor };
    let ownerUserId = actor.userId;
    let providerReads = 0;
    let changeOwnerDuringRead = false;
    const controller = new MetaObservationAdmissionController(scoped, {
      ...observations, resolveMetaLeadSyntheticContact: async () => {
        providerReads++;
        if (changeOwnerDuringRead) ownerUserId = 'other-owner';
        return observations.resolveMetaLeadSyntheticContact();
      },
    } as never, {
      ...admissions, find: async () => ({ ...await admissions.find(), commercialEnvelopeId: evidenceRef, providerLeadId: '303' }),
    } as never, { view: async () => ({ ownerUserId, version: 3, handoff: { evidenceRefs: [{ envelopeId: evidenceRef }] } }) } as never,
    { latest: async () => ({ id: 'decision-a', decision: 'qualified', sourceEvidenceRef: evidenceRef, nativeObservationId: 'native',
      providerLeadId: '303', contactAvailable: true, contactValidity: 'valid', contactKind: 'email' }) } as never);
    try {
      await expect(controller.contact({}, { leadId, sourceEvidenceRef: evidenceRef })).resolves.toMatchObject({ kind: 'email', value: 'fixture@example.invalid' });
      await expect(controller.contact({}, { leadId, sourceEvidenceRef: leadId })).rejects.toMatchObject({ status: 422 });
      ownerUserId = 'other-owner';
      await expect(controller.contact({}, { leadId, sourceEvidenceRef: evidenceRef })).rejects.toMatchObject({ status: 403 });
      expect(providerReads).toBe(1);
      ownerUserId = actor.userId;
      changeOwnerDuringRead = true;
      await expect(controller.contact({}, { leadId, sourceEvidenceRef: evidenceRef })).rejects.toMatchObject({ status: 409 });
    } finally {
      for (const key of ['NS_J02_META_REVIEW_TOKEN', 'NS_J02_META_FORM_ID', 'DEPLOYMENT_MODE', 'NODE_ENV']) {
        if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
      }
    }
  });

  it('returns protected contact context only for the authenticated workspace', async () => {
    const old = { ...process.env };
    process.env.NS_J02_META_REVIEW_TOKEN = 'fixture-grant';
    process.env.DEPLOYMENT_MODE = 'test';
    process.env.NODE_ENV = 'test';
    try {
      const controller = new MetaObservationAdmissionController(auth, observations as never, admissions as never, allowLead as never, {} as never);
      await expect(controller.contact({ authorization: 'operator' }, {
        formId: '202', nativeLeadId: '303', leadId: '00000000-0000-4000-8000-000000000002', receiptId: '00000000-0000-4000-8000-000000000001',
      })).resolves.toMatchObject({ kind: 'email', value: 'fixture@example.invalid', provenance: { workspaceId: 'workspace-a' } });
    } finally {
      for (const key of ['NS_J02_META_REVIEW_TOKEN', 'DEPLOYMENT_MODE', 'NODE_ENV']) {
        if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
      }
    }
  });
});

