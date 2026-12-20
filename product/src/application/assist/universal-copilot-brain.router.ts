import type { AuthContext } from '../../ports/auth';
import type {
  UniversalCopilotActionSuggestion,
  UniversalCopilotCitation,
  UniversalCopilotIntent,
} from '../../ports/copilot-thread-store';
import type { CoreBrainService } from './core-brain.service';

export interface BrainRoutingAttemptResult {
  readonly handled: boolean;
  readonly fallbackReason?: string;
  readonly answer?: string;
  readonly intent?: UniversalCopilotIntent;
  readonly citations?: readonly UniversalCopilotCitation[];
  readonly routeProvider?: string;
  readonly runId?: string | null;
  readonly toolsInvoked?: readonly string[];
  readonly suggestedActions?: readonly UniversalCopilotActionSuggestion[];
}

const MULTI_DOMAIN_RE = /(ket\s*hop|so\s*sanh|phoi\s*hop|tong\s*hop\s*da\s*kenh|lich\s*su\s*va\s*gia|khach\s*hang.*(bao\s*gia|san\s*pham|pipeline|chien\s*dich)|pipeline.*(chinh\s*sach|bao\s*gia|khach\s*hang)|cross[\s-]?domain|multi[\s-]?step)/i;

function foldViSimple(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
}

/**
 * GR-A01 / BG-32 / BD-J65: Routes multi-domain and complex contextual questions
 * through the shared governed `CoreBrainService`, with explicit deterministic fallback
 * whenever model inference is disabled, blocked by data policy, or unavailable.
 */
export async function tryExecuteViaSharedCoreBrain(input: {
  readonly auth: AuthContext;
  readonly question: string;
  readonly coreBrain?: Pick<CoreBrainService, 'ask'>;
  readonly blockedByDataPolicy: boolean;
  readonly activeEntityType?: string | null;
  readonly activeEntityId?: string | null;
}): Promise<BrainRoutingAttemptResult> {
  if (!input.coreBrain) {
    return { handled: false, fallbackReason: 'CORE_BRAIN_NOT_CONFIGURED' };
  }
  if (input.blockedByDataPolicy) {
    return { handled: false, fallbackReason: 'DATA_POLICY_LOCAL_ONLY' };
  }
  const folded = foldViSimple(input.question);
  const isComplexCrossDomain =
    MULTI_DOMAIN_RE.test(folded) ||
    (Boolean(input.activeEntityId) && /(chinh\s*sach|bao\s*gia|hoc\s*phi|pipeline|chien\s*dich|san\s*pham)/i.test(folded));

  if (!isComplexCrossDomain) {
    return { handled: false, fallbackReason: 'DETERMINISTIC_FAST_PATH_ELIGIBLE' };
  }

  try {
    const res = await input.coreBrain.ask(input.auth, {
      question: input.activeEntityType && input.activeEntityId
        ? `[${input.activeEntityType}:${input.activeEntityId}] ${input.question}`.slice(0, 600)
        : input.question,
      maxToolSteps: 3,
    });
    const citations: UniversalCopilotCitation[] = res.citations.map((c) => Object.freeze({
      sourceKind: 'knowledge_document' as const,
      sourceId: c.sourceId,
      title: c.sourceId,
      excerpt: c.quote,
      href: '/ai-center',
    }));
    return {
      handled: true,
      answer: res.answer,
      intent: 'knowledge_policy',
      citations: Object.freeze(citations),
      routeProvider: res.executionMode === 'MODEL_ASSISTED' ? `core_brain:${res.providerId}` : 'core_brain_test_double',
      runId: res.runId,
      toolsInvoked: res.toolsInvoked,
      suggestedActions: Object.freeze([
        { label: 'Xem nhật ký chạy AI Core Brain', route: '/ai-center', actionType: 'navigate' },
      ]),
    };
  } catch (err) {
    const code = (err as { code?: string })?.code ?? 'CORE_BRAIN_UNAVAILABLE';
    return { handled: false, fallbackReason: code };
  }
}
