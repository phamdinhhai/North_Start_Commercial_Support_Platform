#!/usr/bin/env python3
"""Substantive task-register consistency checker and Markdown renderer.
Enforces criterion-level evidence, on-disk artifact SHA-256 verification, anti-blanket
evidence bounds, exact-SHA traceability, and substantive independent review.
Never executes provider calls or grants operational authority.
"""
import argparse, hashlib, json, pathlib, re, sys
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parents[1]
REPO_ROOT = ROOT.parents[1]
VALID = {
    'BACKLOG', 'READY', 'IMPLEMENTING', 'INTEGRATING', 'VERIFYING',
    'FAILED_REWORK', 'BLOCKED_EXTERNAL', 'BLOCKED_DEPENDENCY',
    'ENGINEERING_COMPLETE', 'READY_FOR_OWNER', 'UNSUPPORTED_PROVEN', 'NOT_APPLICABLE_APPROVED',
}
DONE = {'ENGINEERING_COMPLETE', 'READY_FOR_OWNER'}
DISPOSITION = {'UNSUPPORTED_PROVEN', 'NOT_APPLICABLE_APPROVED'}
BLOCK = {'BLOCKED_EXTERNAL', 'BLOCKED_DEPENDENCY'}
EVIDENCE_KINDS = {'task_specific', 'workstream_suite', 'independent_review', 'aggregate_ci', 'aggregate_browser'}
SHA = re.compile(r'^[0-9a-f]{40}$')
SHA256 = re.compile(r'^[0-9a-f]{64}$')
LAYERS = {f'L{i}' for i in range(5)}
ORDER = {'P0': 0, 'P1': 1, 'P2': 2}
MAX_SCOPED_TASKS = 12
SELF_REVIEW_FORBIDDEN = ('antigravity', 'self', 'main-agent', 'main agent')
VALID_RBAC_ROLES = {'admin', 'manager', 'sales', 'viewer'}
REQUIRED_UAT_PERSONAS = {'admin', 'manager', 'sales', 'marketing', 'cskh', 'viewer'}
UAT_RUBRIC_REL = 'docs/reports/pilot-readiness/05-FIVE-ROLE-HUMAN-UAT-SCORING-RUBRIC.json'
UAT_SCRIPT_REL = 'docs/reports/pilot-readiness/03-CANDIDATE-UAT-MANIFEST-AND-5-USER-SCRIPT.md'
UAT_HANDOVER_REL = 'docs/reports/pilot-readiness/06-POST-CLOSURE-EXECUTION-HANDOVER.md'


def check_uat_consistency(rubric: dict, script_text: str, handover_text: str) -> list[str]:
    errs = []
    th = rubric.get('passingThresholds') or {}
    if rubric.get('automatedPlaywrightNotSubstitute') is not True:
        errs.append('UAT rubric must explicitly set automatedPlaywrightNotSubstitute=true')
    personas = rubric.get('personas') or []
    seen = set()
    for p in personas:
        pid = p.get('personaId')
        role = p.get('rbacRole')
        if pid:
            seen.add(pid)
        if role not in VALID_RBAC_ROLES:
            errs.append(f'UAT persona {pid}: invalid rbacRole {role!r} (must reuse existing RBAC roles {sorted(VALID_RBAC_ROLES)})')
    missing = REQUIRED_UAT_PERSONAS - seen
    if missing:
        errs.append(f'UAT rubric missing required business personas: {sorted(missing)}')
    tcr_pct = int(round(float(th.get('unassistedTaskCompletionRateMin', 0)) * 100))
    backtracks = th.get('maxUnintendedBacktracksPerTask')
    sus_min = th.get('meanSusMin')
    seq_min = th.get('meanSeqMin')
    expected_tokens = [f'>= {tcr_pct}%', f'<= {backtracks}', f'SUS >= {sus_min}', f'SEQ >= {seq_min}']
    for doc_name, txt in (('UAT script', script_text), ('Post-closure handover', handover_text)):
        for tok in expected_tokens:
            if tok not in txt:
                errs.append(f'{doc_name}: missing reconciled UAT threshold token {tok!r}')
        if '>= 93%' in txt or '<= 2` backtrack' in txt or '<= 2` unintended' in txt:
            errs.append(f'{doc_name}: contains stale inconsistent UAT threshold (>= 93% or <= 2 backtracks)')
    return errs


def load():
    return tuple(
        json.loads((ROOT / f).read_text(encoding='utf-8'))
        for f in ('TASK_REGISTER.json', 'EVIDENCE_MANIFEST.json', 'OWNER_DECISION_QUEUE.json')
    )


