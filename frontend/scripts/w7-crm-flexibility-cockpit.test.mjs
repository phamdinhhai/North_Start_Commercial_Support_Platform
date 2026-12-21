import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (rel) => readFileSync(resolve(root, rel), 'utf8');

test('W7 LeadDetail mounts LeadCareCockpitBar and StageTransitionDialog enforces I-08 UNKNOWN + ADR-011 non-mutation', () => {
  const leadDetail = read('src/modules/crm/LeadDetail.tsx');
  const cockpit = read('src/modules/crm/LeadCareCockpitBar.tsx');
  const transition = read('src/modules/crm/StageTransitionDialog.tsx');

  assert.match(leadDetail, /LeadCareCockpitBar/);
  assert.match(cockpit, /StageTransitionDialog/);
  assert.match(cockpit, /ADR-011/);
  assert.match(cockpit, /LAYOUT_PRESET_LABELS/);
  assert.match(cockpit, /\/v1\/crm\/deals\/\$\{encodeURIComponent\(dealId\)\}\/history/);

  assert.match(transition, /ADR-011/);
  assert.match(transition, /MANDATORY_EXIT_FIELDS_MISSING/);
  assert.match(transition, /unknownExceptions/);
  assert.match(transition, /unknown-exception-toggle-/);
  assert.match(transition, /Chưa rõ \(UNKNOWN\)/);
  assert.match(transition, /I-08/);
});

test('W7 EducationPipelinePage reads resolveProfilePipelines, optional levelCode, subStatusCategory, rotting, ADR-008 forecast & bulk move', () => {
  const pipeline = read('src/modules/crm/EducationPipelinePage.tsx');
  const forecastBulk = read('src/modules/crm/PipelineForecastAndBulkBar.tsx');

  assert.match(pipeline, /resolveProfilePipelines/);
  assert.match(pipeline, /levelCode/);
  assert.match(pipeline, /subStatusCategory/);
  assert.match(pipeline, /rotting/);
  assert.match(pipeline, /PipelineForecastAndBulkBar/);
  assert.match(pipeline, /StageTransitionDialog/);
  assert.match(pipeline, /CreateDealDialog/);

  assert.match(forecastBulk, /ADR-008/);
  assert.match(forecastBulk, /Verified Revenue/);
  assert.match(forecastBulk, /\/v1\/crm\/bulk\/stage-move/);
  assert.match(forecastBulk, /bulk-stage-move-bar/);
});

test('W7 LeadList mounts SmartViewsBar (Layer 5 personal view) and controlled bulk distribution proposal disclosure', () => {
  const leadList = read('src/modules/crm/LeadList.tsx');
  const smartViews = read('src/modules/crm/SmartViewsBar.tsx');

  assert.match(leadList, /SmartViewsBar/);
  assert.match(leadList, /\/v1\/crm\/bulk\/distribution-proposals/);
  assert.match(leadList, /bulk-distribution-proposals-bar/);
  assert.match(leadList, /DIST-POL-04/);

  assert.match(smartViews, /\/v1\/crm\/smart-views/);
  assert.match(smartViews, /Layer 5/);
  assert.match(smartViews, /save-smart-view-btn/);
  assert.match(smartViews, /scope: canManage \? scope : 'personal'/);
});

test('W7 ReportsPage mounts CommercialFunnelReportsPanel with 4 perspectives, CSV export, ADR-008 banner, and aligned remainingStatus contract', () => {
  const reportsPage = read('src/modules/settings/ReportsPage.tsx');
  const funnel = read('src/modules/settings/CommercialFunnelReportsPanel.tsx');

  assert.match(reportsPage, /CommercialFunnelReportsPanel/);
  assert.match(funnel, /Funnel Conversion/);
  assert.match(funnel, /Funnel Status/);
  assert.match(funnel, /Status Occurrence/);
  assert.match(funnel, /Remaining Status/);
  assert.match(funnel, /format=csv/);
  assert.match(funnel, /ADR-008/);
  assert.match(funnel, /Verified Revenue/);
  assert.match(funnel, /remainingSummary\?\.stages/);
  assert.match(funnel, /weightedForecastMinorTotal/);
  assert.match(funnel, /stageLabel \?\? row\.label \?\? row\.stageKey/);
});

