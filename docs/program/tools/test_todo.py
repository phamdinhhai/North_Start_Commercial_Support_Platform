"""Helper-only tests for substantive todo.py validation guards. Do not count as Product tests."""
import copy
import hashlib
import pathlib
import unittest
import todo


def make_clean_seed():
    reg, _, queue = todo.load()
    reg = copy.deepcopy(reg)
    queue = copy.deepcopy(queue)
    for t in reg['tasks']:
        t['engineering_status'] = 'BACKLOG'
        t['layers'] = {f'L{i}': 'PENDING' for i in range(5)}
        t['criteria_status'] = ['PENDING'] * len(t['acceptance'])
        t['evidence_refs'] = []
        t['verified_sha'] = None
        t['reviewer'] = None
        t['blocker'] = None
        t.pop('criterion_evidence', None)
    for o in queue['decisions']:
        o['status'] = 'HOLD'
        o['decision_ref'] = None
    manifest = {'schema_version': 1, 'note': 'unit test seed', 'evidence': []}
    return reg, manifest, queue


class RegisterTests(unittest.TestCase):
    def setUp(self):
        self.r, self.e, self.q = make_clean_seed()

    def test_seed_graph(self):
        self.assertEqual(todo.checks(self.r, self.e, self.q, verify_files=False), [])
        self.assertEqual(len([t for t in self.r['tasks'] if t['stream_id']]), 32)
        self.assertEqual([t['id'] for t in todo.ready(self.r)], ['W00-01'])
        self.assertTrue(todo.exit_check(self.r, self.e))

    def test_missing_completion_evidence(self):
        self.r['tasks'][0]['engineering_status'] = 'ENGINEERING_COMPLETE'
        self.assertTrue(any('completion requires' in e for e in todo.checks(self.r, self.e, self.q, verify_files=False)))

    def test_cycle(self):
        self.r['tasks'][0]['dependencies'] = ['W00-02']
        self.assertTrue(any('cycle' in e for e in todo.checks(self.r, self.e, self.q, verify_files=False)))

    def test_incomplete_blocker(self):
        self.r['tasks'][0]['engineering_status'] = 'BLOCKED_EXTERNAL'
        self.assertTrue(any('blocker' in e for e in todo.checks(self.r, self.e, self.q, verify_files=False)))

    def test_fabricated_approval(self):
        self.q['decisions'][0]['status'] = 'APPROVED_SCOPED'
        self.assertTrue(any('decision/packet' in e for e in todo.checks(self.r, self.e, self.q, verify_files=False)))

    def test_rejects_blanket_evidence_and_self_review(self):
        t = self.r['tasks'][0]
        sha = self.r['current_executable_sha']
        tid = t['id']
        all_ids = [x['id'] for x in self.r['tasks'][:20]]
        t.update(
            engineering_status='ENGINEERING_COMPLETE',
            verified_sha=sha,
            reviewer='Antigravity',
            evidence_refs=['EV-BLANKET'],
            layers={k: 'PASS' for k in t['layers']},
            criteria_status=['PASS'] * len(t['acceptance']),
            criterion_evidence={
                str(i + 1): {'evidence_id': 'EV-BLANKET', 'source_ref': 'docs/program/README.md', 'assertion_summary': 'Generic blanket CI run'}
                for i in range(len(t['acceptance']))
            },
        )
        self.e['evidence'] = [{
            'id': 'EV-BLANKET',
            'kind': 'aggregate_ci',
            'task_ids': all_ids,
            'executable_sha': sha,
            'artifact_ref': 'docs/program/README.md',
            'sha256': 'a' * 64,
            'scope': 'blanket',
            'reviewer': 'Independent-QA',
            'result': 'PASS',
            'layers': ['L0', 'L1', 'L2', 'L3', 'L4'],
            'criteria_by_task': {tid: [1, 2, 3]},
        }]
        errs = todo.checks(self.r, self.e, self.q, verify_files=False)
        self.assertTrue(any('self-certified' in e for e in errs))
        self.assertTrue(any('blanket evidence' in e for e in errs))
        self.assertTrue(any('independent_review' in e for e in errs))

    def test_rejects_missing_or_mismatched_disk_artifact(self):
        sha = self.r['current_executable_sha']
        self.e['evidence'] = [{
            'id': 'EV-MISSING',
            'kind': 'task_specific',
            'task_ids': ['W00-01'],
            'executable_sha': sha,
            'artifact_ref': 'docs/program/evidence/does-not-exist.json',
            'sha256': 'b' * 64,
            'scope': 'missing file test',
            'reviewer': 'Independent-QA',
            'result': 'PASS',
            'layers': ['L0'],
            'criteria_by_task': {'W00-01': [1]},
        }]
        errs = todo.checks(self.r, self.e, self.q, verify_files=True)
        self.assertTrue(any('does not exist' in e for e in errs))

    def test_complete_unlock_with_substantive_criterion_evidence_and_stale_sha(self):
        t = self.r['tasks'][0]
        sha = self.r['current_executable_sha']
        tid = t['id']
        readme = todo.REPO_ROOT / 'docs/program/README.md'
        readme_sha = hashlib.sha256(readme.read_bytes()).hexdigest()
        qa_doc = todo.REPO_ROOT / 'docs/program/GOAL_CROSSWALK.md'
        qa_sha = hashlib.sha256(qa_doc.read_bytes()).hexdigest()
        t.update(
            engineering_status='ENGINEERING_COMPLETE',
            verified_sha=sha,
            reviewer='Independent-QA-UnitTest',
            evidence_refs=['EV-W00-01', 'EV-QA-W00'],
            layers={k: 'PASS' for k in t['layers']},
            criteria_status=['PASS'] * len(t['acceptance']),
            criterion_evidence={
                str(i + 1): {
                    'evidence_id': 'EV-W00-01',
                    'source_ref': 'docs/program/README.md',
                    'assertion_summary': f'Verified concrete criterion {i + 1} on exact SHA',
                }
                for i in range(len(t['acceptance']))
            },
        )
        self.e['evidence'] = [
            {
                'id': 'EV-W00-01',
                'kind': 'task_specific',
                'task_ids': [tid],
                'executable_sha': sha,
                'artifact_ref': 'docs/program/README.md',
                'sha256': readme_sha,
                'scope': 'W00-01 specific verification',
                'reviewer': 'Independent-QA-UnitTest',
                'result': 'PASS',
                'layers': ['L0', 'L1', 'L2', 'L3', 'L4'],
                'criteria_by_task': {tid: [1, 2, 3]},
            },
            {
                'id': 'EV-QA-W00',
                'kind': 'independent_review',
                'task_ids': [tid],
                'executable_sha': sha,
                'artifact_ref': 'docs/program/GOAL_CROSSWALK.md',
                'sha256': qa_sha,
                'scope': 'Independent QA review referencing W00-01',
                'reviewer': 'Independent-QA-UnitTest',
                'result': 'PASS',
                'layers': ['L4'],
                'criteria_by_task': {tid: [1, 2, 3]},
            },
        ]
        self.assertEqual(todo.checks(self.r, self.e, self.q, verify_files=True), [])
        self.assertIn('W00-02', [x['id'] for x in todo.ready(self.r)])
        self.r['current_executable_sha'] = 'b' * 40
        self.assertTrue(any('final-SHA' in e for e in todo.exit_check(self.r, self.e)))

    def test_rejects_stale_manifest_and_queue_executable_sha(self):
        self.e['executable_sha'] = 'a' * 40
        self.q['pinned_executable_sha'] = 'c' * 40
        errs = todo.checks(self.r, self.e, self.q, verify_files=False)
        self.assertTrue(any('EVIDENCE_MANIFEST.json executable_sha' in e for e in errs))
        self.assertTrue(any('OWNER_DECISION_QUEUE.json pinned_executable_sha' in e for e in errs))

    def test_rejects_invented_rbac_role_and_inconsistent_uat_thresholds(self):
        rubric = {
            'automatedPlaywrightNotSubstitute': True,
            'passingThresholds': {
                'unassistedTaskCompletionRateMin': 0.9,
                'maxUnintendedBacktracksPerTask': 1,
                'meanSusMin': 75,
                'meanSeqMin': 5.5,
            },
            'personas': [
                {'personaId': 'admin', 'rbacRole': 'admin'},
                {'personaId': 'manager', 'rbacRole': 'manager'},
                {'personaId': 'sales', 'rbacRole': 'sales'},
                {'personaId': 'marketing', 'rbacRole': 'manager'},
                {'personaId': 'cskh', 'rbacRole': 'cskh_custom_role'},
                {'personaId': 'viewer', 'rbacRole': 'viewer'},
            ],
        }
        good_doc = '>= 90%, <= 1 backtrack, SUS >= 75, SEQ >= 5.5'
        bad_doc = '>= 93%, <= 2 backtracks, SUS >= 75, SEQ >= 5.5'
        errs = todo.check_uat_consistency(rubric, good_doc, bad_doc)
        self.assertTrue(any('invalid rbacRole' in e for e in errs))
        self.assertTrue(any('stale inconsistent UAT threshold' in e for e in errs))


if __name__ == '__main__':
    unittest.main()
