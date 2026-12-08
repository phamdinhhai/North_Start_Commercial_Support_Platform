import { describe, expect, it } from 'vitest';
import { ManualAdapter } from '../../adapters/manual/manual-adapter';
import {
  STARTER_KIT_B2B_CONSULTATIVE_KEY,
  STARTER_KIT_EDUCATION_SASHI_KEY,
  STARTER_KIT_GENERAL_SALES_KEY,
} from '../../domain/crm/starter-kits';
import { AuditStore } from '../../infra/audit/audit-store';
import { InMemoryCrmOperationsStore } from '../../infra/crm/in-memory-crm-operations.store';
import { InMemoryNativeCrmStore } from '../../infra/crm/in-memory-native-crm.store';
import { InMemoryPilotStore } from '../../infra/pilot/in-memory-pilot.store';
import { RbacService } from '../../infra/rbac/rbac.service';
import type { AuthContext } from '../../ports/auth';
import type { IdentityGraphStore } from '../../ports/identity-graph';
import { PilotLoopService } from '../pilot/pilot-loop.service';
import { CrmOperationsService } from './crm-operations.service';
import { NativeCrmService } from './native-crm.service';

function makeHarness(workspaceId: string, identityGraphStore?: IdentityGraphStore | null) {
  const crmStore = new InMemoryNativeCrmStore();
  const opsStore = new InMemoryCrmOperationsStore();
  const pilotStore = new InMemoryPilotStore(new AuditStore());
  const pilotLoop = new PilotLoopService(pilotStore, new ManualAdapter(), false);
  const rbac = new RbacService();
  const nativeCrm = new NativeCrmService(
    crmStore,
    pilotLoop,
    rbac,
    () => ({ dataClassification: 'real' }),
    opsStore,
    () => new Date('2026-12-08T00:00:00.000Z'),
    identityGraphStore ?? null,
  );
  const ops = new CrmOperationsService(
    crmStore,
    opsStore,
    nativeCrm,
    pilotLoop,
    rbac,
    () => ({ dataClassification: 'real' }),
    () => new Date('2026-12-08T00:00:00.000Z'),
  );
  const admin: AuthContext = { workspaceId, userId: 'u-admin', role: 'admin', isDemo: false };
  const sales: AuthContext = { workspaceId, userId: 'u-sales', role: 'sales', isDemo: false };
  return { nativeCrm, ops, admin, sales };
}