test('W7 CustomerDirectoryPage mounts RepeatEpisodeDialog with I-01/I-06/I-07 preservation notice & backend contract fields', () => {
  const directory = read('src/modules/crm/CustomerDirectoryPage.tsx');
  const repeatDialog = read('src/modules/crm/RepeatEpisodeDialog.tsx');

  assert.match(directory, /RepeatEpisodeDialog/);
  assert.match(directory, /repeat-episode-btn-/);
  assert.match(directory, /result\.newLeadId \?\? result\.leadId/);
  assert.match(directory, /result\.newDeal\?\.id/);
  assert.match(directory, /I-01\/I-06\/I-07/);

  assert.match(repeatDialog, /\/repeat-episode/);
  assert.match(repeatDialog, /I-01 Customer ≠ Lead/);
  assert.match(repeatDialog, /I-06 No Auto-Merge/);
  assert.match(repeatDialog, /I-07 Stable Lead ID/);
  assert.match(repeatDialog, /result\.newLeadId \?\? result\.leadId/);
});

test('W7 SettingsPage mounts CrmWorkspaceConfigPanel with progressive disclosure hiding admin config from sales', () => {
  const settings = read('src/modules/settings/SettingsPage.tsx');
  const configPanel = read('src/modules/settings/CrmWorkspaceConfigPanel.tsx');

  assert.match(settings, /CrmWorkspaceConfigPanel/);
  assert.match(configPanel, /role !== 'sales'/);
  assert.match(configPanel, /if \(!canView\) return null/);
  assert.match(configPanel, /\/v1\/crm\/starter-kits/);
  assert.match(configPanel, /\/v1\/crm\/starter-kits\/apply/);
  assert.match(configPanel, /\/v1\/crm\/branches/);
  assert.match(configPanel, /\/v1\/crm\/profile\/preview-impact/);
  assert.match(configPanel, /\/v1\/crm\/profile\/versions/);
  assert.match(configPanel, /safeToPublish/);
  assert.match(configPanel, /removedStagesWithActiveDeals/);
  assert.match(configPanel, /kit\.displayName \?\? kit\.name/);
});

test('W7 components have zero unconditional empty or loading role="status" regressions and stay under 500 lines', () => {
  const w7Files = [
    'src/api/crm-types.ts',
    'src/modules/crm/LeadCareCockpitBar.tsx',
    'src/modules/crm/PipelineForecastAndBulkBar.tsx',
    'src/modules/crm/StageTransitionDialog.tsx',
    'src/modules/crm/SmartViewsBar.tsx',
    'src/modules/crm/RepeatEpisodeDialog.tsx',
    'src/modules/crm/CreateDealDialog.tsx',
    'src/modules/crm/CustomerDirectoryPage.tsx',
    'src/modules/crm/EducationPipelinePage.tsx',
    'src/modules/crm/LeadList.tsx',
    'src/modules/settings/CommercialFunnelReportsPanel.tsx',
    'src/modules/settings/CrmConfigBusinessTier.tsx',
    'src/modules/settings/CrmCustomFieldsEditor.tsx',
    'src/modules/settings/CrmWorkspaceConfigPanel.tsx',
    'src/modules/settings/SettingsPage.tsx',
    'src/modules/settings/WorkspaceOnboardingCard.tsx',
    'src/modules/settings/WorkspaceMembersPanel.tsx',
    'src/modules/operations/DistributionCenterTab.tsx',
    'src/modules/operations/DistributionPolicyPanel.tsx',
  ];

  for (const rel of w7Files) {
    const content = read(rel);
    const lineCount = content.split(/\r?\n/).length;
    assert.ok(lineCount < 500, `${rel} has ${lineCount} lines (must be < 500)`);
    assert.doesNotMatch(content, /<div[^>]*role="status"/, `${rel} must not use <div role="status">`);
    assert.doesNotMatch(content, /loading\s*&&\s*<[^>]*role="status"/, `${rel} must not use role="status" for loading indicators`);
  }
});

