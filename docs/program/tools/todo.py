#!/usr/bin/env python3
"""Local task-register consistency checker and Markdown renderer; never executes provider calls or grants authority."""
import argparse, hashlib, json, pathlib, re, sys
from collections import Counter
ROOT=pathlib.Path(__file__).resolve().parents[1]
VALID={'BACKLOG','READY','IMPLEMENTING','INTEGRATING','VERIFYING','FAILED_REWORK','BLOCKED_EXTERNAL','BLOCKED_DEPENDENCY','ENGINEERING_COMPLETE','READY_FOR_OWNER','UNSUPPORTED_PROVEN','NOT_APPLICABLE_APPROVED'}
DONE={'ENGINEERING_COMPLETE','READY_FOR_OWNER'}
DISPOSITION={'UNSUPPORTED_PROVEN','NOT_APPLICABLE_APPROVED'}
BLOCK={'BLOCKED_EXTERNAL','BLOCKED_DEPENDENCY'}
SHA=re.compile(r'^[0-9a-f]{40}$')
LAYERS={f'L{i}' for i in range(5)}
ORDER={'P0':0,'P1':1,'P2':2}
def load():
    return tuple(json.loads((ROOT/f).read_text(encoding='utf-8')) for f in ('TASK_REGISTER.json','EVIDENCE_MANIFEST.json','OWNER_DECISION_QUEUE.json'))
