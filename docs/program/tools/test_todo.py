"""Helper-only tests. Do not count these as North Start Product tests."""
import copy, unittest
import todo
class RegisterTests(unittest.TestCase):
    def setUp(self): self.r,self.e,self.q=todo.load()
    def test_seed_graph(self):
        self.assertEqual(todo.checks(self.r,self.e,self.q),[])
        self.assertEqual(len([t for t in self.r['tasks'] if t['stream_id']]),32)
        self.assertEqual([t['id'] for t in todo.ready(self.r)],['W00-01'])
        self.assertTrue(todo.exit_check(self.r,self.e))
    def test_missing_completion_evidence(self):
        self.r['tasks'][0]['engineering_status']='ENGINEERING_COMPLETE'
        self.assertTrue(any('completion requires' in e for e in todo.checks(self.r,self.e,self.q)))
    def test_cycle(self):
        self.r['tasks'][0]['dependencies']=['W00-02']
        self.assertTrue(any('cycle' in e for e in todo.checks(self.r,self.e,self.q)))
    def test_incomplete_blocker(self):
        self.r['tasks'][0]['engineering_status']='BLOCKED_EXTERNAL'
        self.assertTrue(any('blocker' in e for e in todo.checks(self.r,self.e,self.q)))
    def test_fabricated_approval(self):
        self.q['decisions'][0]['status']='APPROVED_SCOPED'
        self.assertTrue(any('decision/packet' in e for e in todo.checks(self.r,self.e,self.q)))
    def test_complete_unlock_and_stale_sha(self):
        # In-memory dummy evidence solely for testing helper behavior; not written to manifest.
        t=self.r['tasks'][0]; sha=self.r['current_executable_sha']; id=t['id']
        t.update(engineering_status='ENGINEERING_COMPLETE',verified_sha=sha,reviewer='test reviewer',evidence_refs=['test-evidence'],layers={k:'PASS' for k in t['layers']},criteria_status=['PASS']*len(t['acceptance']))
        self.e['evidence']=[dict(id='test-evidence',task_ids=[id],executable_sha=sha,artifact_ref='TEST ONLY',sha256='a'*64,scope='helper test',reviewer='test reviewer',result='PASS',layers=list(t['layers']),criteria_by_task={id:list(range(1,len(t['acceptance'])+1))})]
        self.assertEqual(todo.checks(self.r,self.e,self.q),[])
        self.assertIn('W00-02',[t['id'] for t in todo.ready(self.r)])
        self.r['current_executable_sha']='b'*40
        self.assertTrue(any('final-SHA' in e for e in todo.exit_check(self.r,self.e)))
if __name__=='__main__':unittest.main()
