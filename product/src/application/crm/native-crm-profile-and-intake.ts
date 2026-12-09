import { randomUUID } from 'node:crypto';
import {
  previewWorkspaceConfigImpact,
  validateStageExitMandatoryFields,
  type UnknownExceptionInputValue,
} from '../../domain/crm/crm-governance.policy';
import type {
  CrmDeal,
  CrmIdentityCandidateStatus,
  CrmIntakeMode,
  CrmIntakeResult,
  CrmPipelineStageDefinition,
  CrmProductCatalogItem,
  CrmSourceChannel,
  CrmSubStatusCategory,
  CrmWorkspaceProfile,
} from '../../domain/crm/crm.types';
import { resolvePipeline } from '../../domain/crm/education-profile';
import { UNKNOWN_SENTINEL } from '../../domain/unknown-states/unknown-states';
import type { AuthContext } from '../../ports/auth';
import type { CrmOperationsStore } from '../../ports/crm-operations';
import type { IdentityGraphStore } from '../../ports/identity-graph';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';
import type { LeadAccessPolicy } from '../../ports/rbac';
import { requirePilotLeadAccess } from '../pilot/lead-access';
import type { PilotLoopService } from '../pilot/pilot-loop.service';
import { normalizeCustomFieldValuesForIntake, validateSaveProfileBody } from './native-crm.validation';

export interface InternalIntakeInput {
  readonly intakeMode: CrmIntakeMode;
  readonly displayName: string;
  readonly utterance: string;
  readonly sourceChannel: CrmSourceChannel;
  readonly externalRecordId: string | null;
  readonly conversationId: string | null;
  readonly connectionId: string | null;
  readonly phoneNormalized: string | null;
  readonly phoneMasked: string | null;
  readonly emailNormalized: string | null;
  readonly emailMasked: string | null;
  readonly customFieldValues: Readonly<Record<string, unknown>>;
  readonly createDeal: boolean;
  readonly productId: string | null;
  readonly expectedValueMinor: number | null;
  readonly currency: string | null;
  readonly branchId?: string | null;
}

export interface SaveProfileHelperDeps {
  readonly store: NativeCrmStore;
  readonly opsStore?: CrmOperationsStore;
  readonly getProfile: (ctx: AuthContext) => Promise<CrmWorkspaceProfile>;
}

export interface IdentityCandidatePersistenceDiagnostic {
  readonly workspaceId: string;
  readonly leadId: string;
  readonly matchedEntityType: 'customer' | 'lead';
  readonly matchedEntityId: string;
  readonly matchKind: 'phone' | 'email';
  readonly errorName: string;
  readonly recordedAt: string;
}

export function assertExpectedConfigVersion(
  currentProfile: Pick<CrmWorkspaceProfile, 'configVersion'>,
  expectedConfigVersion?: number,
): void {
  if (expectedConfigVersion === undefined) return;
  const currentVersion = currentProfile.configVersion ?? 1;
  if (expectedConfigVersion !== currentVersion) {
    throw new NativeCrmError(
      'CONFIG_VERSION_CONFLICT',
      409,
      `Stale workspace config revision: expected v${expectedConfigVersion}, current is v${currentVersion}`,
      { expectedConfigVersion, currentConfigVersion: currentVersion },
    );
  }
}

/**
 * Authoritative backend enforcement for `mandatoryContext` (`stage_exit` and `outcome`)
 * plus stage-level `mandatoryFieldsOnExit` during `moveDealStage` (§9 / GR03-F01).
 * Archived fields (`deprecated: true`) are strictly exempt from future enforcement while
 * preserving all previously stored values on existing deals/leads untouched.
 */
