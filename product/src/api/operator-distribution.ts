/**
 * Standalone read-only operator/manager extension for R4.16.4 Distribution proposal visibility.
 *
 * Guardrails:
 * - Read-only: zero acceptance buttons, zero ownership mutation, zero CE-1 state mutation.
 * - Uses `textContent` only (no `innerHTML`) to prevent XSS.
 * - Surfaces candidate evaluations, fairness strategy/tie-breaker, capacity disclosure,
 *   and stale/expired/UNKNOWN states explicitly (I-08).
 */
export const OPERATOR_DISTRIBUTION_SCRIPT = String.raw`
window.mountDistributionProposals = ({container, request, openLead}) => {
  let active = true, epoch = 0, after;
  const make = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
  container.replaceChildren();
  const title = make('h2', 'Distribution proposals (read-only)');
  const note = make('p', 'Proposal visibility only. Proposals never change Lead ownership or commercial state; recipient acceptance is not enabled here.');
  const filter = make('select');
  for (const [value, label] of [['', 'All statuses'], ['proposed', 'Proposed'], ['expired', 'Expired'], ['stale', 'Stale']]) {
    const opt = make('option', label); opt.value = value; filter.append(opt);
  }
  filter.setAttribute('aria-label', 'Distribution proposal status filter');
  const refresh = make('button', 'Refresh'), next = make('button', 'Next page');
  refresh.type = next.type = 'button'; next.hidden = true;
  const status = make('p'), list = make('div');
  container.append(title, note, filter, refresh, status, list, next);

  function renderProposal(item) {
    const card = make('article');
    const heading = make('button', item.proposalId + ' · Lead ' + item.leadId + ' · ' + item.visibilityState.toUpperCase());
    heading.type = 'button';
    heading.onclick = () => openLead(item.leadId);
    card.append(heading);

    const summary = make('ul');
    summary.append(make('li', 'Status: ' + item.status + ' (visibility: ' + item.visibilityState + ')' + (item.statusReason ? ' — ' + item.statusReason : '')));
    summary.append(make('li', 'Proposed recipient: ' + item.proposedRecipientUserId + ' · Proposed by: ' + item.proposedByActorId));
    summary.append(make('li', 'Policy: ' + item.policyId + ' rev ' + item.policyRevision + ' · Ownership mutated: false · Lead state mutated: false'));
    summary.append(make('li', 'Created: ' + item.createdAt + ' · Expires: ' + item.expiresAt + (item.resolvedAt ? ' · Resolved: ' + item.resolvedAt : '')));
    if (item.isStale && Array.isArray(item.staleReasons) && item.staleReasons.length) {
      summary.append(make('li', 'Stale reasons: ' + item.staleReasons.join(', ')));
    }
    const cap = item.capacity || {};
    const capText = cap.status === 'known'
      ? 'Capacity (' + cap.scope + ', ' + cap.dayKey + '): reserved ' + cap.reservedCount + ' / ' + cap.capacityLimit + ' (remaining ' + cap.remainingCapacity + ')'
      : 'Capacity: UNKNOWN (bucket ' + (cap.bucketKey || 'UNKNOWN') + ')';
    summary.append(make('li', capText));

    const fd = item.fairnessDisclosure || {};
    const fdText = fd.disclosureStatus === 'known'
      ? 'Fairness: ' + fd.strategy + ' · tie-breaker: ' + fd.tieBreaker + ' · selected: ' + fd.selectedUserId
      : 'Fairness disclosure: UNKNOWN';
    summary.append(make('li', fdText));
    card.append(summary);

    const evals = Array.isArray(fd.candidateEvaluations) ? fd.candidateEvaluations : [];
    if (evals.length) {
      const candList = make('ul');
      for (const ev of evals) {
        const reasons = Array.isArray(ev.exclusionReasons) && ev.exclusionReasons.length ? ' [' + ev.exclusionReasons.join(', ') + ']' : '';
        candList.append(make('li', 'Candidate ' + ev.userId + ': ' + (ev.eligible ? 'eligible' : 'excluded') + reasons + ' (reserved ' + ev.reservedCount + '/' + ev.capacityLimit + ')'));
      }
      card.append(candList);
    }
    return card;
  }

  async function load(reset) {
    if (reset) after = undefined;
    const ticket = ++epoch;
    refresh.disabled = next.disabled = true;
    status.textContent = 'Loading distribution proposals…';
    list.replaceChildren();
    try {
      const q = new URLSearchParams({ limit: '50' });
      if (filter.value) q.set('status', filter.value);
      if (after) q.set('after', after);
      const page = await request('/v1/distribution/proposals?' + q);
      if (!active || ticket !== epoch) return;
      status.textContent = 'Loaded ' + page.items.length + ' proposal(s) (' + page.scope + ' scope, as of ' + page.asOf + ').';
      for (const item of page.items) list.append(renderProposal(item));
      if (!page.items.length) list.append(make('p', 'No distribution proposals in this page.'));
      after = page.nextAfter;
      next.hidden = !page.hasMore;
    } catch (e) {
      if (!active || ticket !== epoch) return;
      next.hidden = true;
      status.textContent = e.status === 404 ? 'Distribution visibility is disabled.' : e.status === 403 ? 'Access denied.' : e.status === 503 ? 'Distribution visibility requires durable storage.' : 'Unable to load distribution proposals.';
    } finally {
      if (active && ticket === epoch) refresh.disabled = next.disabled = false;
    }
  }

  refresh.onclick = () => load(true);
  filter.onchange = () => load(true);
  next.onclick = () => load(false);
  load(true);
  return () => { active = false; epoch++; container.replaceChildren(); };
};
`;