def checks(reg,manifest,queue):
    errors=[]; ts=reg['tasks']; index={t['id']:t for t in ts}; ev=manifest['evidence']; evid={e['id']:e for e in ev}; gates={o['id'] for o in queue['decisions']}; current=reg['current_executable_sha']
    if len(index)!=len(ts):errors.append('Duplicate task ID')
    if len(evid)!=len(ev):errors.append('Duplicate evidence ID')
    if len(gates)!=len(queue['decisions']):errors.append('Duplicate Owner decision ID')
    if not SHA.fullmatch(current):errors.append('Invalid current executable SHA')
    master=ROOT/reg['master_file']
    if not master.is_file() or hashlib.sha256(master.read_bytes()).hexdigest()!=reg['master_sha256']:errors.append('Master document differs from pinned reference; review and update traceability before changing it')
    streams=[t['stream_id'] for t in ts if t.get('stream_id')]
    if len(streams)!=len(set(streams)):errors.append('Duplicate stream ID')
    for o in queue['decisions']:
        for d in o['preparation_tasks']:
            if d not in index:errors.append(f'{o["id"]}: unknown preparation task {d}')
        if o['status'] not in {'HOLD','PREPARING','READY_FOR_OWNER','APPROVED_SCOPED','REJECTED','EXPIRED','EXECUTED_VERIFIED'}:errors.append(f'{o["id"]}: invalid decision state')
        if o['status'] in {'APPROVED_SCOPED','EXECUTED_VERIFIED'} and not(o.get('decision_ref') and o.get('packet_ref')):errors.append(f'{o["id"]}: missing actual scoped decision/packet references')
    visiting=set();visited=set()
    def dfs(id):
        if id in visiting:errors.append(f'Dependency cycle at {id}');return
        if id in visited or id not in index:return
        visiting.add(id)
        for d in index[id]['dependencies']:dfs(d)
        visiting.remove(id);visited.add(id)
    for t in ts:
        id=t['id']; status=t['engineering_status']; dfs(id)
        if status not in VALID:errors.append(f'{id}: invalid engineering status')
        if set(t['layers'])!=LAYERS or any(v not in {'PASS','PENDING','FAIL'} for v in t['layers'].values()):errors.append(f'{id}: invalid L0-L4 states')
        if len(t['criteria_status'])!=len(t['acceptance']) or any(v not in {'PASS','PENDING','FAIL'} for v in t['criteria_status']):errors.append(f'{id}: invalid acceptance states')
        for d in t['dependencies']:
            if d not in index:errors.append(f'{id}: unknown dependency {d}')
        for g in t['owner_gates']:
            if g not in gates:errors.append(f'{id}: unknown gate {g}')
        for e in t['evidence_refs']:
            if e not in evid:errors.append(f'{id}: unknown evidence {e}')
            elif id not in evid[e].get('task_ids',[]):errors.append(f'{id}: evidence {e} not mapped to task')
        if status in DONE:
            if any(v!='PASS' for v in t['layers'].values()) or any(v!='PASS' for v in t['criteria_status']):errors.append(f'{id}: completion requires all L0-L4 and specific acceptance criteria PASS')
            if not SHA.fullmatch(t.get('verified_sha') or '') or not t.get('reviewer') or not t['evidence_refs']:errors.append(f'{id}: completion requires SHA, independent review and evidence')
            mapped=[evid[e] for e in t['evidence_refs'] if e in evid and evid[e].get('executable_sha')==t.get('verified_sha') and id in evid[e].get('task_ids',[]) and evid[e].get('result')=='PASS']
            covered=set(x for e in mapped for x in e.get('layers',[]))
            if not LAYERS<=covered:errors.append(f'{id}: exact-SHA evidence must cover all L0-L4')
            if not all(str(i+1) in {str(x) for e in mapped for x in e.get('criteria_by_task',{}).get(id,[])} for i in range(len(t['acceptance']))):errors.append(f'{id}: exact-SHA evidence must cover every task-specific criterion')
            if t.get('blocker'):errors.append(f'{id}: accepted task still carries blocker; separate live holds from engineering')
            for d in t['dependencies']:
                if d in index and not dependency_satisfied(index[d],id):errors.append(f'{id}: incomplete prerequisite {d}')
        if status in BLOCK:
            b=t.get('blocker') or {}
            if not all(b.get(k) for k in ('reason','reproduction','remaining_work','unblock_condition','next_independent_action')):errors.append(f'{id}: incomplete blocker record')
            if b.get('decision_id') and b['decision_id'] not in gates:errors.append(f'{id}: unknown blocker decision')
            if b.get('independent_work_complete') is True and b.get('evidence_ref') not in evid:errors.append(f'{id}: claimed independent work closure needs mapped blocker evidence')
            if status=='BLOCKED_DEPENDENCY' and not b.get('upstream_task_id'):errors.append(f'{id}: dependency blocker needs upstream task ID')
            if b.get('upstream_task_id') and b['upstream_task_id'] not in t['dependencies']:errors.append(f'{id}: upstream blocker not a declared dependency')
        if status in DISPOSITION:
            b=t.get('disposition') or {}
            if not all(b.get(k) for k in ('evidence_ref','impact','alternatives','approved_scope_ref')) or b.get('evidence_ref') not in evid:errors.append(f'{id}: unsupported/out-of-scope requires evidenced disposition and approved scope reference')
        if t.get('live_status')=='LIVE_VERIFIED' or t.get('operational_status')=='OPERATIONALLY_ACCEPTED':
            if not t.get('live_evidence_refs') or not t.get('live_authorization_refs'):errors.append(f'{id}: live/operational status lacks actual evidence and authorization references')
            for e in t.get('live_evidence_refs',[]):
                if e not in evid:errors.append(f'{id}: unknown live evidence {e}')
            if t.get('operational_status')=='OPERATIONALLY_ACCEPTED' and not t.get('operational_acceptance_ref'):errors.append(f'{id}: operational acceptance reference required')
    for e in ev:
        if not all(e.get(k) for k in ('id','task_ids','executable_sha','artifact_ref','sha256','scope','reviewer','result')):errors.append(f'{e.get("id")}: incomplete evidence metadata')
        if not SHA.fullmatch(e.get('executable_sha','')):errors.append(f'{e.get("id")}: invalid evidence SHA')
        if not re.fullmatch(r'[0-9a-f]{64}',e.get('sha256','')):errors.append(f'{e.get("id")}: invalid artifact SHA-256')
        if any(i not in index for i in e.get('task_ids',[])):errors.append(f'{e.get("id")}: unknown mapped task')
    return errors

def external_disposition(t):
    b=t.get('blocker') or {}
    return t.get('engineering_status') in BLOCK and b.get('independent_work_complete') is True and bool(b.get('evidence_ref')) and bool(b.get('decision_id') or b.get('external_dependency_ref') or b.get('upstream_task_id'))
