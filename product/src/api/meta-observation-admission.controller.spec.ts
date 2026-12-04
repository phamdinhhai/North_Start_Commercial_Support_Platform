import { describe, expect, it } from 'vitest';
import { MetaObservationAdmissionController } from './meta-observation-admission.controller';

const auth = { resolve: () => ({ workspaceId: 'workspace-a', userId: 'manager-a', role: 'manager' as const, isDemo: false }) };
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
      const controller = new MetaObservationAdmissionController(auth, observations as never, admissions as never);
      await expect(controller.observations({ authorization: 'operator' })).rejects.toMatchObject({ status: 422, response: { code: 'EVIDENCE_NOT_RELATED' } });
    } finally {
      for (const [key, value] of [['NS_J02_META_REVIEW_TOKEN', old], ['NS_J02_META_FORM_ID', oldForm], ['DEPLOYMENT_MODE', oldMode], ['NODE_ENV', oldNode]] as const) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  it('returns protected contact context only for the authenticated workspace', async () => {
    const old = { ...process.env };
    process.env.NS_J02_META_REVIEW_TOKEN = 'fixture-grant';
    process.env.DEPLOYMENT_MODE = 'test';
    process.env.NODE_ENV = 'test';
    try {
      const controller = new MetaObservationAdmissionController(auth, observations as never, admissions as never);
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

