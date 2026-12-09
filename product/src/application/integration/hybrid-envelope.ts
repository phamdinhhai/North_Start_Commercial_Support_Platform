import {createHash} from 'node:crypto';
import {apiFixtureTarget, isApiFixtureSurface, isMetaPageMessagingSurface, type Enrollment, type IntegrationProviderSurface, type Upload} from '../../ports/integration';
import type {HybridObservationEnvelope, HybridNativeIdentity, HybridProvider} from '../../ports/hybrid-observation';

const systems: Record<IntegrationProviderSurface, HybridProvider> = {
 'pancake-conversations': 'pancake', 'meta-ads': 'meta_ads', 'hubspot-crm': 'hubspot',
 'tiktok-marketing': 'tiktok_marketing', 'google-ads': 'google_ads', 'pancake-pos': 'pancake_pos', 'zalo-oa': 'zalo_oa',
 'meta-page-conversations': 'meta_page_messaging', 'meta-page-message-history': 'meta_page_messaging',
 'meta-lead-ads': 'meta_lead_ads', 'meta-lead-forms': 'meta_lead_ads',
 'tiktok-campaigns': 'tiktok_marketing', 'tiktok-ad-groups': 'tiktok_marketing', 'tiktok-ads': 'tiktok_marketing',
 'google-ads-ad-groups': 'google_ads', 'pancake-pos-orders': 'pancake_pos', 'pancake-pos-product-variations': 'pancake_pos',
};

/** Only minimized fixture identity/facts are hashed here, never raw content. */
export function receiptEnvelope(e:Enrollment,u:Upload,authority:'browser_dom'|'official_api'|'official_webhook',
  nativeOverride?: HybridNativeIdentity):HybridObservationEnvelope {
 const target=e.scope.target!;
 const surface = e.scope.providerSurface;
 const kind = isApiFixtureSurface(surface) ? apiFixtureTarget[surface] : Object.keys(target).find(k => k !== 'pageId')!;
 const objectType=kind.replace(/Id$/u,'') as HybridNativeIdentity['objectType'];
 const native:HybridNativeIdentity=nativeOverride ?? (authority==='official_webhook'
  ? {system:'pancake',accountId:e.scope.accountId,objectType:'message',objectId:String(u.observation.externalObjectId),parentId:target.conversationId}
  : {system:systems[surface],accountId:e.scope.accountId,objectType,objectId:target[kind],
  parentId:surface === 'tiktok-ads' ? target.adGroupId
    : surface === 'tiktok-ad-groups' || surface === 'google-ads-ad-groups' ? target.campaignId
    : surface === 'meta-lead-forms' || isMetaPageMessagingSurface(surface) ? e.scope.pageId : target.pageId??null});
 const payload={native,...(u.observation.facts?{facts:u.observation.facts}: {})};
 return {schemaVersion:1,fixture:true,workspaceId:e.scope.workspaceId,connectionId:e.scope.connectionId,observationId:u.captureId,authority,trust:authority==='browser_dom'?'UNVERIFIED':'AUTHENTICATED_TRANSPORT',native,capturedAt:String(u.observation.observedAt),payloadDigest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),payload};
}