def _resolve_repo_path(rel_path: str) -> pathlib.Path | None:
    if not isinstance(rel_path, str) or not rel_path.strip():
        return None
    raw = rel_path.strip().split('#')[0].split(':')[0]
    p = (REPO_ROOT / raw).resolve()
    try:
        p.relative_to(REPO_ROOT.resolve())
    except ValueError:
        return None
    return p if p.is_file() else None


def checks(reg, manifest, queue, verify_files: bool = True):
    errors = []
    ts = reg['tasks']
    index = {t['id']: t for t in ts}
    ev = manifest['evidence']
    evid = {e['id']: e for e in ev}
    gates = {o['id'] for o in queue['decisions']}
    current = reg['current_executable_sha']

    if len(index) != len(ts):
        errors.append('Duplicate task ID')
    if len(evid) != len(ev):
        errors.append('Duplicate evidence ID')
    if len(gates) != len(queue['decisions']):
        errors.append('Duplicate Owner decision ID')
    if not SHA.fullmatch(current):
        errors.append('Invalid current executable SHA')
    m_sha = manifest.get('executable_sha')
    if m_sha is not None and m_sha != current:
        errors.append(f'EVIDENCE_MANIFEST.json executable_sha ({m_sha}) != TASK_REGISTER current_executable_sha ({current})')
    q_sha = queue.get('pinned_executable_sha')
    if q_sha is not None and q_sha != current:
        errors.append(f'OWNER_DECISION_QUEUE.json pinned_executable_sha ({q_sha}) != TASK_REGISTER current_executable_sha ({current})')
    reg_ci = reg.get('hosted_ci_run_id')
    if reg_ci is not None:
        if manifest.get('hosted_ci_run_id') is not None and str(manifest.get('hosted_ci_run_id')) != str(reg_ci):
            errors.append(f'EVIDENCE_MANIFEST.json hosted_ci_run_id ({manifest.get("hosted_ci_run_id")}) != TASK_REGISTER ({reg_ci})')
        if queue.get('hosted_ci_run_id') is not None and str(queue.get('hosted_ci_run_id')) != str(reg_ci):
            errors.append(f'OWNER_DECISION_QUEUE.json hosted_ci_run_id ({queue.get("hosted_ci_run_id")}) != TASK_REGISTER ({reg_ci})')
    if verify_files:
        r_path, s_path, h_path = (_resolve_repo_path(x) for x in (UAT_RUBRIC_REL, UAT_SCRIPT_REL, UAT_HANDOVER_REL))
        if r_path and s_path and h_path:
            errors.extend(check_uat_consistency(
                json.loads(r_path.read_text(encoding='utf-8')),
                s_path.read_text(encoding='utf-8'),
                h_path.read_text(encoding='utf-8'),
            ))

    master = ROOT / reg['master_file']
    if not master.is_file() or hashlib.sha256(master.read_bytes()).hexdigest() != reg['master_sha256']:
        errors.append('Master document differs from pinned reference; review and update traceability before changing it')

    streams = [t['stream_id'] for t in ts if t.get('stream_id')]
    if len(streams) != len(set(streams)):
        errors.append('Duplicate stream ID')

    for o in queue['decisions']:
        for d in o['preparation_tasks']:
            if d not in index:
                errors.append(f'{o["id"]}: unknown preparation task {d}')
        if o['status'] not in {'HOLD', 'PREPARING', 'READY_FOR_OWNER', 'APPROVED_SCOPED', 'REJECTED', 'EXPIRED', 'EXECUTED_VERIFIED'}:
            errors.append(f'{o["id"]}: invalid decision state')
        if o['status'] in {'APPROVED_SCOPED', 'EXECUTED_VERIFIED'} and not (o.get('decision_ref') and o.get('packet_ref')):
            errors.append(f'{o["id"]}: missing actual scoped decision/packet references')
        if verify_files and o.get('packet_ref'):
            p_path = _resolve_repo_path(o['packet_ref'])
            if p_path is None or not p_path.is_file():
                errors.append(f'{o["id"]}: packet_ref does not exist on disk ({o["packet_ref"]})')

    # Validate evidence manifest entries & on-disk SHA-256 integrity
    review_text_cache = {}
    for e in ev:
        eid = e.get('id')
        if not all(e.get(k) for k in ('id', 'task_ids', 'executable_sha', 'artifact_ref', 'sha256', 'scope', 'reviewer', 'result')):
            errors.append(f'{eid}: incomplete evidence metadata')
            continue
        if not SHA.fullmatch(e.get('executable_sha', '')):
            errors.append(f'{eid}: invalid evidence SHA')
        if not SHA256.fullmatch(e.get('sha256', '')):
            errors.append(f'{eid}: invalid artifact SHA-256')
        if any(i not in index for i in e.get('task_ids', [])):
            errors.append(f'{eid}: unknown mapped task')
        kind = e.get('kind')
        if kind not in EVIDENCE_KINDS:
            errors.append(f'{eid}: missing or invalid evidence kind (must be one of {sorted(EVIDENCE_KINDS)})')
        elif kind in {'task_specific', 'workstream_suite'} and len(e['task_ids']) > MAX_SCOPED_TASKS:
            errors.append(f'{eid}: blanket evidence rejected ({kind} maps {len(e["task_ids"])} tasks > {MAX_SCOPED_TASKS})')
        if verify_files:
            resolved = _resolve_repo_path(e['artifact_ref'])
            if not resolved:
                errors.append(f'{eid}: artifact_ref does not exist in repository ({e["artifact_ref"]})')
            else:
                actual_hash = hashlib.sha256(resolved.read_bytes()).hexdigest()
                if actual_hash != e['sha256']:
                    errors.append(f'{eid}: artifact SHA-256 mismatch on disk ({actual_hash[:12]} != {e["sha256"][:12]})')
                if kind == 'independent_review':
                    review_text_cache[eid] = resolved.read_text(encoding='utf-8', errors='replace')

    visiting = set()
    visited = set()

    def dfs(tid):
        if tid in visiting:
            errors.append(f'Dependency cycle at {tid}')
            return
        if tid in visited or tid not in index:
            return
        visiting.add(tid)
        for d in index[tid]['dependencies']:
            dfs(d)
        visiting.remove(tid)
        visited.add(tid)

    for t in ts:
        tid = t['id']
        status = t['engineering_status']
        dfs(tid)
        if status not in VALID:
            errors.append(f'{tid}: invalid engineering status')
        if set(t['layers']) != LAYERS or any(v not in {'PASS', 'PENDING', 'FAIL'} for v in t['layers'].values()):
            errors.append(f'{tid}: invalid L0-L4 states')
        if len(t['criteria_status']) != len(t['acceptance']) or any(v not in {'PASS', 'PENDING', 'FAIL'} for v in t['criteria_status']):
            errors.append(f'{tid}: invalid acceptance states')
        for d in t['dependencies']:
            if d not in index:
                errors.append(f'{tid}: unknown dependency {d}')
        for g in t['owner_gates']:
            if g not in gates:
                errors.append(f'{tid}: unknown gate {g}')
        for e in t['evidence_refs']:
            if e not in evid:
                errors.append(f'{tid}: unknown evidence {e}')
            elif tid not in evid[e].get('task_ids', []):
                errors.append(f'{tid}: evidence {e} not mapped to task')

        if status in DONE:
            if any(v != 'PASS' for v in t['layers'].values()) or any(v != 'PASS' for v in t['criteria_status']):
                errors.append(f'{tid}: completion requires all L0-L4 and specific acceptance criteria PASS')
            reviewer = (t.get('reviewer') or '').strip()
            if not SHA.fullmatch(t.get('verified_sha') or '') or not reviewer or not t['evidence_refs']:
                errors.append(f'{tid}: completion requires SHA, independent review and evidence')
            if any(tok in reviewer.lower() for tok in SELF_REVIEW_FORBIDDEN):
                errors.append(f'{tid}: self-certified reviewer forbidden ({reviewer})')

            mapped = [
                evid[e] for e in t['evidence_refs']
                if e in evid and evid[e].get('executable_sha') == t.get('verified_sha')
                and tid in evid[e].get('task_ids', []) and evid[e].get('result') == 'PASS'
            ]
            covered = {x for e in mapped for x in e.get('layers', [])}
            if not LAYERS <= covered:
                errors.append(f'{tid}: exact-SHA evidence must cover all L0-L4')

            # Anti-blanket rule: every DONE task must have scoped task/workstream evidence AND independent review artifact mentioning it
            scoped_ev = [e for e in mapped if e.get('kind') in {'task_specific', 'workstream_suite'} and len(e.get('task_ids', [])) <= MAX_SCOPED_TASKS]
            if not scoped_ev:
                errors.append(f'{tid}: blanket evidence insufficient; requires scoped task_specific/workstream_suite evidence (<= {MAX_SCOPED_TASKS} tasks)')

            review_ev = [e for e in mapped if e.get('kind') == 'independent_review']
            if not review_ev:
                errors.append(f'{tid}: requires independent_review evidence artifact mapped to exact verified_sha')
            elif verify_files:
                ws = t['workstream']
                if not any((tid in review_text_cache.get(e['id'], '') or ws in review_text_cache.get(e['id'], '')) for e in review_ev):
                    errors.append(f'{tid}: independent_review artifact does not explicitly reference {tid} or {ws}')

            # Criterion-level proof validation
            ce = t.get('criterion_evidence')
            if not isinstance(ce, dict):
                errors.append(f'{tid}: missing criterion_evidence mapping for each acceptance criterion')
            else:
                mapped_ids = {e['id'] for e in mapped}
                for i in range(len(t['acceptance'])):
                    ck = str(i + 1)
                    if ck not in {str(x) for e in mapped for x in e.get('criteria_by_task', {}).get(tid, [])}:
                        errors.append(f'{tid}: exact-SHA evidence must cover criterion {ck}')
                    proof = ce.get(ck)
                    if not isinstance(proof, dict):
                        errors.append(f'{tid}: missing criterion_evidence[{ck}]')
                        continue
                    peid = proof.get('evidence_id')
                    source_ref = proof.get('source_ref')
                    summary = (proof.get('assertion_summary') or '').strip()
                    if peid not in mapped_ids:
                        errors.append(f'{tid}: criterion_evidence[{ck}].evidence_id ({peid}) not in verified exact-SHA evidence_refs')
                    elif evid[peid].get('kind') in {'aggregate_ci', 'aggregate_browser'} and len(evid[peid].get('task_ids', [])) > MAX_SCOPED_TASKS:
                        errors.append(f'{tid}: criterion_evidence[{ck}] cannot rely solely on blanket aggregate evidence ({peid})')
                    if not source_ref or (verify_files and not _resolve_repo_path(source_ref)):
                        errors.append(f'{tid}: criterion_evidence[{ck}].source_ref invalid or missing on disk ({source_ref})')
                    if len(summary) < 16:
                        errors.append(f'{tid}: criterion_evidence[{ck}].assertion_summary too vague (< 16 chars)')

            if t.get('blocker'):
                errors.append(f'{tid}: accepted task still carries blocker; separate live holds from engineering')
            for d in t['dependencies']:
                if d in index and not dependency_satisfied(index[d], tid):
                    errors.append(f'{tid}: incomplete prerequisite {d}')

        if status in BLOCK:
            b = t.get('blocker') or {}
            if not all(b.get(k) for k in ('reason', 'reproduction', 'remaining_work', 'unblock_condition', 'next_independent_action')):
                errors.append(f'{tid}: incomplete blocker record')
            if b.get('decision_id') and b['decision_id'] not in gates:
                errors.append(f'{tid}: unknown blocker decision')
            if b.get('independent_work_complete') is True and b.get('evidence_ref') not in evid:
                errors.append(f'{tid}: claimed independent work closure needs mapped blocker evidence')
            if status == 'BLOCKED_DEPENDENCY' and not b.get('upstream_task_id'):
                errors.append(f'{tid}: dependency blocker needs upstream task ID')
            if b.get('upstream_task_id') and b['upstream_task_id'] not in t['dependencies']:
                errors.append(f'{tid}: upstream blocker not a declared dependency')

        if status in DISPOSITION:
            b = t.get('disposition') or {}
            if not all(b.get(k) for k in ('evidence_ref', 'impact', 'alternatives', 'approved_scope_ref')) or b.get('evidence_ref') not in evid:
                errors.append(f'{tid}: unsupported/out-of-scope requires evidenced disposition and approved scope reference')

        if t.get('live_status') == 'LIVE_VERIFIED' or t.get('operational_status') == 'OPERATIONALLY_ACCEPTED':
            if not t.get('live_evidence_refs') or not t.get('live_authorization_refs'):
                errors.append(f'{tid}: live/operational status lacks actual evidence and authorization references')
            for e in t.get('live_evidence_refs', []):
                if e not in evid:
                    errors.append(f'{tid}: unknown live evidence {e}')
            if t.get('operational_status') == 'OPERATIONALLY_ACCEPTED' and not t.get('operational_acceptance_ref'):
                errors.append(f'{tid}: operational acceptance reference required')

    return errors


