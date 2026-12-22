import { useEffect, useRef, useState } from 'react';
import {
  archiveCopilotThread,
  clearInterimCopilotCache,
  deleteCopilotThread,
  getCopilotThread,
  listCopilotThreads,
  resolveRouteContextLabel,
  submitCopilotTurn,
  type StoredCopilotThread,
} from './copilot-thread-store';

const unavailable = 'Không thể tải lịch sử trò chuyện.';

function historyErrorStatus(cause: unknown) {
  return cause && typeof cause === 'object' && 'status' in cause ? cause.status : undefined;
}

export function useCopilotHistory(enabled: boolean) {
  const [threads, setThreads] = useState<StoredCopilotThread[]>([]);
  const [active, setActive] = useState<StoredCopilotThread | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const version = useRef(0);

  useEffect(() => {
    clearInterimCopilotCache();
    if (!enabled) return;
    const ticket = ++version.current;
    setActive(null);
    setThreads([]);
    setError('');
    setLoading(true);
    void listCopilotThreads().then(async items => {
      if (ticket !== version.current) return;
      setThreads(items);
      const first = items.find(thread => !thread.archived);
      if (first) {
        const detail = await getCopilotThread(first.id);
        if (ticket === version.current) setActive(detail);
      }
    }).catch(cause => {
      if (ticket !== version.current) return;
      const status = historyErrorStatus(cause);
      if (status === 401 || status === 403 || status === 404) setThreads([]);
      setError(unavailable);
    }).finally(() => {
      if (ticket === version.current) setLoading(false);
    });
    return () => { version.current++; };
  }, [enabled]);

  function clear() {
    version.current++;
    setActive(null);
    setLoading(false);
    setError('');
  }

  async function select(id: string) {
    clear();
    const ticket = version.current;
    setLoading(true);
    try {
      const detail = await getCopilotThread(id);
      if (ticket === version.current) setActive(detail);
    } catch (cause) {
      if (ticket !== version.current) return;
      const status = historyErrorStatus(cause);
      if (status === 401 || status === 403) setThreads([]);
      else if (status === 404) setThreads(previous => previous.filter(thread => thread.id !== id));
      setError(unavailable);
    } finally {
      if (ticket === version.current) setLoading(false);
    }
  }

  async function submit(question: string, route: string, signal?: AbortSignal, intelligenceMode?: 'fast' | 'balanced' | 'deep' | 'research') {
    const ticket = version.current;
    try {
      const { id, turn } = await submitCopilotTurn(question, route, active?.id, signal, intelligenceMode);
      if (ticket !== version.current) return;
      const current = active?.id === id ? active : null;
      const next: StoredCopilotThread = {
        id,
        title: current?.title ?? 'Cuộc trò chuyện mới',
        contextLabel: current?.contextLabel ?? resolveRouteContextLabel(route),
        route: current?.route ?? route,
        updatedAt: turn.askedAt,
        turns: [...(current?.turns.slice(-19) ?? []), turn],
        turnCount: (current?.turnCount ?? 0) + 1,
      };
      setThreads(previous => [{ ...next, turns: [] }, ...previous.filter(thread => thread.id !== id)]);
      setActive(next);
    } catch (cause) {
      if (ticket === version.current && typeof cause === 'object' && cause && 'status' in cause) {
        if (cause.status === 401 || cause.status === 403) {
          clear();
          setThreads([]);
        } else if (cause.status === 404) {
          const staleId = active?.id;
          clear();
          if (staleId) setThreads(prev => prev.filter(thread => thread.id !== staleId));
        } else if (cause.status === 409) {
          clear();
        }
      }
      throw cause;
    }
  }

  async function updateActive(action: 'archive' | 'restore' | 'delete') {
    if (!active) return;
    const id = active.id;
    const ticket = version.current;
    try {
      if (action === 'delete') await deleteCopilotThread(id);
      else await archiveCopilotThread(id, action === 'archive');
      if (ticket !== version.current) return;
      setThreads(previous => action === 'delete' ? previous.filter(thread => thread.id !== id) :
        previous.map(thread => thread.id === id ? { ...thread, archived: action === 'archive' } : thread));
      if (action === 'delete') {
        clear();
      } else {
        setActive(prev => (prev && prev.id === id ? { ...prev, archived: action === 'archive' } : prev));
      }
    } catch {
      if (ticket === version.current) {
        clear();
        setError('Không thể cập nhật cuộc trò chuyện.');
      }
    }
  }

  return { active, threads, error, loading, select, clear, submit, updateActive };
}
