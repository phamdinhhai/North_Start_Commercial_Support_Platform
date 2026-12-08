import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  beginRemoteLoad,
  buildRemoteRequestKey,
  resolveRemoteError,
  resolveRemoteSuccess,
  selectVisibleRemoteState,
} from '../src/app/remote-state.ts';

const root = resolve(import.meta.dirname, '..');

test('useRemote state helpers preserve data only on same-path/same-generation revision refresh', () => {
  const initial = beginRemoteLoad({ loading: true }, '/v1/leads/1', 1);
  assert.deepEqual(initial, { data: undefined, loading: true, requestKey: '1:/v1/leads/1' });

  const loaded = resolveRemoteSuccess({ id: 'lead-1' }, '/v1/leads/1', 1);
  assert.deepEqual(loaded, { data: { id: 'lead-1' }, loading: false, requestKey: '1:/v1/leads/1' });
  assert.deepEqual(selectVisibleRemoteState(loaded, '/v1/leads/1', 1), {
    data: { id: 'lead-1' },
    error: undefined,
    loading: false,
  });

  // Same path and same generation (revision bump): keep previous data while reloading.
  const sameScopeRefresh = beginRemoteLoad(loaded, '/v1/leads/1', 1);
  assert.deepEqual(sameScopeRefresh, {
    data: { id: 'lead-1' },
    loading: true,
    requestKey: '1:/v1/leads/1',
  });
  assert.deepEqual(selectVisibleRemoteState(sameScopeRefresh, '/v1/leads/1', 1), {
    data: { id: 'lead-1' },
    error: undefined,
    loading: true,
  });

  // Path change: clear data immediately on render and in state transition.
  assert.deepEqual(selectVisibleRemoteState(loaded, '/v1/leads/2', 1), { loading: true });
  const pathChanged = beginRemoteLoad(loaded, '/v1/leads/2', 1);
  assert.deepEqual(pathChanged, {
    data: undefined,
    loading: true,
    requestKey: '1:/v1/leads/2',
  });

  // Session generation change: clear data immediately on render and in state transition.
  assert.deepEqual(selectVisibleRemoteState(loaded, '/v1/leads/1', 2), { loading: true });
  const generationChanged = beginRemoteLoad(loaded, '/v1/leads/1', 2);
  assert.deepEqual(generationChanged, {
    data: undefined,
    loading: true,
    requestKey: '2:/v1/leads/1',
  });

  // Null path: clear data and stop loading immediately.
  assert.deepEqual(selectVisibleRemoteState(loaded, null, 1), { loading: false });
  assert.deepEqual(beginRemoteLoad(loaded, null, 1), { loading: false });
  assert.equal(buildRemoteRequestKey(null, 1), undefined);

  // Error: never retain stale data from a prior successful response.
  const errored = resolveRemoteError(new Error('403 FORBIDDEN'), '/v1/leads/1', 1);
  assert.deepEqual(errored, {
    data: undefined,
    error: '403 FORBIDDEN',
    loading: false,
    requestKey: '1:/v1/leads/1',
  });
  assert.deepEqual(selectVisibleRemoteState(errored, '/v1/leads/1', 1), {
    data: undefined,
    error: '403 FORBIDDEN',
    loading: false,
  });
});

