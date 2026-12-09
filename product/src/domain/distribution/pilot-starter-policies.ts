import {
  validatePolicySnapshot,
  type AttentionArchivePolicy,
  type AttentionClockMode,
  type AttentionDstAmbiguityPolicy,
  type AttentionNextResponseMode,
  type AttentionRevisionStrategy,
  type AttentionSlaPolicySnapshot,
  type HolidayOverride,
  type IsoWeekday,
  type LocalTimeInterval,
} from '../attention/timezone-policy';
import type {
  CapacityScope,
  DistributionCandidatePolicyEntry,
  DistributionEligibilityCriteria,
  DistributionFeatureConfig,
  DistributionPolicy,
  DistributionRole,
  FairnessStrategy,
  OverlapResolution,
} from './distribution.types';

/**
 * Pilot Starter Policy Presets for Distribution & Attention Activation (§11).
 *
 * GOVERNANCE NOTICE (NON-NEGOTIABLE):
 * - These presets are `recommendedPilotDefaultsOnly: true` and require explicit Owner ratification
 *   (`DIST-POL-01..04`, `ATT-POL-01..05`) before enabling in any controlled pilot workspace.
 * - They are NOT canonical invariants and do NOT grant blanket production activation approval.
 * - Feature gates remain disabled by default (`enabled: false`, ADR-007) until explicitly opted in.
 * - `DIST-POL-04` (`explicitRecipientAcceptance: true`, proposal-only) and `ATT-POL-04`
 *   (`archivePolicy: 'lifecycle_only'`) remain frozen guardrails regardless of workspace overrides.
 */

export interface PilotDistributionStarterPolicyPreset {
  readonly policyPresetId: 'pilot-distribution-starter';
  readonly presetVersion: '1.0.0';
  readonly recommendedPilotDefaultsOnly: true;
  readonly ownerRatificationRequired: true;
  readonly isCanonicalInvariant: false;
  readonly blanketActivationApproved: false;
  readonly fairnessStrategy: Extract<FairnessStrategy, 'round_robin'>;
  readonly overlapResolution: Extract<OverlapResolution, 'fail_closed_conflict'>;
  readonly capacityScope: Extract<CapacityScope, 'per_recipient'>;
  readonly dailyCapPerRecipient: 30;
  readonly proposalTtlHours: 24;
  readonly proposalTtlSeconds: 86_400;
  readonly explicitRecipientAcceptance: true;
  readonly eligibleRoles: readonly DistributionRole[];
}

export interface PilotAttentionStarterPolicyPreset {
  readonly policyPresetId: 'pilot-attention-starter';
  readonly presetVersion: '1.0.0';
  readonly recommendedPilotDefaultsOnly: true;
  readonly ownerRatificationRequired: true;
  readonly isCanonicalInvariant: false;
  readonly blanketActivationApproved: false;
  readonly timezone: 'Asia/Ho_Chi_Minh';
  readonly workingDaysIso: readonly IsoWeekday[];
  readonly workingHoursLocal: {
    readonly start: '08:30';
    readonly end: '18:00';
    readonly startMinute: 510;
    readonly endMinute: 1_080;
  };
  readonly firstResponseSlaMinutes: 15;
  readonly firstResponseTargetSeconds: 900;
  readonly warningMinutes: 10;
  /** Exact authoritative warning threshold in seconds (10m = 600s; zero rounding drift on 15m/900s SLA). */
  readonly breachWarningElapsedSeconds: 600;
  /** Legacy integer 1..99 ratio fallback for ratio-only consumers; `breachWarningElapsedSeconds` takes precedence. */
  readonly breachWarningRatioPercent: 67;
  readonly clockMode: Extract<AttentionClockMode, 'workspace_working_time'>;
  readonly revisionStrategy: Extract<AttentionRevisionStrategy, 'freeze_snapshot'>;
  readonly dstAmbiguityPolicy: Extract<AttentionDstAmbiguityPolicy, 'reject_unknown'>;
  readonly archivePolicy: AttentionArchivePolicy;
  readonly nextResponseMode: Extract<AttentionNextResponseMode, 'none'>;
  readonly nextResponseTargetSeconds: null;
}

export const PILOT_DISTRIBUTION_STARTER_POLICY: PilotDistributionStarterPolicyPreset = Object.freeze({
  policyPresetId: 'pilot-distribution-starter',
  presetVersion: '1.0.0',
  recommendedPilotDefaultsOnly: true,
  ownerRatificationRequired: true,
  isCanonicalInvariant: false,
  blanketActivationApproved: false,
  fairnessStrategy: 'round_robin',
  overlapResolution: 'fail_closed_conflict',
  capacityScope: 'per_recipient',
  dailyCapPerRecipient: 30,
  proposalTtlHours: 24,
  proposalTtlSeconds: 86_400,
  explicitRecipientAcceptance: true,
  eligibleRoles: Object.freeze<DistributionRole[]>(['sales']),
});