def dependency_satisfied(t,dependent):
    # Normal tasks need actual engineering-complete prerequisites. The final dossier may explicitly document genuine external holds.
    return t['engineering_status'] in DONE or (dependent=='W10-06' and (external_disposition(t) or t['engineering_status'] in DISPOSITION))
def eligible(t,index):
    if t['engineering_status'] not in {'BACKLOG','READY','FAILED_REWORK','IMPLEMENTING','INTEGRATING','VERIFYING'}:return False
    return all(d in index and dependency_satisfied(index[d],t['id']) for d in t['dependencies'])
def ready(reg):
    idx={t['id']:t for t in reg['tasks']}
    return sorted([t for t in reg['tasks'] if eligible(t,idx)],key=lambda t:(ORDER.get(t['priority'],9),0 if t['engineering_status']=='FAILED_REWORK' else 1,t['id']))
def render(reg,queue):
    ts=reg['tasks'];counts=Counter(t['engineering_status'] for t in ts);idx={t['id']:t for t in ts}
    s=['# NORTH START — MASTER TODO & ACCEPTANCE CHECKLIST','','**Generated view.** Edit `TASK_REGISTER.json` and `EVIDENCE_MANIFEST.json`, then run `python tools/todo.py render`. Do not maintain a competing status register.','','Read [Master Execution Order]('+reg['master_file']+') and [START HERE](README.md) first. Baseline: `'+reg['reference_executable_sha']+'`; current tracked executable: `'+reg['current_executable_sha']+'`. '+reg['baseline_note'],'','## Program status','',f'- Tasks: {len(ts)}; data streams and avatar tracks: {sum(bool(t.get("stream_id")) for t in ts)}.','- Engineering: '+', '.join(f'{k}: {v}' for k,v in sorted(counts.items()))+'.','- Actual live/operational acceptance is separate. An empty checkbox is not a claim that implementation is absent.','- Mandatory: L0 contract, L1 implementation, L2 durable data, L3 actual runtime, L4 Product/consumer verification; specific criteria + reviewed evidence.','- Owner gate holds do not stop independent engineering. A blocked task is not DONE.','- Workstream W00-04 is nonblocking housekeeping; preserve sensitive holds.','','## Ready / resume now','']
    for t in ready(reg):s.append(f'- **{t["id"]}** [{t["priority"]}] {t["title"]} — {t["engineering_status"]}')
    if not ready(reg):s.append('- No structurally ready task. Check blockers, revalidation and dependency evidence; do not assume campaign complete.')
    names={'W00':'Baseline & register','W01':'Shared acquisition','W02':'Pancake','W03':'Meta Ads','W04':'TikTok Ads','W05':'Commercial integrity','W06':'Product experience','W07':'AI Core Brain','W08':'Workforce & automation','W09':'Commercial journeys','W10':'QA & readiness'}
    for w,name in names.items():
        group=[t for t in ts if t['workstream']==w];s+=['',f'## {w} — {name} ({sum(t["engineering_status"] in DONE for t in group)}/{len(group)} engineering accepted)','']
        for t in group:
            tick='x' if t['engineering_status'] in DONE else ' ';s += [f'### [{tick}] {t["id"]} — {t["title"]}',f'- **State:** `{t["engineering_status"]}` | **Priority:** {t["priority"]} | **Depends:** '+(', '.join(t['dependencies']) or 'none'),f'- **Master:** {t["master_ref"]}'+(f' | **Stream:** `{t["stream_id"]}`' if t.get('stream_id') else ''),f'- **Build/integrate:** {t["build"]}',f'- **Owner gates (live/operational only):** '+(', '.join(t['owner_gates']) or 'none specific'),f'- **Universal DoD:** '+ ' · '.join(f'{l} {v}' for l,v in t['layers'].items()),'- **Task-specific acceptance:**']
            for i,c in enumerate(t['acceptance']):s.append(f'  - [{"x" if t["criteria_status"][i]=="PASS" else " "}] {i+1}. {c}')
            s += [f'- **Evidence:** '+(', '.join(t['evidence_refs']) or 'pending'),f'- **Reviewer / SHA:** {t.get("reviewer") or "pending"} / {t.get("verified_sha") or "pending"}',f'- **Next:** {t["next_action"]}']
            if t.get('blocker'):s.append('- **Blocker:** '+json.dumps(t['blocker'],ensure_ascii=False))
            s.append('')
    s+=['## Stop rules','','Do not stop while a ready engineering task remains. Finish or repair the current outcome; parallelize independent tasks; document genuine external blockers and keep working. W10-06 is a dossier exit, not a grant. Revalidate all mandatory accepted tasks against the final executable SHA.','']
    (ROOT/'TODO.md').write_text('\n'.join(s),encoding='utf-8')
    q=['# Consolidated Owner Decision Queue','','Generated view of `OWNER_DECISION_QUEUE.json`. All seed entries are HOLD; none grants permission. Exact packets and actual approvals are separate. `O-EXTRA` is a grouping only and must be split into independently scoped approvals.','']
    for o in queue['decisions']:
        q += [f'## {o["id"]} — {o["gate"]}',f'**State:** {o["status"]}',f'**Preparation:** '+', '.join(o['preparation_tasks']),f'**Agent:** {o["agent_preparation"]}',f'**Owner:** {o["owner_action"]}',f'**After authorization:** {o["post_approval"]}',f'**Packet / decision:** {o.get("packet_ref") or "pending"} / {o.get("decision_ref") or "pending"}','']
    (ROOT/'OWNER_DECISION_QUEUE.md').write_text('\n'.join(q),encoding='utf-8')
