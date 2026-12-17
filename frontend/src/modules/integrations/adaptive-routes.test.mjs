import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeAdaptiveRouteCoverage } from './epx-status-diagnostics.ts';

test('§6 summarizeAdaptiveRouteCoverage surfaces available vs qualified capabilities, UNKNOWN coverage, unavailable reasons, and bounded repair proposals', () => {
  const summary = summarizeAdaptiveRouteCoverage([
    {
      routeId: 'meta-rest:act_1',
      provider: 'meta-ads',
      routeFamily: 'official_rest_sdk_mcp',
      objectType: 'ads_reporting_observation',
      qualificationState: 'QUALIFIED_OFFLINE',
      availableCapabilities: ['insights', 'campaigns', 'creatives'],
      qualifiedCapabilities: ['insights', 'campaigns'],
      freshnessMinutes: 45,
      missingPartitions: ['2026-12-16', '2026-12-17'],
      fieldOrMediaGaps: ['campaignName'],
      visibleConflictCount: 1,
      upstreamDenominatorKnown: false,
    },
    {
      routeId: 'pancake-ws-private:pg-1',
      provider: 'pancake',
      routeFamily: 'official_event_stream_ws',
      objectType: 'conversation_message',
      qualificationState: 'RESEARCH_ONLY',
      availableCapabilities: ['metadata_frames'],
      qualifiedCapabilities: [],
      freshnessMinutes: null,
      missingPartitions: [],
      fieldOrMediaGaps: ['messageBody', 'attachments'],
      visibleConflictCount: 0,
      upstreamDenominatorKnown: false,
      unavailableReason: 'Private Phoenix WebSocket is research-only.',
    },
  ]);

  assert.equal(summary.length, 2);
  assert.equal(summary[0].isActionableReadOnly, true);
  assert.match(summary[0].coverageDisplay, /UNKNOWN/);
  assert.match(summary[0].repairProposalLabel ?? '', /2 phân vùng ngày thiếu/);
  assert.equal(summary[0].visibleConflictCount, 1);

  assert.equal(summary[1].isActionableReadOnly, false);
  assert.equal(summary[1].repairProposalLabel, null);
  assert.equal(summary[1].whyUnavailable, 'Private Phoenix WebSocket is research-only.');
});
