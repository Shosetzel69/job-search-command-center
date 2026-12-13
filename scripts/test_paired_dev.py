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


class TagLifecycle(unittest.TestCase):
    OLD = d.SERVICE + "-00100-old"
    NEW = d.SERVICE + "-r" + "1" * 16
    TAG = "gd" + SHA[:10]
    URL = "https://jscc-command-api-dev-828902654738.europe-west1.run.app"

    def svc(self):
        return {"metadata": {"name": d.SERVICE}, "spec": {"template": {"spec": {
            "serviceAccountName": d.SA, "containers": [{"image": d.REGISTRY + "/jscc-service@" + DIG,
            "env": [{"name": "APP_ENV", "value": "dev"}, {"name": "SOURCE_SHA", "value": HEAD},
                    {"name": "RUNTIME_DATA_SHA", "value": HEAD}, {"name": "SECRET", "valueFrom": {"secretKeyRef": {"name": "x"}}}]}]}},
            "traffic": [{"revisionName": self.OLD, "percent": 100}]},
            "status": {"url": self.URL, "latestCreatedRevisionName": self.OLD, "latestReadyRevisionName": self.OLD,
                       "traffic": [{"revisionName": self.OLD, "percent": 100}]}}

    def tagged(self, base, tag=None, revision=None):
        obj = copy.deepcopy(base)
        row = {"revisionName": revision or self.NEW, "percent": 0, "tag": tag or self.TAG,
               "url": "https://" + (tag or self.TAG) + "---jscc-command-api-dev-test.a.run.app"}
        obj["spec"]["traffic"].append(dict(row))
        obj["status"]["traffic"].append(dict(row))
        return obj

    def test_preflight_zero_both_views(self):
        d.clean_preflight(self.svc())
        for view in ("spec", "status"):
            bad = self.svc()
            bad[view]["traffic"].append({"tag": "unknown", "revisionName": self.NEW})
            with self.assertRaises(RuntimeError):
                d.clean_preflight(bad)

    def test_existing_recovery_lock_denies_retry_before_creation(self):
        with patch.object(d, "storage", return_value=(200, {"generation": "42"})) as storage:
            with self.assertRaises(RuntimeError):
                d.acquire(SHA, "new-operation")
            storage.assert_called_once_with(d.LOCK)

    def test_desired_latest_tag_requires_exact_observed_and_latest_created(self):
        obj = self.tagged(self.svc())
        desired = obj["spec"]["traffic"][1]
        desired.pop("revisionName")
        desired["latestRevision"] = True
        obj["status"]["latestCreatedRevisionName"] = self.NEW
        self.assertEqual(len(d.tag_rows(obj, self.TAG, self.NEW)), 1)
        obj["status"]["latestCreatedRevisionName"] = self.OLD
        with self.assertRaises(RuntimeError):
            d.tag_rows(obj, self.TAG, self.NEW)

    def desired_only(self, base, tag=None):
        obj = self.tagged(base, tag)
        obj["status"]["traffic"] = [r for r in obj["status"]["traffic"] if not r.get("tag")]
        obj["status"].update(latestCreatedRevisionName=self.NEW, latestReadyRevisionName=self.OLD)
        row = obj["spec"]["traffic"][-1]
        row.pop("revisionName")
        row["latestRevision"] = True
        return obj

    def test_desired_only_abort_is_narrow_and_fail_closed(self):
        obj = self.desired_only(self.svc())
        with self.assertRaises(RuntimeError):
            d.tag_rows(obj, self.TAG, self.NEW)
        self.assertEqual(len(d.tag_rows(obj, self.TAG, self.NEW, abort_old_revision=self.OLD)), 1)
        for mutate in (
            lambda s: s["status"].update(latestCreatedRevisionName=self.OLD),
            lambda s: s["status"].update(latestReadyRevisionName=self.NEW),
            lambda s: s["spec"]["traffic"][-1].update(percent=1),
            lambda s: s["spec"]["traffic"][-1].update(tag="foreign"),
            lambda s: s["spec"]["traffic"][0].update(latestRevision=True),
            lambda s: s["spec"]["traffic"][0].update(revisionName=self.NEW),
            lambda s: s["status"]["traffic"][0].update(revisionName=self.NEW),
            lambda s: s["spec"]["traffic"][-1].update(revisionName=self.OLD),
        ):
            bad = copy.deepcopy(obj)
            mutate(bad)
            with self.assertRaises(RuntimeError):
                d.tag_rows(bad, self.TAG, self.NEW, abort_old_revision=self.OLD)
        observed_only = self.tagged(self.svc())
        observed_only["spec"]["traffic"].pop()
        with self.assertRaises(RuntimeError):
            d.tag_rows(observed_only, self.TAG, self.NEW, abort_old_revision=self.OLD)

    def test_unready_revision_proof_requires_immutable_spec_and_no_digest_conflict(self):
        expected = self.svc()
        rr = {"metadata": {"name": self.NEW}, "spec": copy.deepcopy(d.guard.shape(expected)), "status": {}}
        with patch.object(d, "revision", return_value=rr):
            with self.assertRaises(RuntimeError):
                d.revision_proof(self.NEW, expected, DIG)
            d.revision_proof(self.NEW, expected, DIG, allow_unready=True)
            rr["status"]["imageDigest"] = "sha256:" + "f" * 64
            with self.assertRaises(RuntimeError):
                d.revision_proof(self.NEW, expected, DIG, allow_unready=True)
            rr["status"] = {}
            rr["spec"]["containers"][0]["image"] = "wrong-image"
            with self.assertRaises(RuntimeError):
                d.revision_proof(self.NEW, expected, DIG, allow_unready=True)

    def test_config_only_preserves_image_source_and_secret(self):
        before = self.svc()
        delta = {"JSCC_DEV_SCHEDULER_ENABLED": "true", "JSCC_DEV_SCHEDULER_CALLER_SUB": "123456789012345"}
        new = d.target_template(before, HEAD, DIG, delta)
        self.assertEqual(d.guard.shape(new)["containers"][0]["image"], d.guard.shape(before)["containers"][0]["image"])
        for k, v in d.guard.env(before).items():
            self.assertEqual(d.guard.env(new)[k], v)
        self.assertEqual(d.guard.env(new)["JSCC_DEV_SCHEDULER_ENABLED"]["value"], "true")
        self.assertNotIn("JSCC_DEV_SCHEDULER_ENABLED", d.guard.env(before))

    def test_staged_exact_tag_and_candidate(self):
        before = self.svc()
        target = d.target_template(before, SHA, DIG, None)
        staged = self.tagged(target)
        staged["status"].update(latestCreatedRevisionName=self.NEW, latestReadyRevisionName=self.NEW)
        with patch.object(d, "revision_proof"):
            self.assertIn(self.TAG, d.stage_verify(before, staged, target, SHA, DIG, self.TAG, self.NEW))
            with self.assertRaises(RuntimeError):
                d.stage_verify(before, staged, target, SHA, DIG, self.TAG, self.OLD)

    def test_cleanup_rejects_foreign_or_drift_and_removes_only_owned(self):
        base = self.svc()
        owned = self.tagged(base)
        job = d.guard.shape(base)
        with patch.object(d, "revision_proof"), patch.object(d, "scheduler_unchanged"), \
             patch.object(d, "held"), patch.object(d, "idle"), patch.object(d, "task", return_value=job), \
             patch.object(d, "service", return_value=owned), patch.object(d, "g") as cloud:
            for bad in (self.tagged(base, "unknown"), self.tagged(base, revision=self.OLD), self.tagged(owned, "other")):
                with self.assertRaises(RuntimeError):
                    d.cleanup_owned("1", bad, self.TAG, self.NEW, base, DIG, job, {})
            cloud.assert_not_called()
            d.cleanup_owned("1", owned, self.TAG, self.NEW, base, DIG, job, {})
            cloud.assert_called_once_with("run", "services", "update-traffic", d.SERVICE, "--remove-tags=" + self.TAG)
            cloud.reset_mock()
            d.cleanup_owned("1", base, self.TAG, self.NEW, base, DIG, job, {})
            with self.assertRaises(RuntimeError):
                d.cleanup_owned("1", base, self.TAG, self.NEW, base, DIG, job, {}, required=True)
            cloud.assert_not_called()

    def test_scheduler_rejects_tag_target(self):
        jobs = [{"name": f"projects/{d.DEV}/locations/{d.REGION}/jobs/other",
                 "httpTarget": {"uri": "https://gd123---jscc-command-api-dev-x.a.run.app/tick"}}]
        import json
        with patch.object(d, "cmd", return_value=json.dumps(jobs)):
            with self.assertRaises(RuntimeError):
                d.scheduler_snapshot(self.svc())

    def test_healthy_cutover_cleanup_failure_never_rolls_back(self):
        self.transaction("cleanup")

    def test_paired_success(self):
        self.transaction("success")

    def test_config_only_success_no_build_or_job_update(self):
        self.transaction("config")

    def test_partial_stage_failure_cleans_owned_tag(self):
        self.transaction("partial")

    def test_desired_only_failed_stage_cleans_owned_tag(self):
        self.transaction("desired-only")

    def test_desired_only_ambiguous_stage_never_mutates(self):
        self.transaction("desired-drift")

    def test_desired_only_cleanup_failure_retains_old_pair(self):
        self.transaction("desired-cleanup")

    def test_cutover_failure_rolls_back_pair_and_cleans(self):
        self.transaction("cutover")

    def test_stage_failure_without_side_effect(self):
        self.transaction("no-stage")

    def test_foreign_tag_after_partial_stage_blocks_all_mutation(self):
        self.transaction("foreign")

    def test_rollback_cleanup_failure_retains_restored_pair(self):
        self.transaction("rollback-cleanup")

    def transaction(self, mode):
        from contextlib import ExitStack
        from pathlib import Path
        from tempfile import TemporaryDirectory
        import types
        before = self.svc()
        old_job = copy.deepcopy(d.guard.shape(before))
        old_job["containers"][0]["image"] = d.REGISTRY + "/jscc@" + DIG
        sha = HEAD if mode == "config" else SHA
        delta = {"JSCC_DEV_SCHEDULER_ENABLED": "true", "JSCC_DEV_SCHEDULER_CALLER_SUB": "123456789012345"} if mode == "config" else None
        target = d.target_template(before, sha, DIG, delta)
        tag = "gc" + "1" * 16 if delta else self.TAG
        staged = self.tagged(target, tag)
        staged["status"].update(latestCreatedRevisionName=self.NEW, latestReadyRevisionName=self.NEW)
        if mode.startswith("desired-"):
            staged = self.desired_only(target, tag)
            if mode == "desired-drift":
                staged["status"]["latestCreatedRevisionName"] = self.OLD
        state = {"service": before, "job": old_job}
        def cloud(*args):
            if args[2] == "update":
                if mode == "no-stage":
                    raise RuntimeError("no side effect")
                state["service"] = staged
                if mode == "foreign":
                    state["service"] = self.tagged(staged, "unknown")
                if mode in ("partial", "foreign", "rollback-cleanup") or mode.startswith("desired-"):
                    raise RuntimeError("partial stage")
            elif args[-1].startswith("--to-revisions="):
                rev = args[-1].split("=")[1]
                updated = copy.deepcopy(staged)
                for view in ("spec", "status"):
                    updated[view]["traffic"][0]["revisionName"] = rev
                state["service"] = updated
                if mode == "cutover" and rev == self.NEW:
                    raise RuntimeError("cutover response lost")
            elif args[-1].startswith("--remove-tags="):
                if mode in ("cleanup", "rollback-cleanup", "desired-cleanup"):
                    raise RuntimeError("cleanup failed")
                updated = copy.deepcopy(state["service"])
                for view in ("spec", "status"):
                    updated[view]["traffic"] = [r for r in updated[view]["traffic"] if not r.get("tag")]
                state["service"] = updated
        with TemporaryDirectory() as temp, ExitStack() as stack:
            mocks = {}
            for name, kw in {
                "acquire": {"return_value": "42"}, "held": {}, "idle": {}, "remote_main": {"return_value": HEAD},
                "service": {"side_effect": lambda: copy.deepcopy(state["service"])},
                "task": {"side_effect": lambda: copy.deepcopy(state["job"])},
                "scheduler_snapshot": {"return_value": {}}, "health": {}, "revision_proof": {"return_value": "proof"},
                "revision": {}, "build_pair": {"return_value": {"jscc": DIG, "jscc-service": DIG}},
                "config_delta": {"return_value": delta}, "release_lock": {}, "event": {},
                "g": {"side_effect": cloud}, "update_job": {"side_effect": lambda job: state.update(job=copy.deepcopy(job))}
            }.items():
                mocks[name] = stack.enter_context(patch.object(d, name, **kw))
            stack.enter_context(patch.object(d.guard, "serving_revision_identity", return_value=True))
            stack.enter_context(patch.object(d.uuid, "uuid4", return_value=types.SimpleNamespace(hex="1"*32)))
            rel = {"sha": sha, "tree": TREE}
            if mode in ("partial", "cutover", "cleanup", "no-stage", "foreign", "rollback-cleanup") or mode.startswith("desired-"):
                with self.assertRaises(RuntimeError):
                    d.deploy(rel, HEAD, None, None, Path(temp), before, old_job, self.OLD, HEAD, delta)
                mocks["release_lock"].assert_not_called()
                self.assertFalse((Path(temp) / "release-readback.json").exists())
            else:
                d.deploy(rel, HEAD, None, None, Path(temp), before, old_job, self.OLD, HEAD, delta)
                mocks["release_lock"].assert_called_once_with("42")
                self.assertTrue((Path(temp) / "release-readback.json").exists())
            if mode == "config":
                mocks["build_pair"].assert_not_called()
                mocks["update_job"].assert_not_called()
            if mode == "cleanup":
                self.assertEqual(d.guard.serving(state["service"]), self.NEW)
                self.assertTrue(any(c.args[0] == "CLEANUP_UNVERIFIED" for c in mocks["event"].call_args_list))
            elif mode in ("foreign", "desired-drift"):
                self.assertEqual(mocks["g"].call_count, 1)
                mocks["update_job"].assert_not_called()
                self.assertTrue(any(c.args[0] == "ROLLBACK_UNVERIFIED" for c in mocks["event"].call_args_list))
            elif mode in ("rollback-cleanup", "desired-cleanup"):
                self.assertEqual(d.guard.serving(state["service"]), self.OLD)
                self.assertEqual(d.normalized(state["job"]), d.normalized(old_job))
                self.assertTrue((Path(temp) / "rollback-pair.json").exists())
                self.assertTrue(any(c.args[0] == "CLEANUP_UNVERIFIED" for c in mocks["event"].call_args_list))
                self.assertFalse(any(c.args[0] == "ROLLBACK_UNVERIFIED" for c in mocks["event"].call_args_list))
            else:
                self.assertFalse(d.tag_rows(state["service"]))
                if mode in ("partial", "cutover", "no-stage", "desired-only"):
                    self.assertEqual(d.guard.serving(state["service"]), self.OLD)
                    self.assertEqual(d.normalized(state["job"]), d.normalized(old_job))
                    self.assertTrue((Path(temp) / "rollback-readback.json").exists())
                if mode == "desired-only":
                    mocks["update_job"].assert_not_called()
                    self.assertEqual(mocks["g"].call_count, 2)
                    self.assertEqual(mocks["g"].call_args.args[-1], "--remove-tags=" + tag)
                    self.assertTrue(any(x.kwargs.get("allow_unready") is True
                                        for x in mocks["revision_proof"].call_args_list))
                    self.assertFalse(any(x.args[0] == "ROLLBACK_UNVERIFIED"
                                         for x in mocks["event"].call_args_list))


if __name__ == "__main__":
    unittest.main()