export function validateMoveDealMandatoryContext(params: {
  readonly profile: CrmWorkspaceProfile;
  readonly existingDeal: CrmDeal;
  readonly currentStage: CrmPipelineStageDefinition | null;
  readonly targetStage: CrmPipelineStageDefinition;
  readonly mergedFields: Readonly<Record<string, unknown>>;
  readonly nextSubStatusCategory?: CrmSubStatusCategory;
  readonly unknownExceptions?: Readonly<Record<string, UnknownExceptionInputValue>>;
}): Readonly<Record<string, string>> {
  const { profile, existingDeal, currentStage, targetStage, mergedFields, nextSubStatusCategory, unknownExceptions } = params;
  const deprecatedKeys = new Set(profile.customFields.filter((f) => f.deprecated === true).map((f) => f.key));
  const usedExceptions: Record<string, string> = {};
  const stageChanged = targetStage.key !== existingDeal.stageKey;
  const effectiveSubStatus = nextSubStatusCategory ?? existingDeal.subStatusCategory ?? 'active';
  const isActiveTransition =
    stageChanged && (existingDeal.subStatusCategory ?? 'active') !== 'cancel' && effectiveSubStatus !== 'cancel';

  // 1. Existing stage-level mandatoryFieldsOnExit (422, exempting archived/deprecated fields)
  if (currentStage && stageChanged) {
    const activeExitKeys = (currentStage.mandatoryFieldsOnExit ?? []).filter((k) => !deprecatedKeys.has(k));
    const stageCheck = validateStageExitMandatoryFields(
      { key: currentStage.key, label: currentStage.label, mandatoryFieldsOnExit: activeExitKeys },
      mergedFields,
      unknownExceptions,
    );
    if (!stageCheck.ok) {
      throw new NativeCrmError('MANDATORY_EXIT_FIELDS_MISSING', 422, stageCheck.message, {
        missingFieldKeys: stageCheck.missingFieldKeys,
        invalidUnknownExceptionKeys: stageCheck.invalidUnknownExceptionKeys,
        stageKey: existingDeal.stageKey,
      });
    }
    Object.assign(usedExceptions, stageCheck.usedUnknownExceptions);
  }

  // 2. Authoritative customField mandatoryContext === 'stage_exit' (400 MANDATORY_FIELD_MISSING)
  if (isActiveTransition) {
    const stageExitKeys = profile.customFields
      .filter((f) => !f.deprecated && f.mandatoryContext === 'stage_exit')
      .map((f) => f.key);
    if (stageExitKeys.length > 0) {
      const check = validateStageExitMandatoryFields(
        { key: existingDeal.stageKey, label: currentStage?.label ?? existingDeal.stageKey, mandatoryFieldsOnExit: stageExitKeys },
        mergedFields,
        unknownExceptions,
      );
      if (!check.ok) {
        throw new NativeCrmError(
          'MANDATORY_FIELD_MISSING',
          400,
          `Missing mandatory stage_exit custom field(s): ${check.missingFieldKeys.join(', ')}`,
          { missingFieldKeys: check.missingFieldKeys, mandatoryContext: 'stage_exit', stageKey: existingDeal.stageKey },
        );
      }
      Object.assign(usedExceptions, check.usedUnknownExceptions);
    }
  }

  // 3. Authoritative customField mandatoryContext === 'outcome' when entering Won or Lost stage (400 MANDATORY_FIELD_MISSING)
  const isOutcomeStage = targetStage.canonicalStateHint === 'Won' || targetStage.canonicalStateHint === 'Lost';
  if (stageChanged && isOutcomeStage) {
    const outcomeKeys = profile.customFields
      .filter((f) => !f.deprecated && f.mandatoryContext === 'outcome')
      .map((f) => f.key);
    if (outcomeKeys.length > 0) {
      const check = validateStageExitMandatoryFields(
        { key: targetStage.key, label: targetStage.label, mandatoryFieldsOnExit: outcomeKeys },
        mergedFields,
        unknownExceptions,
      );
      if (!check.ok) {
        throw new NativeCrmError(
          'MANDATORY_FIELD_MISSING',
          400,
          `Missing mandatory outcome custom field(s): ${check.missingFieldKeys.join(', ')}`,
          { missingFieldKeys: check.missingFieldKeys, mandatoryContext: 'outcome', targetStageKey: targetStage.key },
        );
      }
      Object.assign(usedExceptions, check.usedUnknownExceptions);
    }
  }

  return Object.freeze(usedExceptions);
}

/**
 * Governed workspace profile save with optimistic config version guard (409 on stale revision),
 * Impact Preview guard (409 when active deals occupy removed stages), and append-only config
 * version snapshot when `opsStore` is wired (I-05).
 */
