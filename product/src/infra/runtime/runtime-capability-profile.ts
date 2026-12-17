export function commercialStableEnabled(env: NodeJS.ProcessEnv): boolean {
  const profile = env.NORTH_START_CAPABILITY_PROFILE;
  if (profile === undefined) return false;
  if (profile !== 'commercial_stable') throw new Error('CAPABILITY_PROFILE_INVALID');
  return true;
}

export function validateCommercialStableConfig(env: NodeJS.ProcessEnv): void {
  if (!commercialStableEnabled(env)) return;
  if ((env.MODEL_PROVIDER_MODE ?? 'disabled') !== 'disabled' ||
      (env.WORKFLOW_AUTOMATION_WORKER_ENABLED ?? 'false') !== 'false' ||
      env.WORKFLOW_AUTOMATION_WORKER_WORKSPACES?.trim() ||
      (env.ASSERTION_DELIVERY_ENABLED ?? 'false') !== 'false') {
    throw new Error('CAPABILITY_PROFILE_CONFIG_CONFLICT');
  }
}

export function assertSyncWorkerAllowed(env: NodeJS.ProcessEnv): void {
  if (commercialStableEnabled(env)) throw new Error('CAPABILITY_DISABLED');
}
