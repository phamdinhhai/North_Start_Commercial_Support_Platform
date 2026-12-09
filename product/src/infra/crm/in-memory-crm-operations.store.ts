import { randomUUID } from 'node:crypto';
import type {
  CrmBranch,
  CrmDealStageHistoryEntry,
  CrmSmartView,
  CrmSmartViewEntityKind,
  CrmWorkspaceConfigVersionRecord,
} from '../../domain/crm/crm.types';
import type {
  AppendConfigVersionStoreInput,
  CreateSmartViewStoreInput,
  CrmOperationsStore,
  RecordDistributionProposalIntentInput,
  UpsertBranchStoreInput,
} from '../../ports/crm-operations';
import { NativeCrmError, type NativeCrmStore } from '../../ports/native-crm';

export interface RecordedDistributionProposalAudit {
  readonly id: string;
  readonly workspaceId: string;
  readonly leadId: string;
  readonly targetOwnerUserId: string | null;
  readonly note: string | null;
  readonly actorId: string;
  readonly responsibilityChanged: false;
  readonly recordedAt: string;
}

/** In-memory CrmOperationsStore for unit tests and DB-less local development. */
export class InMemoryCrmOperationsStore implements CrmOperationsStore {
  private readonly configVersions: CrmWorkspaceConfigVersionRecord[] = [];
  private readonly branches = new Map<string, CrmBranch>();
  private readonly smartViews = new Map<string, CrmSmartView>();
  readonly distributionProposalAudits: RecordedDistributionProposalAudit[] = [];

  constructor(private readonly nativeStore?: NativeCrmStore) {}

  async appendConfigVersionSnapshot(
    input: AppendConfigVersionStoreInput,
  ): Promise<CrmWorkspaceConfigVersionRecord> {
    const duplicate = this.configVersions.some(
      (v) => v.workspaceId === input.workspaceId && v.version === input.version,
    );
    if (duplicate) {
      throw new NativeCrmError(
        'CONFIG_IMPACT_BLOCKED',
        409,
        `Config version ${input.version} already exists for workspace`,
      );
    }
    const record: CrmWorkspaceConfigVersionRecord = Object.freeze({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      version: input.version,
      starterKitKey: input.starterKitKey,
      displayName: input.displayName,
      operatingMode: input.operatingMode,
      customFields: structuredClone(input.customFields),
      pipelines: structuredClone(input.pipelines),
      layoutPreset: input.layoutPreset,
      branchesEnabled: input.branchesEnabled,
      slaRottingDefaults: structuredClone(input.slaRottingDefaults),
      changeSummary: input.changeSummary,
      impactPreview: structuredClone(input.impactPreview),
      publishedBy: input.publishedBy,
      publishedAt: new Date().toISOString(),
    });
    this.configVersions.push(record);
    return record;
  }

  async listConfigVersions(workspaceId: string): Promise<readonly CrmWorkspaceConfigVersionRecord[]> {
    return this.configVersions
      .filter((v) => v.workspaceId === workspaceId)
      .slice()
      .sort((a, b) => b.version - a.version || b.publishedAt.localeCompare(a.publishedAt));
  }

  async listBranches(workspaceId: string): Promise<readonly CrmBranch[]> {
    return [...this.branches.values()]
      .filter((b) => b.workspaceId === workspaceId)
      .sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code));
  }

  async getBranch(workspaceId: string, branchId: string): Promise<CrmBranch | null> {
    const branch = this.branches.get(branchId);
    return branch && branch.workspaceId === workspaceId ? branch : null;
  }

  async upsertBranch(input: UpsertBranchStoreInput): Promise<CrmBranch> {
    const existing = [...this.branches.values()].find(
      (b) => b.workspaceId === input.workspaceId && b.code === input.code,
    );
    const now = new Date().toISOString();
    const branch: CrmBranch = Object.freeze({
      id: existing?.id ?? randomUUID(),
      workspaceId: input.workspaceId,
      code: input.code,
      name: input.name,
      timezone: input.timezone,
      active: input.active,
      createdBy: existing?.createdBy ?? input.actorId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    this.branches.set(branch.id, branch);
    return branch;
  }

  async listSmartViews(
    workspaceId: string,
    userId: string,
    entityKind?: CrmSmartViewEntityKind,
  ): Promise<readonly CrmSmartView[]> {
    return [...this.smartViews.values()]
      .filter(
        (v) =>
          v.workspaceId === workspaceId &&
          (v.scope === 'workspace' || (v.scope === 'personal' && v.ownerUserId === userId)) &&
          (!entityKind || v.entityKind === entityKind),
      )
      .sort(
        (a, b) =>
          Number(b.isPinned) - Number(a.isPinned) ||
          a.scope.localeCompare(b.scope) ||
          b.updatedAt.localeCompare(a.updatedAt) ||
          a.id.localeCompare(b.id),
      );
  }

  async createSmartView(input: CreateSmartViewStoreInput): Promise<CrmSmartView> {
    const now = new Date().toISOString();
    const view: CrmSmartView = Object.freeze({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      ownerUserId: input.scope === 'workspace' ? null : input.ownerUserId,
      scope: input.scope,
      entityKind: input.entityKind,
      name: input.name,
      filters: structuredClone(input.filters),
      displayPrefs: structuredClone(input.displayPrefs),
      isPinned: input.isPinned,
      createdBy: input.actorId,
      createdAt: now,
      updatedAt: now,
    });
    this.smartViews.set(view.id, view);
    return view;
  }

  async deleteSmartView(
    workspaceId: string,
    viewId: string,
    actorId: string,
    canManageShared: boolean,
  ): Promise<{ readonly deleted: true; readonly viewId: string }> {
    const view = this.smartViews.get(viewId);
    if (!view || view.workspaceId !== workspaceId) {
      throw new NativeCrmError('SMART_VIEW_NOT_FOUND', 404, 'Smart view not found');
    }
    if (view.scope === 'workspace' && !canManageShared) {
      throw new NativeCrmError('FORBIDDEN', 403, 'Only admins or managers can delete workspace smart views');
    }
    if (view.scope === 'personal' && view.ownerUserId !== actorId) {
      throw new NativeCrmError('FORBIDDEN', 403, 'Cannot delete another user personal smart view');
    }
    this.smartViews.delete(viewId);
    return Object.freeze({ deleted: true, viewId });
  }

  async listPipelineHistory(
    workspaceId: string,
    pipelineId: string,
  ): Promise<readonly CrmDealStageHistoryEntry[]> {
    if (!this.nativeStore) return [];
    return this.nativeStore.listAllDealStageHistoryForPipeline(workspaceId, pipelineId);
  }

  async recordDistributionProposalIntent(input: RecordDistributionProposalIntentInput): Promise<void> {
    this.distributionProposalAudits.push(
      Object.freeze({
        id: randomUUID(),
        workspaceId: input.workspaceId,
        leadId: input.leadId,
        targetOwnerUserId: input.targetOwnerUserId,
        note: input.note,
        actorId: input.actorId,
        responsibilityChanged: false,
        recordedAt: new Date().toISOString(),
      }),
    );
  }
}
