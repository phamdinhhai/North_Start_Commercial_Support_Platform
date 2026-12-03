interface FixtureClient {
  readonly pid: number | null;
  readonly serverVersion: unknown;
  readonly serverCapabilities: unknown;
  list(): Promise<{ readonly tools: readonly unknown[] }>;
  invoke(name: string, args: Readonly<Record<string, unknown>>): Promise<unknown>;
  close(): Promise<void>;
}

export function connectPosFixtureClient(env: NodeJS.ProcessEnv): Promise<FixtureClient>;
