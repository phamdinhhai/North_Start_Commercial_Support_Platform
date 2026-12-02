import type { ClientRequest, IncomingMessage } from 'node:http';

export function parsePilotBackendOrigin(rawBackendUrl: string | undefined): string;
export function resolveDevProxyOrigin(
  requestOrigin: string | string[] | undefined,
  requestHost: string | string[] | undefined,
  backendOrigin: string,
): string | undefined;
export function alignDevProxyRequestOrigin(
  proxyReq: Pick<ClientRequest, 'setHeader'>,
  req: Pick<IncomingMessage, 'headers'>,
  backendOrigin: string,
): void;