def exit_check(reg,manifest):
    issues=[]; cur=reg['current_executable_sha']; ev={e['id']:e for e in manifest['evidence']}; idx={t['id']:t for t in reg['tasks']}
    for t in reg['tasks']:
        id=t['id'];st=t['engineering_status']
        if id=='W00-04':continue
        if st in DONE:
            if t['verified_sha']!=cur:issues.append(f'{id}: evidence needs final-SHA revalidation')
        elif external_disposition(t):
            b=t['blocker']
            if b['evidence_ref'] not in ev:issues.append(f'{id}: blocker evidence missing')
            if st=='BLOCKED_DEPENDENCY':
                upstream=idx.get(b.get('upstream_task_id'))
                if not upstream or not external_disposition(upstream):issues.append(f'{id}: dependency not evidenced external hold')
            elif not (b.get('decision_id') or b.get('external_dependency_ref')):issues.append(f'{id}: external blocker lacks actual decision/external reference')
        elif st in DISPOSITION:pass
        else:issues.append(f'{id}: {st}; engineering still open')
    if idx.get('W10-06',{}).get('engineering_status') not in DONE:issues.append('Final dossier W10-06 not accepted')
    return issues

def main():
    p=argparse.ArgumentParser();p.add_argument('command',choices=['check','next','render','exit']);p.add_argument('--limit',type=int,default=20);args=p.parse_args();reg,manifest,queue=load();errors=checks(reg,manifest,queue)
    if errors:
        print('\n'.join('ERROR: '+e for e in errors));return 1
    if args.command=='check':print(f'PASS: {len(reg["tasks"])} tasks, valid dependency graph and register structure. No test results or provider grants verified by this script.')
    elif args.command=='next':
        for t in ready(reg)[:args.limit]:print(f'{t["id"]} {t["priority"]} {t["engineering_status"]}: {t["title"]} | {t["next_action"]}')
        if not ready(reg):print('No ready work. Inspect holds and stale evidence; do not infer completion.')
    elif args.command=='render':render(reg,queue);print('Rendered TODO.md and OWNER_DECISION_QUEUE.md')
    elif args.command=='exit':
        issues=exit_check(reg,manifest)
        if issues:print('\n'.join('OPEN: '+x for x in issues));return 2
        print('Structural dossier exit checks passed. Independent human/agent review still required; no operational approval implied.')
    return 0
if __name__=='__main__':sys.exit(main())
