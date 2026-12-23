/**
 * Centralized Declarative Route-to-Capability Policy Table (Wave H / P04).
 *
 * Maps normalized HTTP `METHOD /path` (with `/v1` prefix stripped, percent-encoding
 * decoded fail-closed, and Fastify route template preferred) to the required
 * `EnterpriseCapability` enforced server-side by `EffectivePermissionGuard`.
 *
 * Enforces strict least-privilege across functional bundles (`marketing_manager`,
 * `cskh_agent`, `finance_reviewer`, `sales_manager`, `ops_manager`) within ADR-006
 * 4 canonical base role ceilings. In particular, `finance_reviewer` (which operates
 * under an `admin` ceiling for corroborated cash reconciliation) is explicitly
 * blocked from unrelated administrative, IAM, kill-switch, CRM-write, integrations,
 * knowledge/media lifecycle, and AI-admin routes.
 */
import type { EnterpriseCapability } from './enterprise-permission-bundles';

export interface RouteCapabilityRule {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly pattern: RegExp;
  readonly capability: EnterpriseCapability;
  readonly domain: string;
}

export class MalformedPolicyPathError extends Error {
  readonly code = 'MALFORMED_URL_ENCODING';
  constructor() {
    super('Malformed percent-encoding in request path');
    this.name = 'MalformedPolicyPathError';
  }
}

