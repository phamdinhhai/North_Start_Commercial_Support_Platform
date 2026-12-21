/** Port for transactional PostgreSQL execution used by Enterprise Governance services. */
export interface EnterpriseSqlExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<{ readonly rows: T[] }>;
}

export interface EnterpriseSqlDb extends EnterpriseSqlExecutor {
  withTransaction<T>(fn: (tx: EnterpriseSqlExecutor) => Promise<T>): Promise<T>;
}
