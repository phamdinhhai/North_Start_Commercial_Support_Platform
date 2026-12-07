export interface RemoteState<T> {
  readonly data?: T;
  readonly error?: string;
  readonly loading: boolean;
  readonly requestKey?: string;
}

export function buildRemoteRequestKey(path: string | null, generation: number): string | undefined {
  return path ? `${generation}:${path}` : undefined;
}

export function beginRemoteLoad<T>(
  prev: RemoteState<T>,
  path: string | null,
  generation: number,
): RemoteState<T> {
  const nextKey = buildRemoteRequestKey(path, generation);
  if (!nextKey) {
    return { loading: false };
  }
  const sameScope = prev.requestKey === nextKey;
  return {
    data: sameScope ? prev.data : undefined,
    loading: true,
    requestKey: nextKey,
  };
}

export function resolveRemoteSuccess<T>(
  data: T,
  path: string,
  generation: number,
): RemoteState<T> {
  return {
    data,
    loading: false,
    requestKey: buildRemoteRequestKey(path, generation),
  };
}

export function resolveRemoteError<T>(
  error: unknown,
  path: string,
  generation: number,
): RemoteState<T> {
  const message = error instanceof Error ? error.message : String(error ?? 'Yêu cầu không thành công.');
  return {
    data: undefined,
    error: message,
    loading: false,
    requestKey: buildRemoteRequestKey(path, generation),
  };
}

export function selectVisibleRemoteState<T>(
  state: RemoteState<T>,
  path: string | null,
  generation: number,
): { readonly data?: T; readonly error?: string; readonly loading: boolean } {
  const expectedKey = buildRemoteRequestKey(path, generation);
  if (!expectedKey) {
    return { loading: false };
  }
  if (state.requestKey !== expectedKey) {
    return { loading: true };
  }
  return {
    data: state.data,
    error: state.error,
    loading: state.loading,
  };
}
