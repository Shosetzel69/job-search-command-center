#!/usr/bin/env python3
"""#604 strict Cloud Run v2 contract fixtures (no network / gcloud required)."""
import unittest
from scripts.gcp import cloud_run_v2_read as cr

DIG = "sha256:" + "a" * 64
SERVICE = {
    "name": "projects/jscc-dev/locations/europe-west1/services/jscc-command-api-dev",
    "uri": "https://jscc-command-api-dev-abc.europe-west1.run.app",
    "latestReadyRevision": "jscc-command-api-dev-00062-abc",
    "trafficStatuses": [
        {"revision": "jscc-command-api-dev-00062-abc", "percent": 100, "tag": "pr591-final"},
        {"revision": "jscc-command-api-dev-00061-def", "tag": "rf531", "uri": "https://rf531---jscc-command-api-dev-abc.europe-west1.run.app"},
    ],
    "template": {"containers": [{"env": [
        {"name": "APP_ENV", "value": "dev"},
        {"name": "SEARCH_MODE", "value": "disabled"},
        {"name": "JSCC_RUNTIME_BACKEND", "value": "gcp"},
        {"name": "NILE_DATABASE_URL", "valueSource": {"secretKeyRef": {"secret": "NILE_DATABASE_URL", "version": "1"}}},
        {"name": "GCP_RUNTIME_BUCKET", "value": "jscc-dev-runtime"},
    ]}]},
}
REVISION = {
    "name": "projects/jscc-dev/locations/europe-west1/services/foo/revisions/foo-00001-abc",
    "containers": [{"image": "europe-west1-docker.pkg.dev/jscc-shared/jscc/foo@" + DIG}],
}


