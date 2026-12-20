import { randomUUID } from 'node:crypto';
import {
  normalizeVietnameseSearchText,
  phoneDigitVariants,
} from '../../domain/crm/search-normalization';
import type {
  CrmContactPoint,
  CrmCustomer,
  CrmCustomerDetail,
  CrmCustomerLeadLinkRecord,
  CrmDeal,
  CrmDealStageHistoryEntry,
  CrmDuplicateCandidate,
  CrmLeadExtension,
  CrmProductCatalogItem,
  CrmWorkspaceProfile,
} from '../../domain/crm/crm.types';
import { EDUCATION_STARTER_COURSES } from '../../domain/crm/education-profile';
import {
  NativeCrmError,
  type CreateCustomerStoreInput,
  type CreateDealStoreInput,
  type CrmLeadExtensionRecord,
  type DuplicateCandidateQuery,
  type LinkCustomerLeadStoreInput,
  type ListDealsStoreQuery,
  type MoveDealStageStoreInput,
  type NativeCrmStore,
  type SaveWorkspaceProfileStoreInput,
  type UnlinkCustomerLeadStoreInput,
  type UpsertCatalogItemStoreInput,
  type UpsertLeadExtensionStoreInput,
} from '../../ports/native-crm';

interface StoredContactPoint extends CrmContactPoint {
  readonly normalizedValue: string;
}

const stripNormalized = (cp: StoredContactPoint): CrmContactPoint =>
  Object.freeze({
    id: cp.id,
    workspaceId: cp.workspaceId,
    customerId: cp.customerId,
    kind: cp.kind,
    maskedValue: cp.maskedValue,
    isPrimary: cp.isPrimary,
    createdBy: cp.createdBy,
    createdAt: cp.createdAt,
  });

/** In-memory NativeCrmStore for unit tests and DB-less local development. */
export class InMemoryNativeCrmStore implements NativeCrmStore {
  private readonly profiles = new Map<string, CrmWorkspaceProfile>();
  private readonly catalog = new Map<string, CrmProductCatalogItem>();
  private readonly customers = new Map<string, CrmCustomer>();
  private readonly contactPoints: StoredContactPoint[] = [];
  private readonly links: CrmCustomerLeadLinkRecord[] = [];
  private readonly extensions = new Map<string, CrmLeadExtensionRecord>();
  private readonly deals = new Map<string, CrmDeal>();
  private readonly stageHistory: CrmDealStageHistoryEntry[] = [];
  private readonly csvBatches = new Map<string, Record<string, unknown>>();
  private readonly leadDisplayNames = new Map<string, string>();

  registerLeadDisplayName(workspaceId: string, leadId: string, displayName: string): void {
    this.leadDisplayNames.set(`${workspaceId}:${leadId}`, displayName);
  }

  async getWorkspaceProfile(workspaceId: string): Promise<CrmWorkspaceProfile | null> {
    return this.profiles.get(workspaceId) ?? null;
  }

  async saveWorkspaceProfile(input: SaveWorkspaceProfileStoreInput): Promise<CrmWorkspaceProfile> {
    const existing = this.profiles.get(input.workspaceId);
    const profile: CrmWorkspaceProfile = Object.freeze({
      workspaceId: input.workspaceId,
      profileKey: input.profileKey,
      displayName: input.displayName,
      operatingMode: input.operatingMode,
      customFields: structuredClone(input.customFields),
      pipelines: structuredClone(input.pipelines),
      isDefault: false,
      updatedBy: input.actorId,
      updatedAt: new Date().toISOString(),
      starterKitKey: input.starterKitKey ?? existing?.starterKitKey ?? input.profileKey,
      configVersion: input.configVersion ?? existing?.configVersion ?? 1,
      layoutPreset: input.layoutPreset ?? existing?.layoutPreset ?? 'standard_cockpit',
      branchesEnabled: input.branchesEnabled ?? existing?.branchesEnabled ?? false,
      slaRottingDefaults: structuredClone(input.slaRottingDefaults ?? existing?.slaRottingDefaults ?? {}),
    });
    this.profiles.set(input.workspaceId, profile);
    return profile;
  }

