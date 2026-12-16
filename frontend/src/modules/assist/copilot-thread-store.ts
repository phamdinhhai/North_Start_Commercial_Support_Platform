/**
 * Workspace- and user-scoped Copilot thread persistence (PDX-05 / GR03-J22).
 * Stores ONLY non-secret conversation UI state (questions, grounded replies, context route)
 * keyed by workspaceId + userId so turns survive navigation and page reload without cross-tenant leakage.
 */

export interface StoredCopilotCitation {
  readonly sourceId: string;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

export interface StoredCopilotAction {
  readonly label: string;
  readonly route: string;
  readonly actionType: 'navigate' | 'run_agent' | 'review_proposals';
}

export interface StoredCopilotTrace {
  readonly traceId: string;
  readonly skillId: string;
  readonly version: string;
  readonly durationMs: number;
  readonly authorityLevel: string;
}

export interface StoredCopilotReply {
  readonly status?: string;
  readonly threadId?: string;
  readonly turnNumber?: number;
  readonly answer: string;
  readonly intent: string;
  readonly sufficiencyStatus: string;
  readonly skillsUsed: readonly string[];
  readonly trace?: StoredCopilotTrace;
  readonly artifact?: Readonly<Record<string, unknown>>;
  readonly citations: readonly StoredCopilotCitation[];
  readonly suggestedActions: readonly StoredCopilotAction[];
  readonly routeProvider: string;
}

export interface StoredCopilotTurn {
  readonly question: string;
  readonly reply: StoredCopilotReply;
  readonly askedAt: string;
}

export interface StoredCopilotThread {
  readonly id: string;
  readonly title: string;
  readonly contextLabel: string;
  readonly route: string;
  readonly updatedAt: string;
  readonly turns: readonly StoredCopilotTurn[];
}

interface PersistedCopilotState {
  readonly activeThreadId: string | null;
  readonly panelOpen: boolean;
  readonly threads: readonly StoredCopilotThread[];
}

const KEY_PREFIX = 'ns.pdx.copilot.v1:';
const MAX_THREADS = 12;
const MAX_TURNS_PER_THREAD = 20;

function storageKey(workspaceId?: string, userId?: string): string | null {
  const ws = (workspaceId ?? '').trim();
  const uid = (userId ?? '').trim();
  if (!ws || !uid) return null;
  return `${KEY_PREFIX}${ws}:${uid}`;
}

export function resolveRouteContextLabel(pathname: string): string {
  if (pathname.startsWith('/ads')) return 'Marketing';
  if (pathname.startsWith('/inbox')) return 'Hộp thư';
  if (pathname.startsWith('/leads')) return 'Khách tiềm năng';
  if (pathname.startsWith('/customers')) return 'Khách hàng 360';
  if (pathname.startsWith('/pipeline')) return 'Bán hàng';
  if (pathname.startsWith('/tasks')) return 'Công việc';
  if (pathname.startsWith('/knowledge')) return 'Kho tri thức';
  if (pathname.startsWith('/operations')) return 'Tự động hóa & SLA';
  if (pathname.startsWith('/integrations')) return 'Tích hợp';
  if (pathname.startsWith('/intelligence') || pathname.startsWith('/reports')) return 'Phân tích';
  if (pathname.startsWith('/ai-center')) return 'AI Workspace';
  return 'Tổng quan';
}

export function loadCopilotState(workspaceId?: string, userId?: string): PersistedCopilotState {
  const empty: PersistedCopilotState = { activeThreadId: null, panelOpen: false, threads: [] };
  const key = storageKey(workspaceId, userId);
  if (!key || typeof window === 'undefined') return empty;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PersistedCopilotState>;
    const threads = Array.isArray(parsed.threads) ? parsed.threads.slice(0, MAX_THREADS) : [];
    return {
      activeThreadId: typeof parsed.activeThreadId === 'string' ? parsed.activeThreadId : threads[0]?.id ?? null,
      panelOpen: Boolean(parsed.panelOpen),
      threads,
    };
  } catch {
    return empty;
  }
}

export function saveCopilotState(
  workspaceId: string | undefined,
  userId: string | undefined,
  next: PersistedCopilotState,
): void {
  const key = storageKey(workspaceId, userId);
  if (!key || typeof window === 'undefined') return;
  try {
    const bounded: PersistedCopilotState = {
      activeThreadId: next.activeThreadId,
      panelOpen: next.panelOpen,
      threads: next.threads.slice(0, MAX_THREADS).map((t) => ({
        ...t,
        turns: t.turns.slice(-MAX_TURNS_PER_THREAD),
      })),
    };
    window.sessionStorage.setItem(key, JSON.stringify(bounded));
  } catch {
    // Ignore storage quota/privacy mode failures safely.
  }
}

export function extractArtifactTable(artifact?: Readonly<Record<string, unknown>>): {
  readonly title?: string;
  readonly columns: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
} | null {
  if (!artifact) return null;
  const cols = artifact.columns;
  const rows = artifact.rows;
  if (!Array.isArray(cols) || !Array.isArray(rows) || cols.length === 0 || rows.length === 0) return null;
  return {
    title: typeof artifact.title === 'string' ? artifact.title : undefined,
    columns: cols.map(String),
    rows: rows.filter(Array.isArray).map((r) => (r as unknown[]).map(String)),
  };
}