export const ROUTE_CAPABILITY_POLICY: readonly RouteCapabilityRule[] = Object.freeze([
  // --- IAM, Memberships, Invitations & Enterprise Governance ---
  { method: 'POST', pattern: /^\/workspace\/memberships(?:\/[^/]+\/(?:revoke|role))?$/, capability: 'membership:manage', domain: 'iam' },
  { method: 'GET', pattern: /^\/workspace\/memberships$/, capability: 'membership:manage', domain: 'iam' },
  { method: 'POST', pattern: /^\/workspace\/invitations(?:\/[^/]+\/revoke)?$/, capability: 'membership:manage', domain: 'iam' },
  { method: 'GET', pattern: /^\/workspace\/invitations$/, capability: 'membership:manage', domain: 'iam' },
  { method: 'PATCH', pattern: /^\/enterprise\/onboarding$/, capability: 'workspace:admin', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/org-units$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'PATCH', pattern: /^\/enterprise\/org-units\/[^/]+$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'PUT', pattern: /^\/enterprise\/positions$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/employees$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/employees\/[^/]+\/(?:suspend|reactivate)$/, capability: 'membership:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/availability$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/offboarding\/execute$/, capability: 'membership:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/permissions\/bundles(?:\/[^/]+\/revoke)?$/, capability: 'membership:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/permissions\/overrides(?:\/[^/]+\/revoke)?$/, capability: 'membership:manage', domain: 'enterprise' },
  { method: 'GET', pattern: /^\/enterprise\/delegations$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/enterprise\/delegations(?:\/[^/]+\/revoke)?$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'PUT', pattern: /^\/enterprise\/approval-policies$/, capability: 'workspace:admin', domain: 'enterprise' },
  { method: 'GET', pattern: /^\/enterprise\/audit$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'PUT', pattern: /^\/command-center\/raci$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/command-center\/escalations$/, capability: 'inbox:manage_sla', domain: 'enterprise' },

  // --- Data Export, Lifecycle, Media/Knowledge Admin & Kill Switches ---
  { method: 'GET', pattern: /^\/pilot\/lifecycle\/leads\/[^/]+\/export$/, capability: 'data:export_delete', domain: 'lifecycle' },
  { method: 'POST', pattern: /^\/pilot\/lifecycle\/(?:policies|previews\/[^/]+)$/, capability: 'data:export_delete', domain: 'lifecycle' },
  { method: 'POST', pattern: /^\/integrations\/adaptive\/kill-switch$/, capability: 'kill_switch:manage', domain: 'integrations' },
  { method: 'POST', pattern: /^\/ai-center\/workforce\/runtime-policy$/, capability: 'kill_switch:manage', domain: 'ai' },
  { method: 'POST', pattern: /^\/knowledge\/documents$/, capability: 'workspace:admin', domain: 'knowledge' },
  { method: 'POST', pattern: /^\/knowledge\/documents\/[^/]+\/(?:approve|tombstone)$/, capability: 'workspace:admin', domain: 'knowledge' },
  { method: 'POST', pattern: /^\/knowledge\/retention\/purge-expired$/, capability: 'data:export_delete', domain: 'knowledge' },
  { method: 'POST', pattern: /^\/media\/(?:[^/]+\/revoke|purge-expired)$/, capability: 'data:export_delete', domain: 'media' },
  { method: 'POST', pattern: /^\/media\/(?:ingest|[^/]+\/refresh)$/, capability: 'inbox:read_assigned', domain: 'media' },
  { method: 'POST', pattern: /^\/internal\/assertion-delivery\/[^/]+\/(?:replay|stop)$/, capability: 'workspace:admin', domain: 'internal' },

  // --- Integrations, Credentials, Webhooks, MCP & OAuth Admin Mutations ---
  { method: 'PUT', pattern: /^\/integrations\/app-configs\/[^/]+$/, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'DELETE', pattern: /^\/integrations\/app-configs\/[^/]+$/, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'PUT', pattern: /^\/integrations\/connections\/[^/]+\/schedule$/, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'POST', pattern: /^\/integrations\/(?:connectors|accounts|adaptive|pancake\/webhooks|oauth|mcp|pancake-mcp|connections)\//, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'DELETE', pattern: /^\/integrations\/oauth\/grants\/[^/]+$/, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'POST', pattern: /^\/source-integrations\/connections(?:\/|$)/, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'POST', pattern: /^\/source-integrations\/sync-health\/[^/]+\/control$/, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'POST', pattern: /^\/source-integrations\/leads\/[^/]+\/source-links$/, capability: 'crm:lead_write', domain: 'integrations' },
  { method: 'POST', pattern: /^\/integration\//, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'POST', pattern: /^\/ads\/mcp\//, capability: 'workspace:admin', domain: 'integrations' },
  { method: 'POST', pattern: /^\/ads\/reporting\/acquire-(?:meta|tiktok|google)$/, capability: 'workspace:admin', domain: 'integrations' },

  // --- Revenue, Orders, Quotes & Payment Corroboration ---
  { method: 'GET', pattern: /^\/revenue\/(?:orders|quotes|intelligence|attribution)/, capability: 'revenue:read', domain: 'revenue' },
  { method: 'POST', pattern: /^\/revenue\/orders$/, capability: 'sales:quote_order_write', domain: 'revenue' },
  { method: 'POST', pattern: /^\/revenue\/quotes(?:\/[^/]+\/(?:issue|accept|convert(?:-to-order)?))?$/, capability: 'sales:quote_order_write', domain: 'revenue' },
  { method: 'POST', pattern: /^\/revenue\/orders\/[^/]+\/payments$/, capability: 'revenue:payment_record', domain: 'revenue' },
  { method: 'POST', pattern: /^\/revenue\/payments\/[^/]+\/corroborate$/, capability: 'revenue:payment_corroborate', domain: 'revenue' },
  { method: 'POST', pattern: /^\/revenue\/attribution\/recompute$/, capability: 'revenue:payment_corroborate', domain: 'revenue' },

  // --- Pricing Policies, Approvals, Post-Sale Service Cases, Onboarding, Retention & Consent ---
  { method: 'POST', pattern: /^\/lifecycle\/pricing-policies$/, capability: 'pricing:policy_write', domain: 'pricing' },
  { method: 'GET', pattern: /^\/lifecycle\/pricing-policies$/, capability: 'revenue:read', domain: 'pricing' },
  { method: 'POST', pattern: /^\/governance\/approvals\/[^/]+\/decision$/, capability: 'sales:discount_approve', domain: 'governance' },
  { method: 'POST', pattern: /^\/lifecycle\/(?:onboarding|retention)/, capability: 'service:onboarding_retention_write', domain: 'service' },
  { method: 'POST', pattern: /^\/commercial\/service-cases/, capability: 'service:case_write', domain: 'service' },
  { method: 'POST', pattern: /^\/commercial\/pricing\/evaluate$/, capability: 'sales:quote_order_write', domain: 'pricing' },
  { method: 'POST', pattern: /^\/commercial\/reclaim\/evaluate$/, capability: 'crm:lead_reclaim', domain: 'execution' },
  { method: 'POST', pattern: /^\/commercial\/nurture\/evaluate$/, capability: 'crm:lead_write', domain: 'execution' },
  { method: 'POST', pattern: /^\/governance\/consent/, capability: 'service:consent_manage', domain: 'consent' },
  { method: 'POST', pattern: /^\/governance\/resources\/(?:assign|revoke)$/, capability: 'org:manage', domain: 'enterprise' },
  { method: 'POST', pattern: /^\/governance\/conversations\/assign/, capability: 'inbox:manage_sla', domain: 'inbox' },

  // --- CRM Leads, Customers, Deals, Distribution, Execution, Reclaim, Claim, Identity & Outcome Mutations ---
  { method: 'POST', pattern: /^\/crm\/(?:profile|catalog(?:\/seed-education)?|starter-kits\/apply|branches)$/, capability: 'pricing:policy_write', domain: 'crm' },
  { method: 'POST', pattern: /^\/crm\/(?:intake|import\/|customers(?:\/|$)|deals|organizations|bulk\/)/, capability: 'crm:lead_write', domain: 'crm' },
  { method: 'DELETE', pattern: /^\/crm\/customers\/[^/]+\/tags\/[^/]+$/, capability: 'crm:lead_write', domain: 'crm' },
  { method: 'POST', pattern: /^\/crm\/identity\/(?:links|candidates\/[^/]+\/dismiss)/, capability: 'crm:identity_merge_approve', domain: 'identity' },
  { method: 'POST', pattern: /^\/distribution\/(?:policies|proposals)/, capability: 'org:manage', domain: 'distribution' },
  { method: 'POST', pattern: /^\/execution\/leads\/[^/]+\/reclaim$/, capability: 'crm:lead_reclaim', domain: 'execution' },
  { method: 'POST', pattern: /^\/execution\/leads\/[^/]+\/claim$/, capability: 'crm:lead_claim', domain: 'execution' },
  { method: 'POST', pattern: /^\/execution\/(?:candidates|nurture)/, capability: 'crm:lead_write', domain: 'execution' },
  { method: 'POST', pattern: /^\/pilot\/leads\/[^/]+\/(?:commands\/)?outcome$/, capability: 'crm:outcome_mutate', domain: 'pilot' },
  { method: 'POST', pattern: /^\/pilot\/(?:leads\/[^/]+\/)?outcomes\/[^/]+\/correct$/, capability: 'crm:outcome_mutate', domain: 'pilot' },
  { method: 'POST', pattern: /^\/pilot\/leads\/[^/]+\/(?:accept|advance|complete|handoff|qualification|reschedule|unobserved|commands\/|next-actions\/|contact-attempts)/, capability: 'crm:lead_write', domain: 'pilot' },

  // --- Ads & Marketing Initiatives / Optimization ---
  { method: 'GET', pattern: /^\/ads\/(?:reporting|creatives-intelligence)/, capability: 'ads:read', domain: 'ads' },
  { method: 'POST', pattern: /^\/lifecycle\/(?:initiatives|experiments)/, capability: 'ads:optimization_manage', domain: 'marketing' },
  { method: 'GET', pattern: /^\/lifecycle\/(?:initiatives|experiments)/, capability: 'ads:read', domain: 'marketing' },

  // --- Attention / SLA & Human Outbound Inbox Reply (I-03 / I-09) ---
  { method: 'POST', pattern: /^\/attention\/(?:obligations\/[^/]+\/|policy)/, capability: 'inbox:manage_sla', domain: 'inbox' },
  { method: 'GET', pattern: /^\/inbox\/outbound\/(?:capabilities|dispatches)$/, capability: 'inbox:read_assigned', domain: 'inbox' },
  { method: 'POST', pattern: /^\/inbox\/outbound\/reply$/, capability: 'inbox:read_assigned', domain: 'inbox' },
  { method: 'POST', pattern: /^\/inbox\/outbound\/conversations\/[^/]+\/refresh$/, capability: 'inbox:read_assigned', domain: 'inbox' },
  { method: 'POST', pattern: /^\/inbox\/outbound\/connections\/[^/]+\/policy$/, capability: 'workspace:admin', domain: 'inbox' },

  // --- AI Center, Model Admin & Workforce Governance ---
  { method: 'POST', pattern: /^\/ai-center\/proposals\/[^/]+\/(?:review|execute-work-item|edit|dispatch)$/, capability: 'ai:proposal_review', domain: 'ai' },
  { method: 'POST', pattern: /^\/ai-center\/runs\/marketing-intelligence$/, capability: 'ads:optimization_manage', domain: 'ai' },
  { method: 'POST', pattern: /^\/ai-center\/(?:gateway\/policy|models|workforce\/schedules|workforce\/agents|core-brain\/recover-interrupted|runs\/recover-interrupted|recover-interrupted)/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'GET', pattern: /^\/ai-center\/models$/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'GET', pattern: /^\/ai-center\/models\/connections\/[^/]+\/discover$/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'PUT', pattern: /^\/ai-center\/models/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'PATCH', pattern: /^\/ai-center\/models/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'DELETE', pattern: /^\/ai-center\/models/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'POST', pattern: /^\/ai-center\/(?:studio\/(?:agents|skills)|improvement\/proposals)(?:\/|$)/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'DELETE', pattern: /^\/ai-center\/studio\/(?:agents|skills)(?:\/|$)/, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'POST', pattern: /^\/ai-center\/(?:copilot\/(?:ask|stream|threads)|core-brain\/ask|memory(?:\/|$)|skills\/|runs\/|executive\/root-cause-analysis|multimodal\/analyze-tabular|intelligence\/detect-anomalies)/, capability: 'ai:copilot_use', domain: 'ai' },
  { method: 'DELETE', pattern: /^\/ai-center\/copilot\/threads(?:\/|$)/, capability: 'ai:copilot_use', domain: 'ai' },
  { method: 'DELETE', pattern: /^\/ai-center\/memory\//, capability: 'ai:model_admin', domain: 'ai' },
  { method: 'POST', pattern: /^\/copilot\//, capability: 'ai:copilot_use', domain: 'ai' },

  // --- Governed Automation ---
  { method: 'GET', pattern: /^\/automation\/dead-letters$/, capability: 'automation:activate', domain: 'automation' },
  { method: 'POST', pattern: /^\/automation\/(?:draft-from-prompt|drafts\/(?:dry-run|save))$/, capability: 'automation:author_draft', domain: 'automation' },
  { method: 'POST', pattern: /^\/automation\/(?:rules|evaluate|drafts\/[^/]+\/(?:activate|pause)|actions\/|dead-letters\/)/, capability: 'automation:activate', domain: 'automation' },
]);

export function normalizePolicyPath(rawUrl: string): string {
  const withoutQuery = rawUrl.split('?')[0]?.split('#')[0] ?? '/';
  let decoded = withoutQuery;
  if (withoutQuery.includes('%')) {
    try {
      decoded = decodeURIComponent(withoutQuery);
    } catch {
      throw new MalformedPolicyPathError();
    }
  }
  const collapsed = decoded.replace(/\/{2,}/g, '/');
  const stripped = collapsed.startsWith('/v1/') ? collapsed.slice(3) : collapsed === '/v1' ? '/' : collapsed;
  return stripped.length > 1 && stripped.endsWith('/') ? stripped.slice(0, -1) : stripped;
}

export function resolveRequiredRouteCapability(method: string, rawUrl: string): EnterpriseCapability | null {
  const rawUpper = method.toUpperCase();
  const upper = rawUpper === 'HEAD' ? 'GET' : rawUpper;
  const normalized = normalizePolicyPath(rawUrl);
  for (const rule of ROUTE_CAPABILITY_POLICY) {
    if (rule.method === upper && rule.pattern.test(normalized)) {
      return rule.capability;
    }
  }
  return null;
}
