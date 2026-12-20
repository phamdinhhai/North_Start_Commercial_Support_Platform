import { describe, expect, it } from 'vitest';
import {
  B2B_CONSULTATIVE_STARTER_KIT,
  EDUCATION_SASHI_STARTER_KIT,
  GENERAL_SALES_STARTER_KIT,
  RETAIL_B2C_STARTER_KIT,
  STARTER_KIT_B2B_CONSULTATIVE_KEY,
  STARTER_KIT_EDUCATION_SASHI_KEY,
  STARTER_KIT_GENERAL_SALES_KEY,
  STARTER_KIT_RETAIL_B2C_KEY,
  createDefaultWorkspaceProfile,
  getStarterKit,
  listStarterKits,
  materializeStarterKitProfile,
} from './starter-kits';

describe('CRM Domain — Wave 7 Layer 3 Versioned Starter Kits', () => {
  it('lists all 4 versioned Starter Kits and looks up by key cleanly', () => {
    const kits = listStarterKits();
    expect(kits.map((k) => k.key)).toEqual([
      STARTER_KIT_GENERAL_SALES_KEY,
      STARTER_KIT_EDUCATION_SASHI_KEY,
      STARTER_KIT_B2B_CONSULTATIVE_KEY,
      STARTER_KIT_RETAIL_B2C_KEY,
    ]);
    expect(getStarterKit(STARTER_KIT_GENERAL_SALES_KEY)).toBe(GENERAL_SALES_STARTER_KIT);
    expect(getStarterKit(STARTER_KIT_EDUCATION_SASHI_KEY)).toBe(EDUCATION_SASHI_STARTER_KIT);
    expect(getStarterKit(STARTER_KIT_B2B_CONSULTATIVE_KEY)).toBe(B2B_CONSULTATIVE_STARTER_KIT);
    expect(getStarterKit(STARTER_KIT_RETAIL_B2C_KEY)).toBe(RETAIL_B2C_STARTER_KIT);
    expect(getStarterKit('nonexistent_kit')).toBeNull();
  });

  it('defines general_sales_default with 5 human-readable stages, NO levelCode, light fields, and standard cockpit', () => {
    const kit = GENERAL_SALES_STARTER_KIT;
    expect(kit.layoutPreset).toBe('standard_cockpit');
    expect(kit.branchesEnabled).toBe(false);
    expect(kit.customFields.map((f) => f.key)).toEqual(['expected_budget', 'decision_timeline']);
    expect(kit.customFields.every((f) => f.required === false)).toBe(true);

    const stages = kit.pipelines[0].stages;
    expect(stages.map((s) => s.key)).toEqual([
      'new_inquiry',
      'qualified',
      'proposal_sent',
      'won_claimed',
      'lost_closed',
    ]);
    expect(stages.every((s) => s.levelCode === null)).toBe(true);
    expect(stages[0].mandatoryFieldsOnExit).toEqual([]);
    expect(stages[3].isTerminal).toBe(true);
    expect(stages[4].isTerminal).toBe(true);
  });

  it('defines education_telesales_sashi with L0–L8 levels, delay/cancel reasons, contextual exit gates, courses & smart views', () => {
    const kit = EDUCATION_SASHI_STARTER_KIT;
    expect(kit.layoutPreset).toBe('telesales_high_velocity');
    expect(kit.branchesEnabled).toBe(true);
    expect(kit.starterCatalogItems.length).toBeGreaterThanOrEqual(4);
    expect(kit.recommendedSmartViews.length).toBeGreaterThanOrEqual(3);

    const stages = kit.pipelines[0].stages;
    expect(stages.map((s) => s.levelCode)).toEqual(['L0', 'L1', 'L2', 'L4', 'L6', 'L7', 'L8']);

    // Intake stages NEVER enforce mandatory exit fields
    const l0 = stages.find((s) => s.levelCode === 'L0');
    const l1 = stages.find((s) => s.levelCode === 'L1');
    expect(l0?.mandatoryFieldsOnExit).toEqual([]);
    expect(l1?.mandatoryFieldsOnExit).toEqual([]);

    // Contextual mandatory fields on downstream stages
    const l2 = stages.find((s) => s.levelCode === 'L2');
    const l4 = stages.find((s) => s.levelCode === 'L4');
    expect(l2?.mandatoryFieldsOnExit).toEqual(['current_level']);
    expect(l4?.mandatoryFieldsOnExit).toEqual(['target_course']);
    expect(l2?.rottingAfterDays).toBeGreaterThan(0);
    expect(l2?.subStatusReasons?.delay).toContain('Hẹn gọi lại sau');
    expect(l2?.subStatusReasons?.delay).toContain('Chờ hỏi phụ huynh');
    expect(l2?.subStatusReasons?.delay).toContain('Chưa đủ ngân sách');
    expect(l2?.subStatusReasons?.cancel).toContain('Sai số / Không nhu cầu');
  });

  it('defines b2b_consultative_sales with distinct B2B stages & standard fields via typed config only', () => {
    const kit = B2B_CONSULTATIVE_STARTER_KIT;
    expect(kit.layoutPreset).toBe('consultative_b2b');
    expect(kit.branchesEnabled).toBe(false);
    expect(kit.customFields.map((f) => f.key)).toEqual([
      'company_size',
      'decision_maker_role',
      'implementation_quarter',
    ]);

    const stages = kit.pipelines[0].stages;
    expect(stages.map((s) => s.key)).toEqual([
      'discovery',
      'solution_design',
      'proposal_review',
      'negotiation',
      'closed_won_claimed',
      'closed_lost',
    ]);
    expect(stages.every((s) => s.levelCode === null)).toBe(true);
    expect(stages[0].mandatoryFieldsOnExit).toEqual([]);
    expect(stages.find((s) => s.key === 'proposal_review')?.mandatoryFieldsOnExit).toEqual([
      'decision_maker_role',
      'implementation_quarter',
    ]);
    expect(stages.find((s) => s.key === 'negotiation')?.mandatoryFieldsOnExit).toEqual([
      'implementation_quarter',
    ]);
  });

  it('materializes a workspace profile from a Starter Kit cleanly and rejects unknown keys', () => {
    const profile = materializeStarterKitProfile('ws-b2b-01', STARTER_KIT_B2B_CONSULTATIVE_KEY, {
      configVersion: 3,
      operatingMode: 'native_crm',
      updatedBy: 'admin-1',
      updatedAt: '2026-06-01T00:00:00.000Z',
    });
    expect(profile).not.toBeNull();
    expect(profile?.workspaceId).toBe('ws-b2b-01');
    expect(profile?.starterKitKey).toBe(STARTER_KIT_B2B_CONSULTATIVE_KEY);
    expect(profile?.configVersion).toBe(3);
    expect(profile?.layoutPreset).toBe('consultative_b2b');
    expect(profile?.isDefault).toBe(false);
    expect(profile?.pipelines[0].id).toBe('b2b-consultative-default');

    expect(materializeStarterKitProfile('ws-1', 'unknown-kit')).toBeNull();
  });

  it('creates industry-neutral general_sales_default via createDefaultWorkspaceProfile (§9.4 / CAP-W7-03)', () => {
    const profile = createDefaultWorkspaceProfile('ws-default-01');
    expect(profile.workspaceId).toBe('ws-default-01');
    expect(profile.profileKey).toBe(STARTER_KIT_GENERAL_SALES_KEY);
    expect(profile.starterKitKey).toBe(STARTER_KIT_GENERAL_SALES_KEY);
    expect(profile.operatingMode).toBe('native_crm');
    expect(profile.isDefault).toBe(true);
    expect(profile.branchesEnabled).toBe(false);
    expect(profile.pipelines[0]?.id).toBe('general-sales-default');
    expect(profile.pipelines[0]?.stages).toHaveLength(5);
    expect(profile.pipelines[0]?.stages.every((s) => s.levelCode === null)).toBe(true);
  });

  it('keeps all starter kit definitions frozen (immutable pure domain artifacts)', () => {
    for (const kit of listStarterKits()) {
      expect(Object.isFrozen(kit)).toBe(true);
      expect(Object.isFrozen(kit.customFields)).toBe(true);
      expect(Object.isFrozen(kit.pipelines)).toBe(true);
      expect(Object.isFrozen(kit.pipelines[0].stages)).toBe(true);
    }
  });
});