export async function executeSaveWorkspaceProfile(
  deps: SaveProfileHelperDeps,
  authed: AuthContext,
  body: unknown,
): Promise<CrmWorkspaceProfile> {
  const validated = validateSaveProfileBody(body);
  const [currentProfile, allDeals] = await Promise.all([
    deps.getProfile(authed),
    deps.store.listDeals(authed.workspaceId),
  ]);
  assertExpectedConfigVersion(currentProfile, validated.expectedConfigVersion);
  const activeDeals = allDeals.filter((d) => d.subStatusCategory !== 'cancel');
  const impact = previewWorkspaceConfigImpact(currentProfile, validated, activeDeals);
  if (!impact.safeToPublish) {
    throw new NativeCrmError(
      'CONFIG_IMPACT_BLOCKED',
      409,
      impact.warnings[0] ?? 'Profile change blocked because active deals occupy removed stages',
      { impact },
    );
  }
  const starterKitKey = validated.starterKitKey ?? currentProfile.starterKitKey ?? validated.profileKey;
  const layoutPreset = validated.layoutPreset ?? currentProfile.layoutPreset ?? 'standard_cockpit';
  const branchesEnabled = validated.branchesEnabled ?? currentProfile.branchesEnabled ?? false;
  const slaRottingDefaults = validated.slaRottingDefaults ?? currentProfile.slaRottingDefaults ?? {};
  const saved = await deps.store.saveWorkspaceProfile({
    workspaceId: authed.workspaceId,
    profileKey: validated.profileKey,
    displayName: validated.displayName,
    operatingMode: validated.operatingMode,
    customFields: validated.customFields,
    pipelines: validated.pipelines,
    starterKitKey,
    configVersion: impact.nextConfigVersion,
    layoutPreset,
    branchesEnabled,
    slaRottingDefaults,
    changeSummary: validated.changeSummary ?? null,
    impactPreview: impact,
    actorId: authed.userId,
  });
  if (deps.opsStore) {
    await deps.opsStore.appendConfigVersionSnapshot({
      workspaceId: authed.workspaceId,
      version: saved.configVersion ?? impact.nextConfigVersion,
      starterKitKey,
      displayName: saved.displayName,
      operatingMode: saved.operatingMode,
      customFields: saved.customFields,
      pipelines: saved.pipelines,
      layoutPreset,
      branchesEnabled,
      slaRottingDefaults,
      changeSummary: validated.changeSummary ?? null,
      impactPreview: impact,
      publishedBy: authed.userId,
    });
  }
  return saved;
}

export interface LeadIntakeHelperDeps {
  readonly store: NativeCrmStore;
  readonly pilotLoop: PilotLoopService;
  readonly rbac: LeadAccessPolicy;
  readonly getProfile: (ctx: AuthContext) => Promise<CrmWorkspaceProfile>;
  readonly resolveIsSynthetic: (ctx: AuthContext) => boolean;
  readonly identityGraphStore?: IdentityGraphStore | null;
  readonly onCandidatePersistenceFailure?: (diagnostic: IdentityCandidatePersistenceDiagnostic) => void;
}

/**
 * Governed Lead intake through PilotLoopService (I-07/I-12), separate extension storage,
 * observation-only duplicate candidate detection (I-06/ID-1), and optional initial Deal.
 */