export const PILOT_ATTENTION_STARTER_POLICY: PilotAttentionStarterPolicyPreset = Object.freeze({
  policyPresetId: 'pilot-attention-starter',
  presetVersion: '1.0.0',
  recommendedPilotDefaultsOnly: true,
  ownerRatificationRequired: true,
  isCanonicalInvariant: false,
  blanketActivationApproved: false,
  timezone: 'Asia/Ho_Chi_Minh',
  workingDaysIso: Object.freeze<IsoWeekday[]>([1, 2, 3, 4, 5, 6]),
  workingHoursLocal: Object.freeze({
    start: '08:30' as const,
    end: '18:00' as const,
    startMinute: 510 as const,
    endMinute: 1_080 as const,
  }),
  firstResponseSlaMinutes: 15,
  firstResponseTargetSeconds: 900,
  warningMinutes: 10,
  breachWarningElapsedSeconds: 600,
  breachWarningRatioPercent: 67,
  clockMode: 'workspace_working_time',
  revisionStrategy: 'freeze_snapshot',
  dstAmbiguityPolicy: 'reject_unknown',
  archivePolicy: 'lifecycle_only',
  nextResponseMode: 'none',
  nextResponseTargetSeconds: null,
});

export interface BuildPilotDistributionPolicyInput {
  readonly workspaceId: string;
  readonly candidates: readonly DistributionCandidatePolicyEntry[];
  readonly policyId?: string;
  readonly revision?: number;
  readonly active?: boolean;
  readonly priority?: number;
  readonly dailyCapPerRecipient?: number;
  readonly fairnessStrategy?: FairnessStrategy;
  readonly capacityScope?: CapacityScope;
  readonly overlapResolution?: OverlapResolution;
  readonly eligibleRoles?: readonly DistributionRole[];
  readonly criteria?: DistributionEligibilityCriteria;
}

/**
 * Builds a configurable `DistributionPolicy` initialized from `PILOT_DISTRIBUTION_STARTER_POLICY`.
 */
export function buildPilotDistributionPolicy(
  input: BuildPilotDistributionPolicyInput,
): DistributionPolicy {
  return Object.freeze({
    policyId: input.policyId ?? `${PILOT_DISTRIBUTION_STARTER_POLICY.policyPresetId}-${input.workspaceId}`,
    workspaceId: input.workspaceId,
    revision: input.revision ?? 1,
    active: input.active ?? true,
    priority: input.priority ?? 10,
    overlapResolution: input.overlapResolution ?? PILOT_DISTRIBUTION_STARTER_POLICY.overlapResolution,
    capacityScope: input.capacityScope ?? PILOT_DISTRIBUTION_STARTER_POLICY.capacityScope,
    fairnessStrategy: input.fairnessStrategy ?? PILOT_DISTRIBUTION_STARTER_POLICY.fairnessStrategy,
    dailyCapacityLimit: input.dailyCapPerRecipient ?? PILOT_DISTRIBUTION_STARTER_POLICY.dailyCapPerRecipient,
    eligibleRoles: Object.freeze([...(input.eligibleRoles ?? PILOT_DISTRIBUTION_STARTER_POLICY.eligibleRoles)]),
    criteria: Object.freeze({ ...(input.criteria ?? {}) }),
    candidates: Object.freeze([...input.candidates]),
  });
}

/**
 * Builds a `DistributionFeatureConfig` with the starter 24h TTL.
 * Remains disabled (`enabled: false`) unless caller explicitly opts in after Owner ratification.
 */
export function buildPilotDistributionFeatureConfig(options: {
  readonly enabled?: boolean;
  readonly proposalTtlHours?: number;
} = {}): DistributionFeatureConfig {
  const ttlHours = options.proposalTtlHours ?? PILOT_DISTRIBUTION_STARTER_POLICY.proposalTtlHours;
  return Object.freeze({
    enabled: options.enabled ?? false,
    proposalTtlSeconds: Math.round(ttlHours * 3_600),
  });
}

