import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryNativeCrmStore } from '../../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { NativeCrmService } from './native-crm.service';

const WS_A = 'ws-crm-typed-fields';
const adminA: AuthContext = { workspaceId: WS_A, userId: 'u-admin-a', role: 'admin', isDemo: false };
const salesA1: AuthContext = { workspaceId: WS_A, userId: 'u-sales-a1', role: 'sales', isDemo: false };

function makeHarness() {
  const crmStore = new InMemoryNativeCrmStore();
  const pilotStore = new InMemoryPilotStore(new AuditStore());
  const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
  const rbac = new RbacService();
  const service = new NativeCrmService(crmStore, pilotLoop, rbac, () => ({ dataClassification: 'real' }));
  return { service };
}

describe('NativeCrmService — Contextual mandatory fields (§9.2) & Typed field honesty (§9.3)', () => {
  it('enforces intake mandatoryContext only at intake and preserves boolean false & numeric 0 without fabricating UNKNOWN', async () => {
    const { service } = makeHarness();
    const base = await service.getProfile(adminA);

    await service.saveProfile(adminA, {
      displayName: 'Typed Honesty Workspace',
      operatingMode: 'native_crm',
      pipelines: base.pipelines,
      customFields: [
        { key: 'intake_source_code', label: 'Source Code', type: 'text', required: true, mandatoryContext: 'intake' },
        { key: 'stage_exit_note', label: 'Stage Exit Note', type: 'text', required: true, mandatoryContext: 'stage_exit' },
        { key: 'has_prior_trial', label: 'Has Prior Trial', type: 'boolean', required: false, mandatoryContext: 'none' },
        { key: 'prior_trial_unknown', label: 'Prior Trial Unknown', type: 'boolean', required: false, mandatoryContext: 'none' },
        { key: 'seat_count', label: 'Seat Count', type: 'number', required: false, mandatoryContext: 'none' },
      ],
    });

    // Missing intake-mandatory field is rejected (400), while stage_exit field is NOT required at intake
    await expect(
      service.intakeLead(salesA1, {
        intakeMode: 'manual_capture',
        displayName: 'Missing Intake Field',
        utterance: 'Need quote',
        sourceChannel: 'website',
        customFieldValues: {},
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    // Providing intake field + boolean false + numeric 0 + absent boolean "" succeeds cleanly
    const created = await service.intakeLead(salesA1, {
      intakeMode: 'manual_capture',
      displayName: 'Honest Typed Lead',
      utterance: 'Zero seats right now, never had trial',
      sourceChannel: 'website',
      customFieldValues: {
        intake_source_code: 'WEB-01',
        has_prior_trial: false,
        prior_trial_unknown: '',
        seat_count: 0,
      },
      createDeal: true,
    });
    const ctx = await service.getLeadContext(salesA1, created.leadId);
    expect(ctx.extension?.customFieldValues).toEqual({
      intake_source_code: 'WEB-01',
      has_prior_trial: false,
      seat_count: 0,
    });
    expect('prior_trial_unknown' in (ctx.extension?.customFieldValues ?? {})).toBe(false);
    expect(ctx.deals[0]?.customFieldValues).toEqual({
      intake_source_code: 'WEB-01',
      has_prior_trial: false,
      seat_count: 0,
    });
  });
});