def external_disposition(t):
    b = t.get('blocker') or {}
    return (
        t.get('engineering_status') in BLOCK
        and b.get('independent_work_complete') is True
        and bool(b.get('evidence_ref'))
        and bool(b.get('decision_id') or b.get('external_dependency_ref') or b.get('upstream_task_id'))
    )


def dependency_satisfied(t, dependent):
    return t['engineering_status'] in DONE or (dependent == 'W10-06' and (external_disposition(t) or t['engineering_status'] in DISPOSITION))


def eligible(t, index):
    if t['engineering_status'] not in {'BACKLOG', 'READY', 'FAILED_REWORK', 'IMPLEMENTING', 'INTEGRATING', 'VERIFYING'}:
        return False
    return all(d in index and dependency_satisfied(index[d], t['id']) for d in t['dependencies'])


def ready(reg):
    idx = {t['id']: t for t in reg['tasks']}
    return sorted(
        [t for t in reg['tasks'] if eligible(t, idx)],
        key=lambda t: (ORDER.get(t['priority'], 9), 0 if t['engineering_status'] == 'FAILED_REWORK' else 1, t['id']),
    )


def render(reg, queue):
    ts = reg['tasks']
    counts = Counter(t['engineering_status'] for t in ts)
    s = [
        '# NORTH START — MASTER TODO & ACCEPTANCE CHECKLIST', '',
        '**Generated view.** Edit `TASK_REGISTER.json` and `EVIDENCE_MANIFEST.json`, then run `python tools/todo.py render`. Do not maintain a competing status register.', '',
        f'Read [Master Execution Order]({reg["master_file"]}) and [START HERE](README.md) first. Baseline: `{reg["reference_executable_sha"]}`; current tracked executable: `{reg["current_executable_sha"]}`. {reg["baseline_note"]}', '',
        '## Program status', '',
        f'- Tasks: {len(ts)}; data streams and avatar tracks: {sum(bool(t.get("stream_id")) for t in ts)}.',
        '- Engineering: ' + ', '.join(f'{k}: {v}' for k, v in sorted(counts.items())) + '.',
        '- Actual live/operational acceptance is separate. An empty checkbox is not a claim that implementation is absent.',
        '- Mandatory: L0–L4, scoped criterion-level evidence, on-disk SHA-256 verification, and substantive independent review (blanket aggregate mapping rejected).',
        '- Owner gate holds do not stop independent engineering. A blocked task is not DONE.',
        '- Workstream W00-04 is nonblocking housekeeping; preserve sensitive holds.', '',
        '## Ready / resume now', '',
    ]
    for t in ready(reg):
        s.append(f'- **{t["id"]}** [{t["priority"]}] {t["title"]} — {t["engineering_status"]}')
    if not ready(reg):
        s.append('- No structurally ready task. Check blockers, revalidation and dependency evidence; do not assume campaign complete.')
    names = {
        'W00': 'Baseline & register', 'W01': 'Shared acquisition', 'W02': 'Pancake',
        'W03': 'Meta Ads', 'W04': 'TikTok Ads', 'W05': 'Commercial integrity',
        'W06': 'Product experience', 'W07': 'AI Core Brain', 'W08': 'Workforce & automation',
        'W09': 'Commercial journeys', 'W10': 'QA & readiness',
    }
    for w, name in names.items():
        group = [t for t in ts if t['workstream'] == w]
        s += ['', f'## {w} — {name} ({sum(t["engineering_status"] in DONE for t in group)}/{len(group)} engineering accepted)', '']
        for t in group:
            tick = 'x' if t['engineering_status'] in DONE else ' '
            ce = t.get('criterion_evidence') or {}
            s += [
                f'### [{tick}] {t["id"]} — {t["title"]}',
                f'- **State:** `{t["engineering_status"]}` | **Priority:** {t["priority"]} | **Depends:** ' + (', '.join(t['dependencies']) or 'none'),
                f'- **Master:** {t["master_ref"]}' + (f' | **Stream:** `{t["stream_id"]}`' if t.get('stream_id') else ''),
                f'- **Build/integrate:** {t["build"]}',
                f'- **Owner gates (live/operational only):** ' + (', '.join(t['owner_gates']) or 'none specific'),
                '- **Universal DoD:** ' + ' · '.join(f'{l} {v}' for l, v in t['layers'].items()),
                '- **Task-specific acceptance:**',
            ]
            for i, c in enumerate(t['acceptance']):
                proof = ce.get(str(i + 1))
                suffix = f' — `{proof["source_ref"]}` ({proof["evidence_id"]})' if isinstance(proof, dict) and proof.get('source_ref') else ''
                s.append(f'  - [{"x" if t["criteria_status"][i] == "PASS" else " "}] {i + 1}. {c}{suffix}')
            s += [
                '- **Evidence:** ' + (', '.join(t['evidence_refs']) or 'pending'),
                f'- **Reviewer / SHA:** {t.get("reviewer") or "pending"} / {t.get("verified_sha") or "pending"}',
                f'- **Next:** {t["next_action"]}',
            ]
            if t.get('blocker'):
                s.append('- **Blocker:** ' + json.dumps(t['blocker'], ensure_ascii=False))
            s.append('')
    s += ['## Stop rules', '', 'Do not stop while a ready engineering task remains. Finish or repair the current outcome; parallelize independent tasks; document genuine external blockers and keep working. W10-06 is a dossier exit, not a grant. Revalidate all mandatory accepted tasks against the final executable SHA.', '']
    (ROOT / 'TODO.md').write_text('\n'.join(s), encoding='utf-8')

    q = ['# Consolidated Owner Decision Queue', '', 'Generated view of `OWNER_DECISION_QUEUE.json`. All seed entries are HOLD; none grants permission. Exact packets and actual approvals are separate. `O-EXTRA` is a grouping only and must be split into independently scoped approvals.', '']
    for o in queue['decisions']:
        q += [
            f'## {o["id"]} — {o["gate"]}',
            f'**State:** {o["status"]}',
            f'**Preparation:** ' + ', '.join(o['preparation_tasks']),
            f'**Agent:** {o["agent_preparation"]}',
            f'**Owner:** {o["owner_action"]}',
            f'**After authorization:** {o["post_approval"]}',
            f'**Packet / decision:** {o.get("packet_ref") or "pending"} / {o.get("decision_ref") or "pending"}',
            '',
        ]
    (ROOT / 'OWNER_DECISION_QUEUE.md').write_text('\n'.join(q), encoding='utf-8')