test('session identity includes syntheticOnly and sourceIntegration capability flags', () => {
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  assert.match(provider, /export const sessionIdentity=\(s:Session\)=>\[/);
  assert.match(provider, /Boolean\(s\.syntheticOnly\)/);
  assert.match(provider, /Boolean\(s\.sourceIntegration\)/);

  const fnMatch = provider.match(/export const sessionIdentity=\(s:Session\)=>\[[\s\S]*?\]\.join\(':'\);/);
  assert.ok(fnMatch, 'sessionIdentity must exist in north-start.tsx');
  const sessionIdentity = new Function(
    's',
    `return ${fnMatch[0].replace(/^export const sessionIdentity=\(s:Session\)=>/, '').replace(/;$/, '')};`,
  );

  const base = {
    authenticated: true,
    syntheticOnly: true,
    sourceIntegration: false,
    context: { workspaceId: 'ws-1', userId: 'u-1', role: 'admin' },
  };
  assert.notEqual(
    sessionIdentity(base),
    sessionIdentity({ ...base, syntheticOnly: false }),
    'changing syntheticOnly must rotate session identity',
  );
  assert.notEqual(
    sessionIdentity(base),
    sessionIdentity({ ...base, sourceIntegration: true }),
    'changing sourceIntegration must rotate session identity',
  );
  assert.equal(
    sessionIdentity({ ...base, syntheticOnly: undefined }),
    sessionIdentity({ ...base, syntheticOnly: false }),
    'undefined and false flags should normalize consistently',
  );
  assert.notEqual(
    sessionIdentity({ ...base, syntheticOnly: false, sourceIntegration: true, runtime: { dataClassification: 'real', providerExecutionMode: 'live' } }),
    sessionIdentity({ ...base, syntheticOnly: false, sourceIntegration: true, runtime: { dataClassification: 'synthetic', providerExecutionMode: 'synthetic' } }),
    'changing runtime dataClassification / providerExecutionMode must rotate session identity for cache safety',
  );
});

test('workspaceClassification returns real for live sourceIntegration with runtime.dataClassification=real and preserves syntheticOnly semantics (GR05-F06)', () => {
  const provider = readFileSync(resolve(root, 'src/providers/north-start.tsx'), 'utf8');
  const fnMatch = provider.match(/export const workspaceClassification\s*=\s*\(session:\s*Session\)(?::\s*[^=]+)?\s*=>\s*\{[\s\S]*?\n\};/);
  assert.ok(fnMatch, 'workspaceClassification must exist in north-start.tsx');
  const body = fnMatch[0]
    .replace(/^export const workspaceClassification\s*=\s*\(session:\s*Session\)(?::\s*[^=]+)?\s*=>\s*\{/, '')
    .replace(/\n\};$/, '');
  const workspaceClassification = new Function('session', body);

  // Live mode with sourceIntegration=true and runtime.dataClassification='real' MUST be 'real'
  assert.equal(
    workspaceClassification({
      authenticated: true,
      syntheticOnly: false,
      sourceIntegration: true,
      runtime: {
        version: '0.1.0',
        deploymentMode: 'pilot',
        authMode: 'oidc-live',
        providerExecutionMode: 'live',
        dataClassification: 'real',
      },
    }),
    'real',
  );

  // Live mode with providerExecutionMode='live' even if dataClassification is omitted MUST be 'real'
  assert.equal(
    workspaceClassification({
      authenticated: true,
      syntheticOnly: false,
      sourceIntegration: true,
      runtime: {
        version: '0.1.0',
        deploymentMode: 'pilot',
        authMode: 'oidc-live',
        providerExecutionMode: 'live',
      },
    }),
    'real',
  );

  // syntheticOnly=true MUST ALWAYS stay 'synthetic' even if runtime metadata disagrees
  assert.equal(
    workspaceClassification({
      authenticated: true,
      syntheticOnly: true,
      sourceIntegration: true,
      runtime: {
        version: '0.1.0',
        deploymentMode: 'pilot',
        authMode: 'oidc-live',
        providerExecutionMode: 'live',
        dataClassification: 'real',
      },
    }),
    'synthetic',
  );

  // runtime.dataClassification='synthetic' MUST return 'synthetic'
  assert.equal(
    workspaceClassification({
      authenticated: true,
      syntheticOnly: false,
      sourceIntegration: true,
      runtime: {
        version: '0.1.0',
        deploymentMode: 'development',
        authMode: 'oidc-fixture',
        providerExecutionMode: 'synthetic',
        dataClassification: 'synthetic',
      },
    }),
    'synthetic',
  );

  // Legacy/minimal session without runtime metadata preserves sourceIntegration fallback
  assert.equal(
    workspaceClassification({
      authenticated: true,
      syntheticOnly: false,
      sourceIntegration: true,
    }),
    'synthetic',
  );
  assert.equal(
    workspaceClassification({
      authenticated: true,
      syntheticOnly: false,
      sourceIntegration: false,
    }),
    'real',
  );
});

test('ConnectWizard hardens async generation checks, secret clearing, and non-blank live configure step', () => {
  const wizard = readFileSync(resolve(root, 'src/modules/integrations/ConnectWizard.tsx'), 'utf8');
  const fieldHelper = readFileSync(resolve(root, 'src/modules/integrations/ConnectorFieldInput.tsx'), 'utf8');
  const shared = readFileSync(resolve(root, 'src/app/shared.tsx'), 'utf8');

  // useRemote wires the pure state-transition helpers.
  assert.match(shared, /beginRemoteLoad\(prev,path,generation\)/);
  assert.match(shared, /resolveRemoteSuccess\(data,path,generation\)/);
  assert.match(shared, /resolveRemoteError<T>\(e,path,generation\)/);
  assert.match(shared, /selectVisibleRemoteState\(state,path,generation\)/);

  // ConnectWizard guards async createConnection and triggerInitialSync against stale generation, unmount, and epoch changes.
  assert.match(wizard, /const ticket = northStart\.generation;/);
  assert.match(wizard, /function isCurrentAsyncRun\(ticket: number, epoch: number\): boolean/);
  assert.match(wizard, /ticket === northStart\.generation && epoch === asyncEpochRef\.current/);
  assert.match(wizard, /if \(!isCurrentAsyncRun\(ticket, epoch\)\) return;/);
  assert.match(wizard, /if \(isCurrentAsyncRun\(ticket, epoch\)\) \{\s*setPending\(false\);\s*\}/);

  // Secret fields are cleared on success, failure, back navigation, close, and connector switch.
  assert.match(fieldHelper, /export function clearSecretFieldValues\(/);
  assert.match(wizard, /function clearSecrets\(\)/);
  assert.match(wizard, /function handleClose\(\)[\s\S]*?clearSecrets\(\);[\s\S]*?onClose\(\);/);
  assert.match(wizard, /function handleBackToPrerequisites\(\)[\s\S]*?clearSecrets\(\);/);
  assert.match(wizard, /catch \(cause\) \{[\s\S]*?clearSecrets\(\);/);

  // Configure step never renders blank when live-ready or lacking synthetic profile.
  assert.match(wizard, /data-testid="connect-wizard-live-fallback"/);
  assert.doesNotMatch(wizard, /\{step === 'configure' && syntheticProfile && \(/);
});