test('W8-C-01 & W8-C-02: Structured Flexibility UI (custom fields + stage reorder/add/remove), dynamic LeadCreate, and ARIA fixes', () => {
  const businessTier = read('src/modules/settings/CrmConfigBusinessTier.tsx');
  const fieldsEditor = read('src/modules/settings/CrmCustomFieldsEditor.tsx');
  const configPanel = read('src/modules/settings/CrmWorkspaceConfigPanel.tsx');
  const leadCreate = read('src/modules/crm/LeadCreate.tsx');

  // Custom field add/edit/remove controls
  assert.match(businessTier, /CrmCustomFieldsEditor/);
  assert.match(fieldsEditor, /new-custom-field-key/);
  assert.match(fieldsEditor, /new-custom-field-label/);
  assert.match(fieldsEditor, /new-custom-field-type/);
  assert.match(fieldsEditor, /new-custom-field-required/);
  assert.match(fieldsEditor, /new-custom-field-options/);
  assert.match(fieldsEditor, /add-custom-field-btn/);
  assert.match(fieldsEditor, /remove-custom-field-/);

  // Pipeline stage add/remove/reorder controls wired into draftStages & preview-impact
  assert.match(businessTier, /move-stage-up-/);
  assert.match(businessTier, /move-stage-down-/);
  assert.match(businessTier, /remove-stage-/);
  assert.match(businessTier, /add-stage-btn/);
  assert.match(configPanel, /draftCustomFields/);
  assert.match(configPanel, /onAddStage=\{addStage\}/);
  assert.match(configPanel, /onRemoveStage=\{removeStage\}/);
  assert.match(configPanel, /onMoveStage=\{moveStage\}/);
  assert.match(configPanel, /onAddCustomField=\{addCustomField\}/);
  assert.match(configPanel, /onRemoveCustomField=\{removeCustomField\}/);

  // Dynamic LeadCreate custom fields from /v1/crm/profile with fallback & intact intake contract
  assert.match(leadCreate, /\/v1\/crm\/profile/);
  assert.match(leadCreate, /resolveProfileCustomFields/);
  assert.match(leadCreate, /DynamicCustomFieldInput/);
  assert.match(leadCreate, /dynamic-custom-fields-section/);
  assert.match(leadCreate, /customFieldValues/);
  assert.doesNotMatch(leadCreate, /edu-current-level/);

  // GR07-F03 ARIA fixes: proper Tabs primitives (no raw <div role="tablist"> + plain Button) and matched Label htmlFor -> id
  assert.doesNotMatch(configPanel, /<div[^>]*role="tablist"/);
  assert.doesNotMatch(leadCreate, /<div[^>]*role="tablist"/);
  assert.match(configPanel, /TabsList/);
  assert.match(configPanel, /TabsTrigger/);
  assert.match(configPanel, /TabsContent/);
  assert.match(leadCreate, /TabsList/);
  assert.match(leadCreate, /TabsTrigger/);
  assert.match(leadCreate, /TabsContent/);

  // Every <Label ...> in CrmConfigBusinessTier & CrmCustomFieldsEditor must declare htmlFor
  for (const [fileName, src] of [['CrmConfigBusinessTier.tsx', businessTier], ['CrmCustomFieldsEditor.tsx', fieldsEditor]]) {
    const labels = [...src.matchAll(/<Label\b([^>]*)>/g)];
    assert.ok(labels.length > 0, `${fileName} must contain Label elements`);
    for (const m of labels) {
      assert.match(m[1], /htmlFor=/, `${fileName} has <Label> missing htmlFor: ${m[0]}`);
    }
  }
});