export async function executeLeadIntakeFlow(
  deps: LeadIntakeHelperDeps,
  authed: AuthContext,
  input: InternalIntakeInput,
): Promise<CrmIntakeResult> {
  let product: CrmProductCatalogItem | null = null;
  if (input.productId) {
    product = await deps.store.getCatalogItem(authed.workspaceId, input.productId);
    if (!product) {
      throw new NativeCrmError('PRODUCT_NOT_FOUND', 404, 'Referenced productId not found in workspace catalog');
    }
  }

  const profile = await deps.getProfile(authed);
  const normalizedCustomFields = normalizeCustomFieldValuesForIntake(input.customFieldValues, profile.customFields);

  const isSynthetic = deps.resolveIsSynthetic(authed);
  const connection = input.connectionId ?? `crm-${input.sourceChannel}`;
  const externalRecordId = input.externalRecordId ?? randomUUID();

  // I-07 & I-12: Canonical Lead ingested strictly via PilotLoopService preserving immutable Lead ID & raw envelope.
  const state = await deps.pilotLoop.ingestScenario(
    {
      workspaceId: authed.workspaceId,
      ownerUserId: authed.userId,
      displayName: input.displayName,
      utterance: input.utterance,
      speaker: 'customer',
      occurredAt: UNKNOWN_SENTINEL,
      connection,
      externalRecordId,
      conversationSource: input.conversationId
        ? `${input.sourceChannel}:${input.conversationId}`
        : input.sourceChannel,
      isSynthetic,
    },
    (existing) => requirePilotLeadAccess(authed, existing, deps.rbac),
  );

  await deps.store.upsertLeadExtension({
    workspaceId: authed.workspaceId,
    leadId: state.lead.id,
    intakeMode: input.intakeMode,
    sourceChannel: input.sourceChannel,
    conversationId: input.conversationId,
    connectionId: input.connectionId,
    phoneNormalized: input.phoneNormalized,
    phoneMasked: input.phoneMasked,
    emailNormalized: input.emailNormalized,
    emailMasked: input.emailMasked,
    customFieldValues: normalizedCustomFields,
    isSynthetic,
    actorId: authed.userId,
    branchId: input.branchId ?? null,
  });

  // ADR-012 (ID-1) — NCB-SASHI-02 duplicate candidate observation ONLY; zero auto-merge!
  const duplicateCandidates = await deps.store.findDuplicateCandidates(authed.workspaceId, {
    phoneNormalized: input.phoneNormalized,
    emailNormalized: input.emailNormalized,
    excludeLeadId: state.lead.id,
  });

  let recordedCandidates = 0;
  let candidatePersistenceFailures = 0;
  if (duplicateCandidates.length > 0 && deps.identityGraphStore) {
    for (const cand of duplicateCandidates) {
      try {
        await deps.identityGraphStore.recordCandidate({
          workspaceId: authed.workspaceId,
          sourceEntityType: 'lead',
          sourceEntityId: state.lead.id,
          matchedEntityType: cand.entityType,
          matchedEntityId: cand.entityId,
          matchSignal: cand.matchKind === 'phone' ? 'phone_hmac_exact' : 'email_exact',
          windowDays: 7,
          confidence: 0.9,
          rationale: `Duplicate ${cand.matchKind} match (${cand.maskedValue}) observed during ${input.intakeMode} intake`,
          evidenceRefs: [`lead:${state.lead.id}`],
        });
        recordedCandidates += 1;
      } catch (err: unknown) {
        // Observation-only candidate queue recording must never block governed Lead intake (I-06/ID-1),
        // but record an inspectable PII-free/secret-free diagnostic + explicit intake warning status
        // so failed persistence is never silently lost (GR02-F08 / §12).
        candidatePersistenceFailures += 1;
        const diagnostic: IdentityCandidatePersistenceDiagnostic = Object.freeze({
          workspaceId: authed.workspaceId,
          leadId: state.lead.id,
          matchedEntityType: cand.entityType,
          matchedEntityId: cand.entityId,
          matchKind: cand.matchKind,
          errorName: err instanceof Error ? err.name : 'UnknownError',
          recordedAt: new Date().toISOString(),
        });
        deps.onCandidatePersistenceFailure?.(diagnostic);
        console.warn(JSON.stringify({ event: 'crm_intake_identity_candidate_deferred', ...diagnostic }));
      }
    }
  }
  const identityCandidateStatus: CrmIdentityCandidateStatus =
    duplicateCandidates.length === 0
      ? 'none'
      : candidatePersistenceFailures > 0
        ? 'deferred_error'
        : recordedCandidates > 0
          ? 'recorded'
          : 'none';

  let dealId: string | null = null;
  if (input.createDeal) {
    const pipeline = resolvePipeline(profile);
    const initialStage = pipeline?.stages[0];
    if (!pipeline || !initialStage) {
      throw new NativeCrmError('PIPELINE_NOT_FOUND', 422, 'Workspace profile has no configured pipeline stages');
    }
    const deal = await deps.store.createDeal({
      workspaceId: authed.workspaceId,
      leadId: state.lead.id,
      customerId: null,
      productId: product?.id ?? null,
      pipelineId: pipeline.id,
      stageKey: initialStage.key,
      title: product ? `${input.displayName} — ${product.name}` : `${input.displayName} — Deal`,
      expectedValueMinor: input.expectedValueMinor ?? product?.priceMinor ?? 0,
      currency: input.currency ?? product?.currency ?? 'VND',
      customFieldValues: normalizedCustomFields,
      actorId: authed.userId,
      reason: 'initial deal created during governed lead intake',
      branchId: input.branchId ?? null,
      configVersion: profile.configVersion ?? 1,
    });
    dealId = deal.id;
  }

  return Object.freeze({
    leadId: state.lead.id,
    status: state.lead.status,
    isSynthetic,
    dealId,
    duplicateCandidates,
    identityCandidateStatus,
    candidatePersistenceFailures,
  });
}
