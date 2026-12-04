import json
import unittest
from gcp.render_dev_installation import render

class PortableInstallationTests(unittest.TestCase):
    def setUp(self):
        self.c = dict(project="portable-dev-123", bucket="portable-runtime-123", job="search-dev", region="europe-west4", service="api-dev", build_project="portable-build-123", build_region="europe-west4", registry="europe-west4-docker.pkg.dev/portable-build-123/product", build_service_account="builder@portable-build-123.iam.gserviceaccount.com")
        self.sha = "a" * 40

    def test_pair(self):
        result = render(self.c, self.sha)
        api, job = result["service_env"], result["job_env"]
        self.assertEqual(api["JSCC_DEV_INSTALLATION"], job["JSCC_DEV_INSTALLATION"])
        self.assertEqual(json.loads(api["JSCC_DEV_INSTALLATION"])["bucket"], self.c["bucket"])
        self.assertEqual(job["CLOUD_RUN_JOB"], api["GCP_SEARCH_JOB"])
        self.assertEqual(len(result["build"]["images"]), 2)
        self.assertIn("$$1", result["build"]["steps"][0]["args"][1])
        self.assertNotIn("jscc-shared", json.dumps(result))

    def test_reject_protected_or_inconsistent(self):
        for change in ({"project":"jscc-prod"}, {"build_project":"jscc-test"}, {"registry":"europe-west1-docker.pkg.dev/other-project/product"}, {"build_service_account":"builder@other-project.iam.gserviceaccount.com"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                render({**self.c, **change}, self.sha)
        with self.assertRaises(ValueError):
            render(self.c, "main")
