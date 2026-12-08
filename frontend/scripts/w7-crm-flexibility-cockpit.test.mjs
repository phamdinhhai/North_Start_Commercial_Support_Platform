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
    'src/modules/settings/CrmWorkspaceConfigPanel.tsx',
    'src/modules/settings/SettingsPage.tsx',
  ];

  for (const rel of w7Files) {
    const content = read(rel);
    const lineCount = content.split(/\r?\n/).length;
    assert.ok(lineCount < 500, `${rel} has ${lineCount} lines (must be < 500)`);
    assert.doesNotMatch(content, /<div[^>]*role="status"/, `${rel} must not use <div role="status">`);
    assert.doesNotMatch(content, /loading\s*&&\s*<[^>]*role="status"/, `${rel} must not use role="status" for loading indicators`);
  }
});
