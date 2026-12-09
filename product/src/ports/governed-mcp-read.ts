export type GovernedMcpRead = (
  url: string,
  token: string,
  method: 'initialize' | 'tools/list' | 'tools/call',
  params: Readonly<Record<string, unknown>>,
) => Promise<Record<string, unknown>>;
