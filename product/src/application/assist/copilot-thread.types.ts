import type { CommercialSkillId } from './commercial-skill-registry';
import type { CommercialSkillTrace } from './commercial-skill-runner.service';
import type { EvidenceSufficiencyStatus } from './evidence-sufficiency-gate';
import type { OutputValidationResult } from './output-claim-validator';

import type { UniversalCopilotActionSuggestion, UniversalCopilotCitation, UniversalCopilotIntent } from '../../ports/copilot-thread-store';

export interface UniversalCopilotResponse {
  readonly status: 'OK' | 'EMERGENCY_AI_PAUSED' | 'DATA_POLICY_LOCAL_ONLY';
  readonly threadId: string;
  readonly turnNumber: number;
  readonly answer: string;
  readonly intent: UniversalCopilotIntent;
  readonly sufficiencyStatus: EvidenceSufficiencyStatus;
  readonly skillsUsed: readonly CommercialSkillId[];
  readonly trace?: CommercialSkillTrace;
  readonly artifact?: Readonly<Record<string, unknown>>;
  readonly citations: readonly UniversalCopilotCitation[];
  readonly suggestedActions: readonly UniversalCopilotActionSuggestion[];
  readonly routeProvider: string;
  readonly blockedByEmergencyStop: boolean;
  readonly blockedByDataPolicy: boolean;
  readonly outputValidation?: OutputValidationResult;
  readonly autoSendForbidden: true;
  readonly commercialStateMutated: false;
}