  async listCatalog(workspaceId: string): Promise<readonly CrmProductCatalogItem[]> {
    return [...this.catalog.values()]
      .filter((item) => item.workspaceId === workspaceId)
      .sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code));
  }

  async getCatalogItem(workspaceId: string, productId: string): Promise<CrmProductCatalogItem | null> {
    const item = this.catalog.get(productId);
    return item && item.workspaceId === workspaceId ? item : null;
  }

  async upsertCatalogItem(input: UpsertCatalogItemStoreInput): Promise<CrmProductCatalogItem> {
    const existing = [...this.catalog.values()].find(
      (i) => i.workspaceId === input.workspaceId && i.code === input.code,
    );
    const now = new Date().toISOString();
    const item: CrmProductCatalogItem = Object.freeze({
      id: existing?.id ?? randomUUID(),
      workspaceId: input.workspaceId,
      code: input.code,
      name: input.name,
      category: input.category,
      priceMinor: input.priceMinor,
      currency: input.currency,
      durationLabel: input.durationLabel,
      active: input.active,
      createdBy: existing?.createdBy ?? input.actorId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    this.catalog.set(item.id, item);
    return item;
  }

  async seedEducationCatalog(workspaceId: string, actorId: string): Promise<readonly CrmProductCatalogItem[]> {
    const seeded: CrmProductCatalogItem[] = [];
    for (const course of EDUCATION_STARTER_COURSES) {
      const existing = [...this.catalog.values()].find(
        (i) => i.workspaceId === workspaceId && i.code === course.code,
      );
      if (existing) {
        seeded.push(existing);
      } else {
        const now = new Date().toISOString();
        const item: CrmProductCatalogItem = Object.freeze({
          id: randomUUID(),
          workspaceId,
          ...course,
          createdBy: actorId,
          createdAt: now,
          updatedAt: now,
        });
        this.catalog.set(item.id, item);
        seeded.push(item);
      }
    }
    return seeded;
  }

  async upsertLeadExtension(input: UpsertLeadExtensionStoreInput): Promise<CrmLeadExtension> {
    const key = `${input.workspaceId}:${input.leadId}`;
    const existing = this.extensions.get(key);
    const now = new Date().toISOString();
    const extension: CrmLeadExtension = Object.freeze({
      workspaceId: input.workspaceId,
      leadId: input.leadId,
      intakeMode: input.intakeMode,
      sourceChannel: input.sourceChannel,
      conversationId: input.conversationId ?? existing?.extension.conversationId ?? null,
      connectionId: input.connectionId ?? existing?.extension.connectionId ?? null,
      phoneMasked: input.phoneMasked ?? existing?.extension.phoneMasked ?? null,
      emailMasked: input.emailMasked ?? existing?.extension.emailMasked ?? null,
      customFieldValues: { ...(existing?.extension.customFieldValues ?? {}), ...input.customFieldValues },
      isSynthetic: existing?.extension.isSynthetic ?? input.isSynthetic,
      createdBy: existing?.extension.createdBy ?? input.actorId,
      createdAt: existing?.extension.createdAt ?? now,
      updatedAt: now,
      branchId: input.branchId ?? existing?.extension.branchId ?? null,
    });
    this.extensions.set(
      key,
      Object.freeze({
        extension,
        phoneNormalized: input.phoneNormalized ?? existing?.phoneNormalized ?? null,
        emailNormalized: input.emailNormalized ?? existing?.emailNormalized ?? null,
      }),
    );
    return extension;
  }

  async getLeadExtensionRecord(workspaceId: string, leadId: string): Promise<CrmLeadExtensionRecord | null> {
    return this.extensions.get(`${workspaceId}:${leadId}`) ?? null;
  }

  async findDuplicateCandidates(
    workspaceId: string,
    query: DuplicateCandidateQuery,
  ): Promise<readonly CrmDuplicateCandidate[]> {
    const phone = query.phoneNormalized ?? null;
    const email = query.emailNormalized ?? null;
    if (!phone && !email) return [];

    const out: CrmDuplicateCandidate[] = [];
    const seen = new Set<string>();
    const push = (c: CrmDuplicateCandidate) => {
      const key = `${c.entityType}:${c.entityId}:${c.matchKind}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(Object.freeze(c));
      }
    };

    for (const cp of this.contactPoints) {
      if (cp.workspaceId !== workspaceId) continue;
      if ((phone && cp.kind === 'phone' && cp.normalizedValue === phone) ||
          (email && cp.kind === 'email' && cp.normalizedValue === email)) {
        const cust = this.customers.get(cp.customerId);
        if (cust) {
          push({
            entityType: 'customer', entityId: cust.id, displayName: cust.displayName,
            matchKind: cp.kind as 'phone' | 'email', maskedValue: cp.maskedValue, autoMerged: false,
          });
        }
      }
    }

    for (const rec of this.extensions.values()) {
      if (rec.extension.workspaceId !== workspaceId) continue;
      if (query.excludeLeadId && rec.extension.leadId === query.excludeLeadId) continue;
      const displayName = this.leadDisplayNames.get(`${workspaceId}:${rec.extension.leadId}`) ?? rec.extension.leadId;
      if (phone && rec.phoneNormalized === phone) {
        push({
          entityType: 'lead', entityId: rec.extension.leadId, displayName,
          matchKind: 'phone', maskedValue: rec.extension.phoneMasked ?? '***', autoMerged: false,
        });
      }
      if (email && rec.emailNormalized === email) {
        push({
          entityType: 'lead', entityId: rec.extension.leadId, displayName,
          matchKind: 'email', maskedValue: rec.extension.emailMasked ?? '***', autoMerged: false,
        });
      }
    }
    return out;
  }

  async listCustomers(
    workspaceId: string,
    options?: { readonly search?: string; readonly limit?: number; readonly authorizedSalesUserId?: string },
  ): Promise<readonly CrmCustomer[]> {
    const rawSearch = options?.search?.trim() ?? '';
    const normSearch = normalizeVietnameseSearchText(rawSearch);
    const lowerRaw = rawSearch.toLowerCase();
    const phoneDigits = phoneDigitVariants(rawSearch);
    const limit = Math.max(1, Math.min(5_000, options?.limit ?? 50));
    const list = [...this.customers.values()]
      .filter((c) => {
        if (c.workspaceId !== workspaceId) return false;
        if (!rawSearch) return true;
        if (normalizeVietnameseSearchText(c.displayName).includes(normSearch)) return true;
        if (c.displayName.toLowerCase().includes(lowerRaw)) return true;
        return this.contactPoints.some((cp) => {
          if (cp.workspaceId !== workspaceId || cp.customerId !== c.id) return false;
          if (cp.normalizedValue.toLowerCase().includes(lowerRaw)) return true;
          const cpDigits = cp.normalizedValue.replace(/[^0-9]/gu, '');
          return phoneDigits.some((d) => cpDigits.includes(d));
        });
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      .slice(0, limit);
    return list.map((customer) => {
      const contactPoints = this.contactPoints
        .filter((cp) => cp.workspaceId === workspaceId && cp.customerId === customer.id)
        .map(stripNormalized);
      const latestByLead = new Map<string, CrmCustomerLeadLinkRecord>();
      for (const rec of this.links.filter((l) => l.workspaceId === workspaceId && l.customerId === customer.id).slice().reverse()) {
        if (!latestByLead.has(rec.leadId)) latestByLead.set(rec.leadId, rec);
      }
      const linkedLeadIds = [...latestByLead.entries()].filter(([, r]) => r.action === 'link').map(([id]) => id);
      return Object.freeze({ ...customer, contactPoints: Object.freeze(contactPoints), linkedLeadIds: Object.freeze(linkedLeadIds) });
    });
  }

  async createCustomer(input: CreateCustomerStoreInput): Promise<CrmCustomerDetail> {
    const now = new Date().toISOString();
    const customer: CrmCustomer = Object.freeze({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      displayName: input.displayName,
      notes: input.notes,
      customFields: structuredClone(input.customFields),
      createdBy: input.actorId,
      createdAt: now,
      updatedAt: now,
    });
    this.customers.set(customer.id, customer);

    const createdPoints: CrmContactPoint[] = [];
    for (const cp of input.contactPoints) {
      const dup = this.contactPoints.find(
        (e) => e.workspaceId === input.workspaceId && e.customerId === customer.id &&
          e.kind === cp.kind && e.normalizedValue === cp.normalizedValue,
      );
      if (dup) {
        createdPoints.push(stripNormalized(dup));
        continue;
      }
      const stored: StoredContactPoint = Object.freeze({
        id: randomUUID(), workspaceId: input.workspaceId, customerId: customer.id,
        kind: cp.kind, normalizedValue: cp.normalizedValue, maskedValue: cp.maskedValue,
        isPrimary: cp.isPrimary, createdBy: input.actorId, createdAt: now,
      });
      this.contactPoints.push(stored);
      createdPoints.push(stripNormalized(stored));
    }
    return Object.freeze({ customer, contactPoints: createdPoints, linkedLeadIds: [], linkHistory: [], deals: [] });
  }

  async getCustomerDetail(workspaceId: string, customerId: string): Promise<CrmCustomerDetail | null> {
    const customer = this.customers.get(customerId);
    if (!customer || customer.workspaceId !== workspaceId) return null;

    const contactPoints = this.contactPoints
      .filter((cp) => cp.workspaceId === workspaceId && cp.customerId === customerId)
      .map(stripNormalized);
    const linkHistory = this.links
      .filter((l) => l.workspaceId === workspaceId && l.customerId === customerId)
      .slice()
      .reverse();

    const latestByLead = new Map<string, CrmCustomerLeadLinkRecord>();
    for (const rec of linkHistory) {
      if (!latestByLead.has(rec.leadId)) latestByLead.set(rec.leadId, rec);
    }
    const linkedLeadIds = [...latestByLead.entries()]
      .filter(([, rec]) => rec.action === 'link')
      .map(([leadId]) => leadId);
    const linkedSet = new Set(linkedLeadIds);
    const deals = [...this.deals.values()].filter(
      (d) => d.workspaceId === workspaceId && (d.customerId === customerId || linkedSet.has(d.leadId)),
    );
    return Object.freeze({ customer, contactPoints, linkedLeadIds, linkHistory, deals });
  }

  async linkCustomerLead(input: LinkCustomerLeadStoreInput): Promise<CrmCustomerLeadLinkRecord> {
    const customer = this.customers.get(input.customerId);
    if (!customer || customer.workspaceId !== input.workspaceId) {
      throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
    }
    const latest = this.latestLinkForLead(input.workspaceId, input.leadId);
    if (latest && latest.action === 'link') {
      throw new NativeCrmError(
        'LINK_CONFLICT',
        409,
        latest.customerId === input.customerId
          ? 'Lead is already linked to this customer'
          : 'Lead is already linked to another customer; unlink the existing association first',
      );
    }
    const record: CrmCustomerLeadLinkRecord = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, customerId: input.customerId, leadId: input.leadId,
      action: 'link', reason: input.reason, evidenceRef: input.evidenceRef,
      supersedesLinkId: latest?.id ?? null, actorId: input.actorId, recordedAt: new Date().toISOString(),
    });
    this.links.push(record);
    return record;
  }

  async unlinkCustomerLead(input: UnlinkCustomerLeadStoreInput): Promise<CrmCustomerLeadLinkRecord> {
    const customer = this.customers.get(input.customerId);
    if (!customer || customer.workspaceId !== input.workspaceId) {
      throw new NativeCrmError('CUSTOMER_NOT_FOUND', 404, 'Customer not found');
    }
    const latest = [...this.links]
      .reverse()
      .find((l) => l.workspaceId === input.workspaceId && l.customerId === input.customerId && l.leadId === input.leadId);
    if (!latest || latest.action !== 'link') {
      throw new NativeCrmError('LINK_NOT_FOUND', 404, 'No active customer-lead link found to unlink');
    }
    const record: CrmCustomerLeadLinkRecord = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, customerId: input.customerId, leadId: input.leadId,
      action: 'unlink', reason: input.reason, evidenceRef: null,
      supersedesLinkId: latest.id, actorId: input.actorId, recordedAt: new Date().toISOString(),
    });
    this.links.push(record);
    return record;
  }

  async getActiveLinkedCustomerForLead(
    workspaceId: string,
    leadId: string,
  ): Promise<{ readonly customer: CrmCustomer; readonly link: CrmCustomerLeadLinkRecord } | null> {
    const latest = this.latestLinkForLead(workspaceId, leadId);
    if (!latest || latest.action !== 'link') return null;
    const customer = this.customers.get(latest.customerId);
    return customer && customer.workspaceId === workspaceId ? Object.freeze({ customer, link: latest }) : null;
  }

  async listDeals(workspaceId: string, query: ListDealsStoreQuery = {}): Promise<readonly CrmDeal[]> {
    return [...this.deals.values()]
      .filter((d) =>
        d.workspaceId === workspaceId &&
        (!query.pipelineId || d.pipelineId === query.pipelineId) &&
        (!query.stageKey || d.stageKey === query.stageKey) &&
        (!query.leadId || d.leadId === query.leadId) &&
        (!query.branchId || d.branchId === query.branchId) &&
        (!query.subStatusCategory || (d.subStatusCategory ?? 'active') === query.subStatusCategory),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }

  async getDeal(workspaceId: string, dealId: string): Promise<CrmDeal | null> {
    const deal = this.deals.get(dealId);
    return deal && deal.workspaceId === workspaceId ? deal : null;
  }

  async createDeal(input: CreateDealStoreInput): Promise<CrmDeal> {
    const now = new Date().toISOString();
    const subStatusCategory = input.subStatusCategory ?? 'active';
    const subStatusReason =
      input.subStatusReason && input.subStatusReason.trim() ? input.subStatusReason.trim() : null;
    const episodeKind = input.episodeKind ?? 'initial';
    const deal: CrmDeal = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, leadId: input.leadId,
      customerId: input.customerId, productId: input.productId, pipelineId: input.pipelineId,
      stageKey: input.stageKey, title: input.title, expectedValueMinor: input.expectedValueMinor,
      currency: input.currency, customFieldValues: structuredClone(input.customFieldValues),
      createdBy: input.actorId, createdAt: now, updatedAt: now,
      subStatusCategory, subStatusReason, stageEnteredAt: now,
      branchId: input.branchId ?? null, episodeKind, parentDealId: input.parentDealId ?? null,
      ownerUserId: input.ownerUserId ?? null, expectedCloseDate: input.expectedCloseDate ?? null, forecastCategory: input.forecastCategory ?? 'pipeline', alternativeGroupId: input.alternativeGroupId ?? null,
    });
    this.deals.set(deal.id, deal);
    this.stageHistory.push(Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, dealId: deal.id, pipelineId: deal.pipelineId,
      fromStageKey: null, toStageKey: deal.stageKey, reason: input.reason ?? 'deal created',
      actorId: input.actorId, recordedAt: now, fromSubStatusCategory: null,
      toSubStatusCategory: subStatusCategory, toSubStatusReason: subStatusReason,
      configVersion: input.configVersion ?? 1, unknownExceptions: Object.freeze({}),
    }));
    return deal;
  }

  async moveDealStage(
    input: MoveDealStageStoreInput,
  ): Promise<{ readonly deal: CrmDeal; readonly historyEntry: CrmDealStageHistoryEntry }> {
    const existing = this.deals.get(input.dealId);
    if (!existing || existing.workspaceId !== input.workspaceId) {
      throw new NativeCrmError('DEAL_NOT_FOUND', 404, 'Deal not found');
    }
    const now = new Date().toISOString();
    const prevSubStatus = existing.subStatusCategory ?? 'active';
    const nextSubStatus = input.subStatusCategory ?? prevSubStatus;
    const nextSubReason =
      input.subStatusReason !== undefined
        ? (input.subStatusReason && input.subStatusReason.trim() ? input.subStatusReason.trim() : null)
        : (input.subStatusCategory === 'active' ? null : (existing.subStatusReason ?? null));
    const stageChanged = existing.stageKey !== input.stageKey;
    const deal: CrmDeal = Object.freeze({
      ...existing,
      stageKey: input.stageKey,
      subStatusCategory: nextSubStatus,
      subStatusReason: nextSubReason,
      customFieldValues: { ...existing.customFieldValues, ...(input.customFieldUpdates ?? {}) },
      stageEnteredAt: stageChanged ? now : (existing.stageEnteredAt ?? existing.updatedAt),
      updatedAt: now,
    });
    this.deals.set(deal.id, deal);
    const historyEntry: CrmDealStageHistoryEntry = Object.freeze({
      id: randomUUID(), workspaceId: input.workspaceId, dealId: deal.id, pipelineId: deal.pipelineId,
      fromStageKey: existing.stageKey, toStageKey: input.stageKey, reason: input.reason,
      actorId: input.actorId, recordedAt: now, fromSubStatusCategory: prevSubStatus,
      toSubStatusCategory: nextSubStatus, toSubStatusReason: nextSubReason,
      configVersion: input.configVersion ?? 1,
      unknownExceptions: Object.freeze({ ...(input.unknownExceptions ?? {}) }),
    });
    this.stageHistory.push(historyEntry);
    return Object.freeze({ deal, historyEntry });
  }

  async listDealStageHistory(workspaceId: string, dealId: string): Promise<readonly CrmDealStageHistoryEntry[]> {
    return this.stageHistory.filter((h) => h.workspaceId === workspaceId && h.dealId === dealId);
  }

  async listAllDealStageHistoryForPipeline(
    workspaceId: string,
    pipelineId: string,
  ): Promise<readonly CrmDealStageHistoryEntry[]> {
    return this.stageHistory.filter((h) => h.workspaceId === workspaceId && h.pipelineId === pipelineId);
  }

  async findCommittedCsvBatch(workspaceId: string, idempotencyKey: string): Promise<Record<string, unknown> | null> {
    return this.csvBatches.get(`${workspaceId}:${idempotencyKey}`) ?? null;
  }
  async saveCommittedCsvBatch(input: { readonly workspaceId: string; readonly idempotencyKey: string; readonly result: Record<string, unknown> }): Promise<void> {
    if (!this.csvBatches.has(`${input.workspaceId}:${input.idempotencyKey}`)) this.csvBatches.set(`${input.workspaceId}:${input.idempotencyKey}`, input.result);
  }

  private latestLinkForLead(workspaceId: string, leadId: string): CrmCustomerLeadLinkRecord | undefined {
    for (let i = this.links.length - 1; i >= 0; i -= 1) {
      const item = this.links[i];
      if (item.workspaceId === workspaceId && item.leadId === leadId) return item;
    }
    return undefined;
  }
}
