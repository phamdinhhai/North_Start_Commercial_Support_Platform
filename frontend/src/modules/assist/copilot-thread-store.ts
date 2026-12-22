import { northStart } from '@/providers/north-start';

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
  readonly turnCount: number;
  readonly archived?: boolean;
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

interface ApiThread {
  readonly threadId: string;
  readonly route: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly turnCount: number;
  readonly archived: boolean;
}

type ApiThreadDetail = ApiThread & {
  readonly turns: ReadonlyArray<StoredCopilotReply & {
    readonly question: string;
    readonly createdAt: string;
  }>;
};

const endpoint = '/v1/ai-center/copilot/threads';
const scoped = { redirectOnForbidden: false } as const;

function mapThread(thread: ApiThread): StoredCopilotThread {
  return { ...thread, id: thread.threadId, contextLabel: resolveRouteContextLabel(thread.route), turns: [] };
}

/** Remove the old client snapshots without reading or uploading their contents. */
export function clearInterimCopilotCache(): void {
  try {
    const storage = window.sessionStorage;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith('ns.pdx.copilot.v1:')) storage.removeItem(key);
    }
  } catch {
    // Browser storage may be blocked.
  }
}

export async function listCopilotThreads(): Promise<StoredCopilotThread[]> {
  const { items } = await northStart.request<{ items: ApiThread[] }>(endpoint, scoped);
  return items.map(mapThread);
}

export async function getCopilotThread(id: string): Promise<StoredCopilotThread> {
  const detail = await northStart.request<ApiThreadDetail>(`${endpoint}/${encodeURIComponent(id)}`, scoped);
  return { ...mapThread(detail), turns: detail.turns.map(turn => ({
    question: turn.question, askedAt: turn.createdAt, reply: turn,
  })) };
}

export async function archiveCopilotThread(id: string, archived: boolean): Promise<void> {
  await northStart.request(`${endpoint}/${encodeURIComponent(id)}/archive`, {
    ...scoped, method: 'POST', body: JSON.stringify({ archived }),
  });
}

export async function deleteCopilotThread(id: string): Promise<void> {
  await northStart.request(`${endpoint}/${encodeURIComponent(id)}`, { ...scoped, method: 'DELETE' });
}

export async function submitCopilotTurn(
  question: string, route: string, threadId?: string, signal?: AbortSignal, intelligenceMode?: 'fast' | 'balanced' | 'deep' | 'research',
): Promise<{ id: string; turn: StoredCopilotTurn }> {
  const reply = await northStart.request<StoredCopilotReply>('/v1/ai-center/copilot/ask', {
    ...scoped,
    method: 'POST',
    body: JSON.stringify({ question, route, threadId, ...(intelligenceMode ? { intelligenceMode } : {}) }),
    signal,
  });
  if (!reply.threadId) throw new Error('Phản hồi thiếu cuộc trò chuyện.');
  return { id: reply.threadId, turn: { question, reply, askedAt: new Date().toISOString() } };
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
