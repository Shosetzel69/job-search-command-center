import sys
import subprocess
import unittest
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from source_orchestration import refresh_optimized_nile_after_commit

class OptimizedRetrieveHookTest(unittest.TestCase):
    def test_only_dev_opt_in_and_committed_corpus(self):
        run=Mock()
        for env in ({}, {"APP_ENV":"prod","JSCC_659_JOURNAL":"1"}, {"APP_ENV":"test","JSCC_659_JOURNAL":"1"}, {"APP_ENV":"dev"}):
            self.assertEqual(refresh_optimized_nile_after_commit({"status":"persisted"},env=env,run=run),"SKIPPED")
        env={"APP_ENV":"dev","JSCC_659_JOURNAL":"1"}
        self.assertEqual(refresh_optimized_nile_after_commit({"status":"failed"},env=env,run=run),"SKIPPED")
        run.assert_not_called()
        self.assertEqual(refresh_optimized_nile_after_commit({"status":"persisted"},env=env,run=run),"PASS")
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0][0],"node")
        self.assertTrue(run.call_args.kwargs["check"])
        run.side_effect=subprocess.TimeoutExpired("node",300)
        self.assertEqual(refresh_optimized_nile_after_commit({"status":"persisted"},env=env,run=run),"FAILED")