class ContractTest(unittest.TestCase):
    def test_service_observed_traffic_and_tag(self):
        self.assertEqual(cr.service_summary(SERVICE)["latestReadyRevision"], "jscc-command-api-dev-00062-abc")
        self.assertEqual(cr.primary_revision(SERVICE), "jscc-command-api-dev-00062-abc")
        self.assertEqual(cr.revision_image(REVISION), "europe-west1-docker.pkg.dev/jscc-shared/jscc/foo@" + DIG)
        self.assertTrue(cr.tagged_uri(SERVICE).startswith("https://rf531---"))
        self.assertEqual(cr.env_value(SERVICE, "GCP_RUNTIME_BUCKET"), "jscc-dev-runtime")
        self.assertEqual(cr.stage_preflight(SERVICE), "JSCC531_DEV_SERVICE_PREFLIGHT_PASS")

    def test_revision_digest_identity(self):
        self.assertEqual(cr.revision_image(REVISION), "europe-west1-docker.pkg.dev/jscc-shared/jscc/foo@" + DIG)
        with self.assertRaises(ValueError):
            cr.revision_image({**REVISION, "containers": [{"image": "europe-west1-docker.pkg.dev/jscc-shared/jscc/foo:latest"}]})
        with self.assertRaises(ValueError):
            cr.revision_image({**REVISION, "containers": []})

    def test_reject_legacy_gcloud_json(self):
        legacy = {"metadata": {"name": "foo"}, "status": {"url": SERVICE["uri"], "traffic": [{"percent": 100}]}}
        with self.assertRaises(ValueError):
            cr.service_summary(legacy)
        with self.assertRaises(ValueError):
            cr.stage_preflight(legacy)
        with self.assertRaises(ValueError):
            cr.revision_image({"status": {"imageDigest": DIG}})

    def test_no_silent_traffic_fallback(self):
        for bad in [
            {**SERVICE, "trafficStatuses": []},
            {**SERVICE, "trafficStatuses": [{"revision": "rev", "percent": 50}]},
            {**SERVICE, "trafficStatuses": [{"revision": "rev", "percent": 100}, {"revision": "other", "percent": 100}]},
        ]:
            with self.assertRaises(ValueError):
                cr.primary_revision(bad)

    def test_stage_fail_closed(self):
        with self.assertRaises(ValueError):
            cr.tagged_uri({**SERVICE, "trafficStatuses": [SERVICE["trafficStatuses"][0]]})
        with self.assertRaises(ValueError):
            cr.stage_preflight({**SERVICE, "template": {"containers": [{"env": []}]}})

    def test_legacy_ops_deploy_rejects_operator_flags_in_template_or_serving_revision(self):
        parent = "projects/jscc-dev/locations/europe-west1/services/jscc-ops-gateway-dev"
        rev = "jscc-ops-gateway-dev-00001-abc"
        service = {"name": parent, "uri": SERVICE["uri"], "latestReadyRevision": rev,
                   "trafficStatuses": [{"revision": rev, "percent": 100}],
                   "template": {"containers": [{"env": []}]}}
        revision = {"name": parent + "/revisions/" + rev, "containers": [{"env": []}]}
        self.assertEqual(cr.legacy_ops_deploy_guard(service, revision), "JSCC_LEGACY_OPS_DEPLOY_ALLOWED")
        for resource in (service["template"], revision):
            resource["containers"][0]["env"] = [{"name": "JSCC_DEV_OPERATOR_ENABLED", "value": "false"}]
            with self.assertRaisesRegex(ValueError, "guarded R6"):
                cr.legacy_ops_deploy_guard(service, revision)
            resource["containers"][0]["env"] = []


    def test_workspace_binding_plan_missing_or_configured(self):
        import copy
        root = "projects/jscc-dev/locations/europe-west1/services/"
        gw = "jscc-ops-gateway-dev"
        wm = "jscc-dev-workspace-manager"
        image = "europe-west1-docker.pkg.dev/jscc-shared/jscc-ops/jscc-ops-gateway@" + DIG
        uri = "https://jscc-dev-workspace-manager-fixture-ew.a.run.app"

        def service(name, url):
            rev = name + "-00003-abc"
            return {"name": root + name, "uri": url,
                    "generation": "4", "observedGeneration": "4",
                    "terminalCondition": {"state": "CONDITION_SUCCEEDED"},
                    "latestReadyRevision": rev, "latestCreatedRevision": rev,
                    "trafficStatuses": [{"revision": rev, "percent": 100}],
                    "template": {"serviceAccount": name + "@jscc-dev.iam.gserviceaccount.com",
                                 "containers": [{"image": image, "env": [
                                     {"name": "UNRELATED", "value": "do-not-export"},
                                     {"name": "GOOGLE_CLIENT_SECRET", "valueSource": {
                                         "secretKeyRef": {"secret": "fixture", "version": "1"}}}]}]}}
        gateway = service(gw, "https://jscc-ops-gateway-dev-fixture-ew.a.run.app")
        manager = service(wm, uri)
        manager["invokerIamDisabled"] = False
        revision = {"name": root + gw + "/revisions/" + gateway["latestReadyRevision"],
                    **copy.deepcopy(gateway["template"])}
        result = cr.workspace_binding_plan(gateway, revision, manager)
        self.assertEqual(result["status"], "REPAIR_REQUIRED")
        self.assertEqual(result["manager_uri"], uri)
        self.assertEqual(result["gateway_image"], image)
        self.assertFalse(result["mutation_performed"])
        self.assertFalse(result["invoker_policy_verified"])
        self.assertNotIn("do-not-export", str(result))
        self.assertNotIn("GOOGLE_CLIENT_SECRET", str(result))

        row = {"name": "DEV_WORKSPACE_MANAGER_URL", "value": uri}
        gateway["template"]["containers"][0]["env"].append(row)
        with self.assertRaisesRegex(ValueError, "binding drift"):
            cr.workspace_binding_plan(gateway, revision, manager)
        revision["containers"][0]["env"].append(copy.deepcopy(row))
        self.assertEqual(cr.workspace_binding_plan(gateway, revision, manager)["status"],
                         "ALREADY_CONFIGURED")

        for resource, key, bad in (
                (manager, "invokerIamDisabled", True),
                (manager, "uri", "https://jscc-dev-workspace-manager-fixture.run.app.evil.example"),
                (gateway, "observedGeneration", "3"),
                (manager, "name", root.replace("jscc-dev", "jscc-test") + wm),
                (revision, "serviceAccount", "wrong@example.invalid")):
            original = resource[key]
            resource[key] = bad
            with self.assertRaises(ValueError):
                cr.workspace_binding_plan(gateway, revision, manager)
            resource[key] = original

        for target in (gateway["template"], revision):
            target["containers"][0]["env"].append({"name": "JSCC_DEV_OPERATOR_ENABLED", "value": "true"})
            with self.assertRaisesRegex(ValueError, "disabled operator"):
                cr.workspace_binding_plan(gateway, revision, manager)
            target["containers"][0]["env"].pop()

        for target in (gateway["template"], revision):
            target["containers"][0]["env"][-1]["value"] = "https://other-service.run.app"
        with self.assertRaisesRegex(ValueError, "unexpected existing"):
            cr.workspace_binding_plan(gateway, revision, manager)

    def test_v2_list_pagination_fails_closed(self):
        old = cr.fetch_v2
        try:
            cr.fetch_v2 = lambda *args: {"services": [], "nextPageToken": "next"}
            with self.assertRaises(ValueError):
                cr.list_names("jscc-dev", "europe-west1", "services")
            cr.fetch_v2 = lambda *args: {"services": [{"name": "projects/a/locations/b/services/svc-a"}]}
            self.assertEqual(cr.list_names("jscc-dev", "europe-west1", "services"), "svc-a")
        finally:
            cr.fetch_v2 = old


if __name__ == "__main__":
    unittest.main()
