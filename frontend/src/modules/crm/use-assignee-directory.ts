import { useEffect, useMemo, useState } from 'react';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  buildAssigneeDirectory,
  type AuthorizedAssigneeEntry,
} from './assignee-display';

/**
 * Loads the authorized workspace assignee directory from `/v1/pilot/assignees`
 * (fail-closed: skipped for viewer/unauthenticated sessions and never redirects on 403/404).
 */
export function useAssigneeDirectory(): ReadonlyMap<string, AuthorizedAssigneeEntry> {
  const { session, generation } = useSession();
  const canQuery = Boolean(session.authenticated) && NorthStartPermissionProvider.canIntake(session);
  const [items, setItems] = useState<readonly AuthorizedAssigneeEntry[]>([]);

  useEffect(() => {
    if (!canQuery) {
      setItems([]);
      return;
    }
    let alive = true;
    const controller = new AbortController();
    northStart
      .request<{ items?: readonly AuthorizedAssigneeEntry[] }>('/v1/pilot/assignees', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(res => {
        if (alive) setItems(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {
        if (alive) setItems([]);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [canQuery, generation]);

  return useMemo(
    () => buildAssigneeDirectory(items, session.context),
    [items, session.context?.userId, session.context?.displayName, session.context?.role],
  );
}