describe('Multi-Business-Model CRM Flexibility & Authoritative mandatoryContext (§9 / §12)', () => {
  const MODELS = [
    {
      kitKey: STARTER_KIT_GENERAL_SALES_KEY,
      ws: 'ws-model-general',
      nextStage: 'qualified',
      wonStage: 'won_claimed',
      expectedLayout: 'standard_cockpit',
    },
    {
      kitKey: STARTER_KIT_EDUCATION_SASHI_KEY,
      ws: 'ws-model-education',
      nextStage: 'l1_contacted',
      wonStage: 'l8_completed_won',
      expectedLayout: 'telesales_high_velocity',
    },
    {
      kitKey: STARTER_KIT_B2B_CONSULTATIVE_KEY,
      ws: 'ws-model-b2b',
      nextStage: 'solution_design',
      wonStage: 'closed_won_claimed',
      expectedLayout: 'consultative_b2b',
    },
  ] as const;

  for (const model of MODELS) {
    it(`supports ${model.kitKey} end-to-end: starter kit, intake/stage_exit/outcome mandatoryContext, archive/restore preserving prior data, stale revision rejection, and Sales RBAC`, async () => {
      const { nativeCrm, ops, admin, sales } = makeHarness(model.ws);

      // 1. Apply Starter Kit
      const applied = await ops.applyStarterKit(admin, {
        starterKitKey: model.kitKey,
        seedCatalog: true,
        seedSmartViews: true,
      });
      expect(applied.profile.starterKitKey).toBe(model.kitKey);
      expect(applied.profile.layoutPreset).toBe(model.expectedLayout);
      expect(applied.profile.configVersion).toBe(2);

      // 2. Ordinary Sales user is completely free from admin config (403 on all admin mutations)
      await expect(ops.applyStarterKit(sales, { starterKitKey: model.kitKey })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
      });
      await expect(
        nativeCrm.saveProfile(sales, {
          displayName: 'Sales Tamper',
          operatingMode: 'native_crm',
          pipelines: applied.profile.pipelines,
          customFields: applied.profile.customFields,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      // Sales CAN create personal Layer-5 Smart View without admin approval
      const personalView = await ops.createSmartView(sales, {
        scope: 'personal',
        entityKind: 'deal',
        name: 'My Follow-ups',
        filters: {},
        displayPrefs: {},
      });
      expect(personalView.view.scope).toBe('personal');

      // 3. Configure authoritative mandatoryContext fields (intake, stage_exit, outcome)
      const v3 = await ops.saveGovernedProfile(admin, {
        profileKey: applied.profile.profileKey,
        displayName: `${applied.profile.displayName} Configured`,
        operatingMode: 'native_crm',
        pipelines: applied.profile.pipelines,
        expectedConfigVersion: 2,
        customFields: [
          ...applied.profile.customFields,
          { key: 'acq_tag', label: 'Acquisition Tag', type: 'text', required: true, mandatoryContext: 'intake' },
          { key: 'qual_score', label: 'Qualification Score', type: 'number', required: false, mandatoryContext: 'stage_exit' },
          { key: 'outcome_code', label: 'Outcome Code', type: 'text', required: false, mandatoryContext: 'outcome' },
        ],
      });
      expect(v3.profile.configVersion).toBe(3);

      // 4. Stale config revision rejected with 409 CONFIG_VERSION_CONFLICT
      await expect(
        ops.saveGovernedProfile(admin, {
          profileKey: v3.profile.profileKey,
          displayName: 'Stale Save Attempt',
          operatingMode: 'native_crm',
          pipelines: v3.profile.pipelines,
          customFields: v3.profile.customFields,
          expectedConfigVersion: 2,
        }),
      ).rejects.toMatchObject({ code: 'CONFIG_VERSION_CONFLICT', status: 409 });

      // 5. 'intake' mandatoryContext enforced in intakeLead
      await expect(
        nativeCrm.intakeLead(sales, {
          intakeMode: 'manual_capture',
          displayName: 'Missing Intake Lead',
          utterance: 'Hello',
          sourceChannel: 'website',
          customFieldValues: {},
          createDeal: true,
        }),
      ).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

      const intakeOk = await nativeCrm.intakeLead(sales, {
        intakeMode: 'manual_capture',
        displayName: 'Qualified Prospect',
        utterance: 'Interested in package',
        sourceChannel: 'website',
        customFieldValues: { acq_tag: 'CAMPAIGN-2026' },
        createDeal: true,
      });
      expect(intakeOk.dealId).toBeTruthy();

      // 6. 'stage_exit' mandatoryContext enforced in moveDealStage -> 400 MANDATORY_FIELD_MISSING
      await expect(
        nativeCrm.moveDealStage(sales, intakeOk.dealId!, {
          stageKey: model.nextStage,
          reason: 'Moving without qual_score',
        }),
      ).rejects.toMatchObject({
        code: 'MANDATORY_FIELD_MISSING',
        status: 400,
        details: expect.objectContaining({ missingFieldKeys: ['qual_score'], mandatoryContext: 'stage_exit' }),
      });

      // Providing qual_score = 0 (numeric zero preserved as populated!) passes stage_exit
      const movedNext = await nativeCrm.moveDealStage(sales, intakeOk.dealId!, {
        stageKey: model.nextStage,
        reason: 'Score recorded honestly as zero',
        customFieldUpdates: { qual_score: 0 },
      });
      expect(movedNext.deal.stageKey).toBe(model.nextStage);
      expect(movedNext.deal.customFieldValues.qual_score).toBe(0);

      // 7. 'outcome' mandatoryContext enforced when moving to Won/Lost stage -> 400 MANDATORY_FIELD_MISSING
      await expect(
        nativeCrm.moveDealStage(sales, intakeOk.dealId!, {
          stageKey: model.wonStage,
          reason: 'Trying to close without outcome_code',
          unknownExceptions: { company_size: 'Not disclosed yet' },
        }),
      ).rejects.toMatchObject({
        code: 'MANDATORY_FIELD_MISSING',
        status: 400,
        details: expect.objectContaining({ missingFieldKeys: ['outcome_code'], mandatoryContext: 'outcome' }),
      });

      // 8. Archive (deprecated: true) outcome_code & qual_score -> exempts future mandatory enforcement
      //    while preserving ALL previously stored values on existing deals/leads untouched!
      const v4 = await ops.saveGovernedProfile(admin, {
        profileKey: v3.profile.profileKey,
        displayName: v3.profile.displayName,
        operatingMode: 'native_crm',
        pipelines: v3.profile.pipelines,
        expectedConfigVersion: 3,
        customFields: v3.profile.customFields.map((f) =>
          f.key === 'outcome_code' || f.key === 'qual_score' ? { ...f, deprecated: true } : f,
        ),
      });
      expect(v4.profile.configVersion).toBe(4);

      const movedWonAfterArchive = await nativeCrm.moveDealStage(sales, intakeOk.dealId!, {
        stageKey: model.wonStage,
        reason: 'Archived outcome_code no longer blocks closing',
        unknownExceptions: { company_size: 'Not disclosed yet' },
      });
      expect(movedWonAfterArchive.deal.stageKey).toBe(model.wonStage);
      // Prior stored values preserved untouched on existing deal & lead!
      expect(movedWonAfterArchive.deal.customFieldValues).toMatchObject({
        acq_tag: 'CAMPAIGN-2026',
        qual_score: 0,
      });
      const leadCtx = await nativeCrm.getLeadContext(sales, intakeOk.leadId);
      expect(leadCtx.extension?.customFieldValues).toMatchObject({ acq_tag: 'CAMPAIGN-2026' });

      // 9. Restore outcome_code (deprecated: false) -> re-enables enforcement on subsequent deals
      await ops.saveGovernedProfile(admin, {
        profileKey: v4.profile.profileKey,
        displayName: v4.profile.displayName,
        operatingMode: 'native_crm',
        pipelines: v4.profile.pipelines,
        expectedConfigVersion: 4,
        customFields: v4.profile.customFields.map((f) =>
          f.key === 'outcome_code' ? { ...f, deprecated: false } : f,
        ),
      });
      const second = await nativeCrm.intakeLead(sales, {
        intakeMode: 'manual_capture',
        displayName: 'Second Deal',
        utterance: 'Ready to buy',
        sourceChannel: 'website',
        customFieldValues: { acq_tag: 'CAMPAIGN-2026' },
        createDeal: true,
      });
      await expect(
        nativeCrm.moveDealStage(sales, second.dealId!, {
          stageKey: model.wonStage,
          reason: 'Should fail after outcome_code restored',
        }),
      ).rejects.toMatchObject({
        code: 'MANDATORY_FIELD_MISSING',
        status: 400,
        details: expect.objectContaining({ missingFieldKeys: ['outcome_code'], mandatoryContext: 'outcome' }),
      });
    });
  }

  it('surfaces inspectable diagnostics & deferred_error status when identity candidate persistence fails (§12 / GR02-F08)', async () => {
    const failingIdentityStore = {
      recordCandidate: async () => {
        throw new Error('PG_CONNECTION_TIMEOUT');
      },
    } as unknown as IdentityGraphStore;

    const { nativeCrm, sales } = makeHarness('ws-id-diag', failingIdentityStore);
    const first = await nativeCrm.intakeLead(sales, {
      intakeMode: 'manual_capture',
      displayName: 'Lead One',
      utterance: 'First inquiry',
      sourceChannel: 'website',
      phone: '0901234567',
    });
    expect(first.identityCandidateStatus).toBe('none');
    expect(first.candidatePersistenceFailures).toBe(0);

    // Duplicate phone triggers candidate observation; failing store must NOT block intake,
    // and MUST surface deferred_error + inspectable diagnostic!
    const duplicate = await nativeCrm.intakeLead(sales, {
      intakeMode: 'manual_capture',
      displayName: 'Lead Two (Duplicate Phone)',
      utterance: 'Second inquiry same phone',
      sourceChannel: 'pancake',
      phone: '0901234567',
    });
    expect(duplicate.duplicateCandidates).toHaveLength(1);
    expect(duplicate.identityCandidateStatus).toBe('deferred_error');
    expect(duplicate.candidatePersistenceFailures).toBe(1);
    const diags = nativeCrm.getCandidatePersistenceDiagnostics();
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      workspaceId: 'ws-id-diag',
      leadId: duplicate.leadId,
      matchedEntityType: 'lead',
      matchedEntityId: first.leadId,
      matchKind: 'phone',
      errorName: 'Error',
    });
  });
});
