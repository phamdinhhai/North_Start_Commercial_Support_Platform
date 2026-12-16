import type { AuthContext } from '../../ports/auth';
import type { CopilotThreadRecord, CopilotThreadStore, CopilotThreadTurn } from '../../ports/copilot-thread-store';

export class InMemoryCopilotThreadStore implements CopilotThreadStore {
  readonly durable = false;
  private readonly threads = new Map<string, CopilotThreadRecord>();

  async begin(): Promise<string> { return 'memory'; }

  async load(actor: AuthContext, threadId: string): Promise<CopilotThreadRecord | undefined> {
    const thread = this.threads.get(threadId);
    return thread && thread.workspaceId === actor.workspaceId && thread.userId === actor.userId &&
      thread.ownerRole === actor.role ? thread : undefined;
  }

  async list(actor: AuthContext): Promise<readonly CopilotThreadRecord[]> {
    return [...this.threads.values()]
      .filter(thread => thread.workspaceId === actor.workspaceId && thread.userId === actor.userId && thread.ownerRole === actor.role)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 50);
  }

  async append(actor: AuthContext, _grantId: string, thread: CopilotThreadRecord, turn: CopilotThreadTurn): Promise<boolean> {
    const current = this.threads.get(thread.threadId);
    if (current && (current.archived || current.workspaceId !== actor.workspaceId || current.userId !== actor.userId ||
        current.ownerRole !== actor.role)) return false;
    if ((current?.turns.at(-1)?.turnNumber ?? 0) + 1 !== turn.turnNumber) return false;
    if (this.threads.size >= 200 && !current) {
      const oldest = this.threads.keys().next().value;
      if (oldest) this.threads.delete(oldest);
    }
    this.threads.set(thread.threadId, { ...thread, updatedAt: turn.createdAt, turns: [...thread.turns.slice(-19), turn] });
    return true;
  }

  async archive(actor: AuthContext, threadId: string, archived: boolean): Promise<boolean> {
    const thread = await this.load(actor, threadId);
    if (!thread || this.threads.get(threadId) !== thread) return false;
    this.threads.set(threadId, { ...thread, archived });
    return true;
  }

  async delete(actor: AuthContext, threadId: string): Promise<boolean> {
    const thread = await this.load(actor, threadId);
    return !!thread && this.threads.get(threadId) === thread && this.threads.delete(threadId);
  }
}
