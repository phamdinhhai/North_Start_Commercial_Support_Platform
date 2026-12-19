import { useEffect, useState } from 'react';
import { HttpError } from 'ra-core';
import { northStart } from '@/providers/north-start';
import type { ConnectionJobsSummary } from './ConnectionJobsPanel';
import {
  CATALOG_SHOWCASE_ITEMS,
  classifyConnectionShowcaseKey,
  findEligibleAlternativeConnectors,
  isConnectorExecutionBlocked,
  isGoogleAdsSidecarReady,
  normalizeProviderFamilyKey,
  resolveRecommendedConnectorId,
  type CatalogShowcaseItem,
  type ConnectorBlockerSummary,
  type ConnectorEligibilityEntry,
  type ConnectorEligibilityState,
  type IntegrationEligibilityResponse,
  type ProviderEligibilitySummary,
  type WorkspaceEligibilityConnection,
} from './epx-recommendation';

export {
  CATALOG_SHOWCASE_ITEMS,
  classifyConnectionShowcaseKey,
  findEligibleAlternativeConnectors,
  isConnectorExecutionBlocked,
  isGoogleAdsSidecarReady,
  normalizeProviderFamilyKey,
  resolveRecommendedConnectorId,
  type CatalogShowcaseItem,
  type ConnectorBlockerSummary,
  type ConnectorEligibilityEntry,
  type ConnectorEligibilityState,
  type IntegrationEligibilityResponse,
  type ProviderEligibilitySummary,
  type WorkspaceEligibilityConnection,
};

export interface IntegrationEligibilityState {
  readonly data: IntegrationEligibilityResponse | null;
  readonly loading: boolean;
  readonly available: boolean;
}

export function useIntegrationEligibility(
  enabled: boolean,
  revision: number,
  expectedWorkspaceId?: string,
): IntegrationEligibilityState {
  const [state, setState] = useState<IntegrationEligibilityState>({
    data: null,
    loading: enabled,
    available: false,
  });

  useEffect(() => {
    if (!enabled) {
      setState({ data: null, loading: false, available: false });
      return;
    }
    let alive = true;
    const controller = new AbortController();
    const ticket = northStart.generation;
    setState((prev) => ({ ...prev, loading: true }));
    northStart
      .request<IntegrationEligibilityResponse>('/v1/integrations/eligibility', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((res) => {
        if (!alive || ticket !== northStart.generation) return;
        if (expectedWorkspaceId && res.workspaceId && res.workspaceId !== expectedWorkspaceId) {
          setState({ data: null, loading: false, available: false });
          return;
        }
        setState({ data: res, loading: false, available: true });
      })
      .catch((cause) => {
        if (!alive || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setState({ data: null, loading: false, available: false });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [enabled, revision, expectedWorkspaceId]);

  return state;
}

export interface WorkspaceConnectionsState {
  readonly items: readonly ConnectionJobsSummary[];
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string | null;
}

export function useWorkspaceConnections(
  isAdmin: boolean,
  revision: number,
): WorkspaceConnectionsState {
  const [state, setState] = useState<WorkspaceConnectionsState>({
    items: [],
    loaded: false,
    loading: isAdmin,
    error: null,
  });

  useEffect(() => {
    if (!isAdmin) {
      setState({ items: [], loaded: false, loading: false, error: null });
      return;
    }
    let alive = true;
    const controller = new AbortController();
    const ticket = northStart.generation;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    northStart
      .request<{ items?: readonly ConnectionJobsSummary[] }>('/v1/source-integrations/connections', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((res) => {
        if (!alive || ticket !== northStart.generation) return;
        setState({ items: res.items ?? [], loaded: true, loading: false, error: null });
      })
      .catch((cause) => {
        if (!alive || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        if (cause instanceof HttpError && (cause.status === 404 || cause.status === 403)) {
          setState({ items: [], loaded: true, loading: false, error: null });
          return;
        }
        setState({
          items: [],
          loaded: false,
          loading: false,
          error: cause instanceof Error ? cause.message : 'Không tải được danh sách kết nối.',
        });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [isAdmin, revision]);

  return state;
}

export function toConnectionSummariesFromEligibility(
  eligibility: IntegrationEligibilityResponse | null,
): readonly ConnectionJobsSummary[] {
  if (!eligibility?.workspaceConnections?.length) return [];
  return eligibility.workspaceConnections.map((c) => ({
    id: c.connectionId,
    provider: c.provider,
    route: c.route,
    pageId: c.resourceId,
    status: c.status,
    dataOrigin: c.isSynthetic ? 'synthetic' : 'live',
    delivery: { receiptCount: c.receiptCount, quarantineCount: 0, lastReceiptAt: c.lastReceiptAt },
  }));
}

export function resolveProviderActiveCount(params: {
  readonly showcaseKey?: string;
  readonly providerId: string;
  readonly workspaceConnections?: readonly ConnectionJobsSummary[];
  readonly workspaceConnectionsLoaded?: boolean;
  readonly eligibility?: IntegrationEligibilityResponse | null;
}): number {
  if (params.eligibility) {
    const includeSynthetic = params.eligibility.providerExecutionMode === 'synthetic';
    const eligibleRows = params.eligibility.workspaceConnections.filter(
      (c) => c.status === 'active' && (!c.isSynthetic || includeSynthetic),
    );
    if (params.showcaseKey) {
      return eligibleRows.filter((c) => classifyConnectionShowcaseKey(c) === params.showcaseKey).length;
    }
    const family = normalizeProviderFamilyKey(params.providerId);
    return eligibleRows.filter((c) => normalizeProviderFamilyKey(c.provider) === family).length;
  }
  if (params.workspaceConnectionsLoaded && params.workspaceConnections) {
    if (params.showcaseKey) {
      return params.workspaceConnections.filter(
        (c) => c.status === 'active' && classifyConnectionShowcaseKey(c) === params.showcaseKey,
      ).length;
    }
    const family = normalizeProviderFamilyKey(params.providerId);
    return params.workspaceConnections.filter(
      (c) => c.status === 'active' && normalizeProviderFamilyKey(c.provider) === family,
    ).length;
  }
  return 0;
}