test('W8-C2 §§8, 9, 10, 12: Field Archive/Restore, Contextual Mandatory + Typed Honesty, Guided Onboarding, Friendly Invite & 2-Tier Distribution Policy UI', async () => {
  const fieldsEditor = read('src/modules/settings/CrmCustomFieldsEditor.tsx');
  const configPanel = read('src/modules/settings/CrmWorkspaceConfigPanel.tsx');
  const leadCreate = read('src/modules/crm/LeadCreate.tsx');
  const crmTypes = read('src/api/crm-types.ts');
  const settings = read('src/modules/settings/SettingsPage.tsx');
  const onboarding = read('src/modules/settings/WorkspaceOnboardingCard.tsx');
  const members = read('src/modules/settings/WorkspaceMembersPanel.tsx');
  const distTab = read('src/modules/operations/DistributionCenterTab.tsx');
  const distPolicy = read('src/modules/operations/DistributionPolicyPanel.tsx');

  // §9.1 Non-destructive Archive / Restore for published custom fields
  assert.match(fieldsEditor, /archive-custom-field-/);
  assert.match(fieldsEditor, /restore-custom-field-/);
  assert.match(fieldsEditor, /deprecated:\s*true/);
  assert.match(fieldsEditor, /deprecated:\s*false/);
  assert.match(configPanel, /savedCustomFieldKeys/);
  assert.match(configPanel, /deprecatedCustomFieldKeys/);

  // §9.2 & §9.3 Contextual mandatoryContext & Tri-state boolean + zero-preserving number
  assert.match(crmTypes, /CrmFieldMandatoryContext/);
  assert.match(crmTypes, /isCustomFieldRequiredAtIntake/);
  assert.match(crmTypes, /general-sales-default/);
  assert.match(leadCreate, /isCustomFieldRequiredAtIntake/);
  assert.match(leadCreate, /value="">Chưa xác định<\/option>/);
  assert.match(leadCreate, /value="true"/);
  assert.match(leadCreate, /value="false"/);
  assert.doesNotMatch(leadCreate, /field\.type === 'boolean' \? false : ''/);

  // Runtime contract check on buildManualLeadIntakePayload for tri-state boolean, zero number, & contextual mandatory
  const contracts = await import(new URL('../src/modules/crm/crm-payload-contracts.ts', import.meta.url));
  const typedDefs = [
    { key: 'intake_code', label: 'Intake Code', type: 'text', required: true, mandatoryContext: 'intake' },
    { key: 'exit_only', label: 'Exit Only', type: 'text', required: true, mandatoryContext: 'stage_exit' },
    { key: 'has_voucher', label: 'Has Voucher', type: 'boolean', required: false, mandatoryContext: 'none' },
    { key: 'unknown_flag', label: 'Unknown Flag', type: 'boolean', required: false, mandatoryContext: 'none' },
    { key: 'seat_count', label: 'Seat Count', type: 'number', required: false, mandatoryContext: 'none' },
  ];
  const missingIntake = contracts.buildManualLeadIntakePayload({
    displayName: 'Test Lead',
    sourceChannel: 'website',
    utterance: 'Need quote',
    customFieldValues: {},
    customFieldDefs: typedDefs,
  });
  assert.equal(missingIntake.ok, false);

  const validTyped = contracts.buildManualLeadIntakePayload({
    displayName: 'Test Lead',
    sourceChannel: 'website',
    utterance: 'Need quote',
    customFieldValues: {
      intake_code: 'SRC-1',
      has_voucher: 'false',
      unknown_flag: '',
      seat_count: '0',
    },
    customFieldDefs: typedDefs,
  });
  assert.equal(validTyped.ok, true);
  assert.deepEqual(validTyped.payload.customFieldValues, {
    intake_code: 'SRC-1',
    has_voucher: false,
    seat_count: 0,
  });
  assert.equal('unknown_flag' in validTyped.payload.customFieldValues, false);

  // §10 Guided First-Time Onboarding & Non-Technical Member Invite
  assert.match(settings, /WorkspaceOnboardingCard/);
  assert.match(onboarding, /workspace-onboarding-card/);
  assert.match(onboarding, /onboarding-step-1/);
  assert.match(onboarding, /onboarding-step-2/);
  assert.match(onboarding, /onboarding-step-3/);
  assert.match(onboarding, /onboarding-step-4/);
  assert.match(onboarding, /Không yêu cầu CRM ngoài|Không cần CRM ngoài/);

  assert.match(members, /member-display-name/);
  assert.match(members, /invite-email-input/);
  assert.match(members, /\/v1\/workspace\/invitations/);
  assert.match(members, /create-invitation-btn/);
  assert.match(members, /issued-invite-token/);
  assert.match(members, /workspace-invitations-list/);
  assert.match(members, /revoke-invitation-/);
  assert.match(members, /advanced-oidc-details/);
  assert.match(members, /direct-oidc-grant-form/);
  assert.match(members, /\/v1\/workspace\/memberships/);
  assert.match(members, /issuer:\s*explicitIssuer,\s*subject:\s*explicitSubject,\s*baseRole:\s*directRole/);
  assert.doesNotMatch(members, /customSubject\.trim\(\)\s*\|\|\s*loginIdentifier\.trim\(\)/);
  assert.doesNotMatch(members, /Để trống để dùng Email/);

  // §12 2-Tier Distribution Policy Admin UI
  assert.match(distTab, /DistributionPolicyPanel/);
  assert.match(distPolicy, /\/v1\/distribution\/policies/);
  assert.match(distPolicy, /dist-strategy-\$\{val\}/);
  assert.match(distPolicy, /'round_robin'/);
  assert.match(distPolicy, /'lowest_load'/);
  assert.match(distPolicy, /'manager_order'/);
  assert.match(distPolicy, /useState\('30'\)/);
  assert.match(distPolicy, /DIST-POL-04/);
  assert.match(distPolicy, /distribution-policy-advanced/);
  assert.match(distPolicy, /capacityScope/);
  assert.match(distPolicy, /overlapResolution/);
  assert.match(distPolicy, /eligibleRoles/);
  assert.match(distPolicy, /criteria/);
});