export interface BuildPilotAttentionPolicyInput {
  readonly workspaceId: string;
  readonly policyId?: string;
  readonly snapshotId?: string;
  readonly policyRevision?: number;
  readonly enabled?: boolean;
  readonly timezone?: string;
  readonly workingDaysIso?: readonly IsoWeekday[];
  readonly workingInterval?: LocalTimeInterval;
  readonly firstResponseSlaMinutes?: number;
  readonly warningMinutes?: number;
  readonly breachWarningElapsedSeconds?: number | null;
  readonly breachWarningRatioPercent?: number;
  readonly clockMode?: AttentionClockMode;
  readonly revisionStrategy?: AttentionRevisionStrategy;
  readonly dstAmbiguityPolicy?: AttentionDstAmbiguityPolicy;
  readonly nextResponseMode?: AttentionNextResponseMode;
  readonly nextResponseTargetSeconds?: number | null;
  readonly holidayOverrides?: readonly HolidayOverride[];
}

/**
 * Builds and validates an `AttentionSlaPolicySnapshot` from `PILOT_ATTENTION_STARTER_POLICY`.
 * Remains disabled (`enabled: false`) unless caller explicitly opts in after Owner ratification.
 */
export function buildPilotAttentionPolicySnapshot(
  input: BuildPilotAttentionPolicyInput,
): AttentionSlaPolicySnapshot {
  const workingDays = input.workingDaysIso ?? PILOT_ATTENTION_STARTER_POLICY.workingDaysIso;
  const interval: LocalTimeInterval = input.workingInterval ?? Object.freeze({
    startMinute: PILOT_ATTENTION_STARTER_POLICY.workingHoursLocal.startMinute,
    endMinute: PILOT_ATTENTION_STARTER_POLICY.workingHoursLocal.endMinute,
  });

  const weeklySchedule: Partial<Record<IsoWeekday, readonly LocalTimeInterval[]>> = {};
  for (const day of workingDays) {
    weeklySchedule[day] = Object.freeze([Object.freeze({ ...interval })]);
  }

  const firstResponseMinutes =
    input.firstResponseSlaMinutes ?? PILOT_ATTENTION_STARTER_POLICY.firstResponseSlaMinutes;
  const firstResponseTargetSeconds = Math.round(firstResponseMinutes * 60);
  const resolvedWarningElapsedSeconds =
    input.breachWarningElapsedSeconds !== undefined
      ? input.breachWarningElapsedSeconds
      : input.warningMinutes !== undefined
        ? Math.round(input.warningMinutes * 60)
        : input.breachWarningRatioPercent !== undefined
          ? null
          : firstResponseTargetSeconds === PILOT_ATTENTION_STARTER_POLICY.firstResponseTargetSeconds
            ? PILOT_ATTENTION_STARTER_POLICY.breachWarningElapsedSeconds
            : null;

  const snapshot: AttentionSlaPolicySnapshot = Object.freeze({
    snapshotId: input.snapshotId ?? `${PILOT_ATTENTION_STARTER_POLICY.policyPresetId}-snap-r${input.policyRevision ?? 1}`,
    policyId: input.policyId ?? `${PILOT_ATTENTION_STARTER_POLICY.policyPresetId}-${input.workspaceId}`,
    workspaceId: input.workspaceId,
    policyRevision: input.policyRevision ?? 1,
    enabled: input.enabled ?? false,
    clockMode: input.clockMode ?? PILOT_ATTENTION_STARTER_POLICY.clockMode,
    revisionStrategy: input.revisionStrategy ?? PILOT_ATTENTION_STARTER_POLICY.revisionStrategy,
    dstAmbiguityPolicy: input.dstAmbiguityPolicy ?? PILOT_ATTENTION_STARTER_POLICY.dstAmbiguityPolicy,
    archivePolicy: 'lifecycle_only',
    nextResponseMode: input.nextResponseMode ?? PILOT_ATTENTION_STARTER_POLICY.nextResponseMode,
    nextResponseTargetSeconds:
      input.nextResponseTargetSeconds ?? PILOT_ATTENTION_STARTER_POLICY.nextResponseTargetSeconds,
    firstResponseTargetSeconds,
    breachWarningRatioPercent:
      input.breachWarningRatioPercent ?? PILOT_ATTENTION_STARTER_POLICY.breachWarningRatioPercent,
    ...(resolvedWarningElapsedSeconds !== null
      ? { breachWarningElapsedSeconds: resolvedWarningElapsedSeconds }
      : {}),
    ianaTimezone: input.timezone ?? PILOT_ATTENTION_STARTER_POLICY.timezone,
    weeklySchedule: Object.freeze(weeklySchedule),
    holidayOverrides: Object.freeze([...(input.holidayOverrides ?? [])]),
  });

  validatePolicySnapshot(snapshot);
  return snapshot;
}
