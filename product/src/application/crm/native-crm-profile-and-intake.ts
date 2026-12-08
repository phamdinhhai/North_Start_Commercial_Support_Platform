import { randomUUID } from 'node:crypto';
import { previewWorkspaceConfigImpact } from '../../domain/crm/crm-governance.policy';
import type {
  CrmIntakeMode,
  CrmIntakeResult,
  CrmProductCatalogItem,
  CrmSourceChannel,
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

/**
 * Governed workspace profile save with Impact Preview guard (409 when active deals occupy
 * removed stages) and append-only config version snapshot when `opsStore` is wired (I-05).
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
      } catch (err: unknown) {
        // Observation-only candidate queue recording must never block governed Lead intake (I-06/ID-1),
        // but emit a secret-free/PII-free diagnostic so failed persistence is observable for reconciliation.
        const errorName = err instanceof Error ? err.name : 'UnknownError';
        console.warn(`[crm-intake] identity candidate persistence deferred (workspace=${authed.workspaceId}, lead=${state.lead.id}, error=${errorName})`);
      }
    }
  }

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

  return Object.freeze({ leadId: state.lead.id, status: state.lead.status, isSynthetic, dealId, duplicateCandidates });
}
