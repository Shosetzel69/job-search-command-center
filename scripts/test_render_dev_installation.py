import json
import unittest
from gcp.render_dev_installation import render, deployment_plan

class PortableInstallationTests(unittest.TestCase):
    def setUp(self):
        self.c = dict(project="portable-dev-123", bucket="portable-runtime-123", job="search-dev", region="europe-west4", service="api-dev", build_project="portable-build-123", build_region="europe-west4", registry="europe-west4-docker.pkg.dev/portable-build-123/product", build_service_account="builder@portable-build-123.iam.gserviceaccount.com")
        self.sha = "a" * 40

    def test_pair(self):
        result = render(self.c, self.sha)
        api, job = result["service_env"], result["job_env"]
        self.assertEqual(api["JSCC_DEV_INSTALLATION"], job["JSCC_DEV_INSTALLATION"])
        self.assertEqual(json.loads(api["JSCC_DEV_INSTALLATION"])["bucket"], self.c["bucket"])
        self.assertNotIn("CLOUD_RUN_JOB", job)
        self.assertEqual(json.loads(job["JSCC_DEV_INSTALLATION"])["job"], api["GCP_SEARCH_JOB"])
        self.assertEqual(len(result["build"]["images"]), 2)
        self.assertIn("$$1", result["build"]["steps"][0]["args"][1])
        self.assertNotIn("jscc-shared", json.dumps(result))

    def test_reject_protected_or_inconsistent(self):
        for change in ({"project":"jscc-prod"}, {"build_project":"jscc-test"}, {"registry":"europe-west1-docker.pkg.dev/other-project/product"}, {"build_service_account":"builder@other-project.iam.gserviceaccount.com"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                render({**self.c, **change}, self.sha)
        with self.assertRaises(ValueError):
            render(self.c, "main")

    def test_native_deployment_plan_is_staged_and_digest_pinned(self):
        sd, jd = "sha256:" + "b" * 64, "sha256:" + "c" * 64
        result = deployment_plan(self.c, self.sha, sd, jd)
        self.assertEqual(result["mode"], "PLAN_ONLY")
        service, job = result["stage_service"], result["update_job"]
        self.assertEqual(service[:5], ["gcloud", "run", "services", "update", self.c["service"]])
        self.assertEqual(job[:5], ["gcloud", "run", "jobs", "update", self.c["job"]])
        self.assertIn("--no-traffic", service)
        self.assertIn(self.c["registry"] + "/jscc-service@" + sd, service)
        self.assertIn(self.c["registry"] + "/jscc@" + jd, job)
        self.assertIn(self.c["project"], service)
        self.assertIn(self.c["project"], job)
        self.assertNotIn("execute", job)
        for args in (service, job):
            env = args[args.index("--update-env-vars") + 1]
            self.assertTrue(env.startswith("^|^"))
            self.assertIn("JSCC_DEV_INSTALLATION=", env)
        with self.assertRaises(ValueError):
            deployment_plan(self.c, self.sha, "latest", jd)