def exit_check(reg, manifest):
    issues = []
    cur = reg['current_executable_sha']
    ev = {e['id']: e for e in manifest['evidence']}
    idx = {t['id']: t for t in reg['tasks']}
    for t in reg['tasks']:
        tid = t['id']
        st = t['engineering_status']
        if tid == 'W00-04':
            continue
        if st in DONE:
            if t['verified_sha'] != cur:
                issues.append(f'{tid}: evidence needs final-SHA revalidation')
        elif external_disposition(t):
            b = t['blocker']
            if b['evidence_ref'] not in ev:
                issues.append(f'{tid}: blocker evidence missing')
            if st == 'BLOCKED_DEPENDENCY':
                upstream = idx.get(b.get('upstream_task_id'))
                if not upstream or not external_disposition(upstream):
                    issues.append(f'{tid}: dependency not evidenced external hold')
            elif not (b.get('decision_id') or b.get('external_dependency_ref')):
                issues.append(f'{tid}: external blocker lacks actual decision/external reference')
        elif st in DISPOSITION:
            pass
        else:
            issues.append(f'{tid}: {st}; engineering still open')
    if idx.get('W10-06', {}).get('engineering_status') not in DONE:
        issues.append('Final dossier W10-06 not accepted')
    return issues


def main():
    p = argparse.ArgumentParser()
    p.add_argument('command', choices=['check', 'next', 'render', 'exit'])
    p.add_argument('--limit', type=int, default=20)
    args = p.parse_args()
    reg, manifest, queue = load()
    errors = checks(reg, manifest, queue, verify_files=True)
    if errors:
        print('\n'.join('ERROR: ' + e for e in errors))
        return 1
    if args.command == 'check':
        print(f'PASS: {len(reg["tasks"])} tasks, criterion-level evidence, on-disk SHA-256 artifacts, and independent review checks passed.')
    elif args.command == 'next':
        for t in ready(reg)[:args.limit]:
            print(f'{t["id"]} {t["priority"]} {t["engineering_status"]}: {t["title"]} | {t["next_action"]}')
        if not ready(reg):
            print('No ready work. Inspect holds and stale evidence; do not infer completion.')
    elif args.command == 'render':
        render(reg, queue)
        print('Rendered TODO.md and OWNER_DECISION_QUEUE.md')
    elif args.command == 'exit':
        issues = exit_check(reg, manifest)
        if issues:
            print('\n'.join('OPEN: ' + x for x in issues))
            return 2
        print('Substantive dossier exit checks passed. Independent human review still required; no operational approval implied.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
