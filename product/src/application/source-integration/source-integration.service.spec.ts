import { describe,it,expect,vi } from 'vitest';
import { SourceIntegrationService, sourceEvidenceView } from './source-integration.service';
import { validateSourceObservation } from './validation';
import type { SourceIntegrationStore,SourceObservation } from '../../ports/source-observation';
import type { AuthContext } from '../../ports/auth';
export const observation=():SourceObservation=>({schemaVersion:1,accountId:'p',provider:'pancake',route:'pancake-synthetic',synthetic:true,sourceAuthority:'synthetic_fixture',completeness:'UNKNOWN',verification:'UNVERIFIED',receiptId:'r',native:{system:'meta',pageId:'p',conversationId:null,messageId:'m',eventId:null,revision:null},observedAt:'2026-11-20T00:00:00Z',occurredAt:null,lifecycle:'upsert-observed',displayName:'Invented episode',rawPayload:{utterance:'Invented message',speaker:'customer',original:{id:'m'}}});
const ctx:AuthContext={workspaceId:'synthetic',userId:'admin',role:'admin',isDemo:false};
describe('synthetic source application boundary',()=>{
  const store=()=>({intake:vi.fn(),evidence:vi.fn().mockResolvedValue([]),createConnection:vi.fn(),listConnections:vi.fn().mockResolvedValue([{id:'c',workspaceId:'synthetic',provider:'pancake',route:'pancake-synthetic',pageId:'p',status:'active',health:'SYNTHETIC_ONLY'}]),revokeConnection:vi.fn()}) satisfies SourceIntegrationStore;
  it('defaults off and denies every nonadmin mutation including demo admin',async()=>{
    const s=store();await expect(new SourceIntegrationService(s,vi.fn()).intake(ctx,'c',observation())).rejects.toMatchObject({status:404});
    const service=new SourceIntegrationService(s,vi.fn(),true);
    for(const role of ['sales','viewer','manager'] as const)await expect(service.intake({...ctx,role},'c',observation())).rejects.toMatchObject({status:403});
    await expect(service.intake({...ctx,isDemo:true},'c',observation())).rejects.toMatchObject({status:403});expect(s.intake).not.toHaveBeenCalled();
  });
  it('requires lead authorization before any evidence reader and propagates refusal',async()=>{
    const s=store(),auth=vi.fn().mockRejectedValue(new Error('denied'));
    await expect(new SourceIntegrationService(s,auth,true).evidence(ctx,'lead')).rejects.toThrow('denied');expect(s.evidence).not.toHaveBeenCalled();
    auth.mockResolvedValue(undefined);await new SourceIntegrationService(s,auth,true).evidence(ctx,'lead');expect(s.evidence).toHaveBeenCalledWith('synthetic','lead','admin');
  });
  it('requires explicit human responsibility option and never puts it in adapter observation',async()=>{
    const s=store(),service=new SourceIntegrationService(s,vi.fn(),true),o=observation();
    await service.intake(ctx,'c',o);expect(s.intake).toHaveBeenLastCalledWith(ctx,'c',o,{claimResponsibility:false});
    await service.intake(ctx,'c',o,{claimResponsibility:true});expect(s.intake).toHaveBeenLastCalledWith(ctx,'c',o,{claimResponsibility:true});
    await expect(service.intake(ctx,'c',o,{claimResponsibility:'true'} as never)).rejects.toMatchObject({status:400});
  });
  it('validates a strict bounded synthetic schema; unknown native IDs remain explicit',()=>{
    expect(validateSourceObservation(observation()).native.conversationId).toBeNull();
    for(const change of [{synthetic:false},{sourceAuthority:'provider'},{verification:'VERIFIED'},{workspaceId:'other'},{confidence:1},{rawPayload:{...observation().rawPayload,utterance:'a'.repeat(16385)}}])expect(()=>validateSourceObservation({...observation(),...change})).toThrow('INPUT_INVALID');
    expect(()=>validateSourceObservation({...observation(),occurredAt:'2026-02-30T00:00:00Z'})).toThrow('INPUT_INVALID');
  });
  it('uses a scoped connection lookup beyond the bounded list and refuses impossible native origin before storage',async()=>{
    const s={...store(),getConnection:vi.fn().mockResolvedValue({id:'c',workspaceId:'synthetic',provider:'meta-page',route:'meta-page-synthetic',pageId:'p',status:'active',health:'SYNTHETIC_ONLY'})};
    const service=new SourceIntegrationService(s,vi.fn(),true),o={...observation(),provider:'meta-page',route:'meta-page-synthetic'};
    await service.intake(ctx,'c',o);expect(s.getConnection).toHaveBeenCalledWith('synthetic','c');expect(s.listConnections).not.toHaveBeenCalled();
    await expect(service.intake(ctx,'c',{...o,native:{...observation().native,system:'pancake'}})).rejects.toMatchObject({code:'SOURCE_NATIVE_INVALID'});
    await expect(service.intake(ctx,'c',{...o,native:{...observation().native,pageId:'forged'}})).rejects.toMatchObject({code:'SOURCE_NATIVE_INVALID'});
    s.getConnection.mockResolvedValue({...await s.getConnection(),status:'revoked'});
    await expect(service.intake(ctx,'c',o)).rejects.toMatchObject({code:'CONNECTION_REVOKED'});expect(s.intake).toHaveBeenCalledTimes(1);
  });
  it('preserves cursor options and unverified trust without requiring an active historical connection',async()=>{
    const s={...store(),evidencePage:vi.fn().mockResolvedValue({items:[],nextCursor:'cursor'})};
    const result=await new SourceIntegrationService(s,vi.fn(),true).evidence(ctx,'lead',{limit:2,cursor:'prior'});
    expect(s.evidencePage).toHaveBeenCalledWith('synthetic','lead','admin',{limit:2,cursor:'prior'});
    expect(result).toMatchObject({limit:2,nextCursor:'cursor',possiblyTruncated:true,verification:'UNVERIFIED',completeness:'UNKNOWN'});
    expect(s.listConnections).not.toHaveBeenCalled();
  });
  it('reads bounded native conversations through the scoped store and preserves UNKNOWN trust',async()=>{
    const s={...store(),conversationPage:vi.fn().mockResolvedValue({items:[{conversationId:'conv-1',connectionId:'connection-1',pageId:'page-1',provider:'pancake',messages:[{messageId:'m-1',conversationId:'conv-1',pageId:'page-1',observedAt:'2026-01-01T00:00:00.000Z',utterance:null,speaker:'unknown',receiptId:'r-1',verification:'UNVERIFIED',completeness:'UNKNOWN'}],completeness:'UNKNOWN',verification:'UNVERIFIED'}],nextCursor:null})};
    const result=await new SourceIntegrationService(s,vi.fn(),true).conversations(ctx,{limit:2});
    expect(s.conversationPage).toHaveBeenCalledWith('synthetic','admin',{limit:2,actorRole:'admin'});expect(result.items[0].messages[0].utterance).toBeNull();expect(result.items[0].verification).toBe('UNVERIFIED');
  });
  it('admits live pancake-page-api connections & observations while rejecting synthetic/live crossover and preserving envelope.isSynthetic',async()=>{
    const liveConn={id:'c-live',workspaceId:'synthetic',provider:'pancake' as const,route:'pancake-page-api' as const,pageId:'p-live',status:'active' as const,health:'LIVE_READ_ONLY' as const};
    const synthConn={id:'c-synth',workspaceId:'synthetic',provider:'pancake' as const,route:'pancake-synthetic' as const,pageId:'p-live',status:'active' as const,health:'SYNTHETIC_ONLY' as const};
    const s={...store(),createConnection:vi.fn().mockResolvedValue(liveConn),getConnection:vi.fn(async(_ws:string,id:string)=>id==='c-live'?liveConn:synthConn)};
    const service=new SourceIntegrationService(s,vi.fn(),true);

    await expect(service.createConnection(ctx,{provider:'pancake',route:'pancake-page-api',pageId:'p-live'})).resolves.toMatchObject({route:'pancake-page-api',health:'LIVE_READ_ONLY'});
    await expect(service.createConnection(ctx,{provider:'meta-page',route:'pancake-page-api',pageId:'p-live'})).rejects.toMatchObject({code:'INPUT_INVALID',status:400});

    const liveObs:SourceObservation={...observation(),provider:'pancake',route:'pancake-page-api',accountId:'p-live',synthetic:false,sourceAuthority:'authorized_live_api',native:{system:'pancake',pageId:'p-live',conversationId:'conv-1',messageId:'m-1',eventId:null,revision:null}};
    expect(validateSourceObservation(liveObs).synthetic).toBe(false);
    for(const mismatch of [
      {...liveObs,synthetic:true},
      {...liveObs,sourceAuthority:'synthetic_fixture'},
      {...liveObs,route:'pancake-synthetic'},
      {...observation(),synthetic:false},
      {...observation(),sourceAuthority:'authorized_live_api'},
    ])expect(()=>validateSourceObservation(mismatch)).toThrow('INPUT_INVALID');

    await service.intake(ctx,'c-live',liveObs);
    expect(s.intake).toHaveBeenLastCalledWith(ctx,'c-live',liveObs,{claimResponsibility:false});

    // Crossover rejections
    await expect(service.intake(ctx,'c-synth',liveObs)).rejects.toMatchObject({code:'SOURCE_SCOPE_MISMATCH',status:403});
    await expect(service.intake(ctx,'c-live',{...observation(),accountId:'p-live'})).rejects.toMatchObject({code:'SOURCE_TRUST_INVALID',status:400});

    const view=sourceEvidenceView({
      receipt:{receiptId:'r',connectionId:'c-live',leadId:'l',envelopeId:'e',disposition:'stored',quarantineReason:null,verification:'UNVERIFIED',completeness:'UNKNOWN'},
      observation:liveObs,
      envelope:{envelopeId:'e' as never,schemaVersion:1,workspaceId:'synthetic',connection:'c-live',externalRecordId:'r',externalEventType:'upsert-observed',sourceCapturedAt:'2026-11-20T00:00:00Z',ingestedAt:'2026-11-20T00:00:00Z',rawPayload:{utterance:'hi',speaker:'customer'},rawPayloadHash:'h',mappingStatus:'mapped',isSynthetic:false,acquisitionMode:'automatic_observation',acquisitionSource:'system'},
    });
    expect(view.envelope.isSynthetic).toBe(false);
    expect(view.trust.sourceAuthority).toBe('authorized_live_api');
    expect(view.trust.origin).toBe('EXTERNAL_PROVIDER_API');
    expect(view.trust.verification).toBe('UNVERIFIED');
  });
  it('admits 043 hubspot, pancake-pos-api, and live ads routes while enforcing synthetic/live mode separation', async () => {
    const s = { ...store(), createConnection: vi.fn(async (_c, input) => ({ id: 'c-new', workspaceId: 'synthetic', ...input, status: 'active' as const, health: 'LIVE_READ_ONLY' as const })) };
    const both = new SourceIntegrationService(s, vi.fn(), true, { synthetic: true, live: true });
    await expect(both.createConnection(ctx, { provider: 'hubspot', route: 'hubspot-private-app', pageId: '45678901' })).resolves.toMatchObject({ provider: 'hubspot', route: 'hubspot-private-app' });
    await expect(both.createConnection(ctx, { provider: 'hubspot', route: 'hubspot-synthetic', pageId: '45678901' })).resolves.toMatchObject({ provider: 'hubspot', route: 'hubspot-synthetic' });
    await expect(both.createConnection(ctx, { provider: 'pancake', route: 'pancake-pos-api', pageId: 'shop-1' })).resolves.toMatchObject({ provider: 'pancake', route: 'pancake-pos-api' });
    await expect(both.createConnection(ctx, { provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_1' })).resolves.toMatchObject({ provider: 'meta-ads', route: 'meta-ads-live' });
    await expect(both.createConnection(ctx, { provider: 'hubspot', route: 'pancake-pos-api', pageId: '45678901' })).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });

    const synthOnly = new SourceIntegrationService(s, vi.fn(), true, { synthetic: true, live: false });
    await expect(synthOnly.createConnection(ctx, { provider: 'hubspot', route: 'hubspot-private-app', pageId: '45678901' })).rejects.toMatchObject({ code: 'SOURCE_SCOPE_MISMATCH', status: 403 });
    await expect(synthOnly.createConnection(ctx, { provider: 'meta-ads', route: 'meta-ads-live', pageId: 'act_1' })).rejects.toMatchObject({ code: 'SOURCE_SCOPE_MISMATCH', status: 403 });
  });
  it('blocks retained Pancake Inbox fallback for demo, synthetic, or non-OIDC runtimes when disabled (GR02-E-02)', async () => {
    const conversationPage = vi.fn(async () => ({ items: [], nextCursor: null }));
    const hasRetainedPancakeInbox = vi.fn(async () => true);
    const s = { ...store(), conversationPage, hasRetainedPancakeInbox };
    const oidcEnv = {
      DEPLOYMENT_MODE: 'pilot',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER_URL: 'https://idp.example.test/realms/ns',
      OIDC_CLIENT_ID: 'ns-web',
      OIDC_AUDIENCE: 'ns-api',
      PROVIDER_EXECUTION_MODE: 'disabled',
    };
    const svc = new SourceIntegrationService(s, vi.fn(), false, { synthetic: false, live: false }, oidcEnv);

    // Demo session is always denied
    const demoCtx: AuthContext = { workspaceId: 'ws-live', userId: 'u-demo', role: 'admin', isDemo: true };
    expect(await svc.hasRetainedPancakeInbox(demoCtx)).toBe(false);
    await expect(svc.conversations(demoCtx)).rejects.toMatchObject({ code: 'SOURCE_INTEGRATION_DISABLED', status: 404 });

    // Synthetic-only env is always denied
    const synthSvc = new SourceIntegrationService(
      s, vi.fn(), false, { synthetic: false, live: false }, { ...oidcEnv, PILOT_SYNTHETIC_ONLY: 'true' },
    );
    const liveCtx: AuthContext = { workspaceId: 'ws-live', userId: 'u-admin', role: 'admin', isDemo: false };
    expect(await synthSvc.hasRetainedPancakeInbox(liveCtx)).toBe(false);
    await expect(synthSvc.conversations(liveCtx)).rejects.toMatchObject({ code: 'SOURCE_INTEGRATION_DISABLED', status: 404 });

    // Non-OIDC local runtime is denied
    const devSvc = new SourceIntegrationService(s, vi.fn(), false, { synthetic: false, live: false }, { DEPLOYMENT_MODE: 'local' });
    expect(await devSvc.hasRetainedPancakeInbox(liveCtx)).toBe(false);
    await expect(devSvc.conversations(liveCtx)).rejects.toMatchObject({ code: 'SOURCE_INTEGRATION_DISABLED', status: 404 });

    // Authenticated OIDC non-demo non-synthetic runtime is permitted
    expect(await svc.hasRetainedPancakeInbox(liveCtx)).toBe(true);
    await expect(svc.conversations(liveCtx)).resolves.toEqual({ items: [], nextCursor: null });
    expect(conversationPage).toHaveBeenCalledWith('ws-live', 'u-admin', expect.objectContaining({
      scopedPancakeConnectors: ['pancake-page-token-api', 'pancake-remote-mcp'],
    }));
  });
});
