"""Offline canonical paired deployment guard tests. No cloud calls."""
import copy
import unittest
from unittest.mock import patch
from scripts.deploy import paired_dev as d

SHA = "a" * 40
HEAD = "b" * 40
TREE = "c" * 40
DIG = "sha256:" + "d" * 64

class PairedDev(unittest.TestCase):
    def review(self):
        return {"id": 123, "issue_url": "https://api.github.com/repos/" + d.REPO + "/issues/760",
                "user": {"login": "Shosetzel69", "id": 266585932}, "author_association": "OWNER",
                "created_at": "2026-12-13T00:00:00Z", "updated_at": "2026-12-13T00:00:00Z",
                "body": "REVIEW_PASS\nHEAD_SHA=" + HEAD + "\nTREE_SHA=" + TREE}

    def test_exact_review(self):
        self.assertEqual(len(d.validate_review(self.review(), 760, HEAD, TREE)), 64)

    def test_report_review(self):
        c = self.review()
        c["body"] = "## Independent review\n\n**Verdict: \x60REVIEW_PASS\x60** — source accepted\n\n| Reviewed HEAD | \x60"+HEAD+"\x60 |\n| Tree | \x60"+TREE+"\x60 (verified locally) |"
        self.assertEqual(len(d.validate_review(c, 760, HEAD, TREE)), 64)

    def test_reject_review_mismatch_quotation_and_conflict(self):
        for patch in ({"body": "\x60\x60\x60\n" + self.review()["body"] + "\n\x60\x60\x60"},
                      {"body": self.review()["body"] + "\nREVIEW_FAIL"},
                      {"body": self.review()["body"].replace(HEAD, SHA)},
                      {"updated_at": "later"}, {"issue_url": "wrong"},
                      {"user": {"login": "other", "id": 1}}):
            c = self.review(); c.update(patch)
            with self.assertRaises(RuntimeError):
                d.validate_review(c, 760, HEAD, TREE)

    def ci(self):
        return [{"id": i + 1, "name": n, "path": d.WORKFLOWS[n], "head_sha": SHA,
                 "event": "push", "head_branch": "main", "repository": {"full_name": d.REPO},
                 "head_repository": {"full_name": d.REPO}, "status": "completed",
                 "conclusion": "success", "run_attempt": 1}
                for i, n in enumerate(sorted(d.CORE | {"Project sanity snapshot"}))]

    def test_canonical_ci(self):
        self.assertEqual(len(d.select_ci(self.ci(), SHA, "push", "main")), 4)

    def test_ci_wrong_path_and_rerun_fail_closed(self):
        for patch in ({"path": "wrong"}, {"head_sha": HEAD}, {"head_branch": "other"},
                      {"conclusion": "failure"}, {"run_attempt": 2}):
            rows = self.ci(); rows[0].update(patch)
            with self.assertRaises(RuntimeError):
                d.select_ci(rows, SHA, "push", "main")

    def test_newest_failure_blocks_old_pass(self):
        rows = self.ci()
        rows.append(dict(rows[0], id=999, conclusion="failure"))
        with self.assertRaises(RuntimeError):
            d.select_ci(rows, SHA, "push", "main")

    def test_only_control_delta_after_product(self):
        d.control_scope(list(d.CONTROL_ONLY))
        with self.assertRaises(RuntimeError):
            d.control_scope(["frontend/src/admin-shell.jsx"])

    def test_build_plan_pair_epoch_and_smoke(self):
        p = d.build_plan(SHA, 1797155300)
        self.assertEqual(len(p["images"]), 2)
        self.assertEqual(len([s for s in p["steps"] if s["id"].startswith("build-")]), 2)
        self.assertIn("SOURCE_DATE_EPOCH=1797155300", p["steps"][2]["args"])
        for s in p["steps"][-3:]:
            self.assertEqual(s["args"][:4], ["run", "--rm", "--network", "none"])
        self.assertEqual(p["serviceAccount"], d.BUILD_SA)
        self.assertNotEqual(d.hash_json(p), d.hash_json(d.build_plan(HEAD, 1797155300)))

    def build(self):
        p = d.build_plan(SHA, 1797155300)
        b = {"id": "build-id", "status": "SUCCESS", "serviceAccount": d.BUILD_SA,
             "steps": [dict(x, status="SUCCESS") for x in p["steps"]],
             "results": {"images": [{"name": t, "digest": DIG} for t in p["images"]]},
             "source": {"storageSource": {"bucket": "b", "object": "o"}},
             "sourceProvenance": {"resolvedStorageSource": {"bucket": "b", "object": "o", "generation": "42"}}}
        return b, p

    def test_build_provenance(self):
        b, p = self.build()
        self.assertEqual(d.verify_build(b, "build-id", p), {role: DIG for role in d.ROLES})

    def test_build_rejects_smoke_failure_and_wrong_source(self):
        for change in ("step", "archive", "digest", "entrypoint", "account"):
            b, p = self.build()
            if change == "step": b["steps"][-1]["status"] = "FAILURE"
            if change == "archive": b["sourceProvenance"]["resolvedStorageSource"]["object"] = "wrong"
            if change == "digest": b["results"]["images"][0]["digest"] = "latest"
            if change == "entrypoint": b["steps"][1]["entrypoint"] = "sh"
            if change == "account": b["serviceAccount"] = "wrong"
            with self.assertRaises(RuntimeError):
                d.verify_build(b, "build-id", p)

    def test_expected_job_changes_only_identity(self):
        task = {"serviceAccountName": d.SA, "timeoutSeconds": "123", "containers": [{
            "image": "old", "env": [{"name": "SOURCE_SHA", "value": HEAD},
            {"name": "SECRET", "valueFrom": {"secretKeyRef": {"name": "x"}}}],
            "args": ["unchanged"]}]}
        original = copy.deepcopy(task)
        new = d.expected_task(task, "new", SHA)
        self.assertEqual(task, original)
        self.assertEqual(d.values(new)["SOURCE_SHA"], SHA)
        self.assertEqual(new["containers"][0]["args"], ["unchanged"])
        self.assertEqual(new["containers"][0]["env"][0]["valueFrom"], {"secretKeyRef": {"name": "x"}})

    def test_duplicate_runtime_env_rejected(self):
        with self.assertRaises(RuntimeError):
            d.normalized({"containers": [{"env": [{"name": "A"}, {"name": "A"}]}]})


    def test_idle_denies_unresolved_execution(self):
        with patch.object(d, "gj", return_value=[{"status": {"conditions": []}}]), patch.object(d, "absent") as absent:
            with self.assertRaises(RuntimeError):
                d.idle()
            absent.assert_not_called()

    def test_owned_lock_generation_required(self):
        with patch.object(d, "storage", return_value=(200, {"generation": "77"})):
            with self.assertRaises(RuntimeError):
                d.held("42")
        with patch.object(d, "storage", side_effect=[(200, {"generation": "42"}), (204, {})]) as storage:
            d.release_lock("42")
            storage.assert_called_with(d.LOCK, "DELETE", generation="42")

    def test_registry_fail_closed_for_existing_tag(self):
        with patch.object(d, "cmd", return_value="true"), patch.object(d, "image_digest", return_value=DIG):
            with self.assertRaises(RuntimeError):
                d.registry_preflight(SHA)
        with patch.object(d, "cmd", return_value="false"):
            with self.assertRaises(RuntimeError):
                d.registry_preflight(SHA)

if __name__ == "__main__":
    unittest.main()
