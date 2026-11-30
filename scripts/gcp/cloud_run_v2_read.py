#!/usr/bin/env python3
"""#604: strict, read-only Cloud Run Admin API v2 queries (no gcloud JSON parsing)."""
import json
import re
import subprocess
import sys
import urllib.error
import urllib.request

IDENT = re.compile(r"^[a-z][a-z0-9-]{1,62}$")
REV = re.compile(r"^[a-z][a-z0-9-]{1,62}$")
DIGEST = re.compile(r"^sha256:[a-f0-9]{64}$")


def require(value, label):
    if not isinstance(value, str) or not value:
        raise ValueError(f"missing {label}")
    return value


def service_summary(d):
    require(d.get("name"), "v2 service name")
    uri = require(d.get("uri"), "v2 service uri")
    if not uri.startswith("https://") or ".run.app" not in uri:
        raise ValueError("invalid Cloud Run service uri")
    ready = require(d.get("latestReadyRevision"), "v2 latest ready revision")
    if "/" in ready:
        ready = ready.rsplit("/", 1)[-1]
    statuses = d.get("trafficStatuses")
    if not isinstance(statuses, list) or not statuses:
        raise ValueError("v2 trafficStatuses absent")
    active = [t for t in statuses if isinstance(t, dict) and type(t.get("percent")) is int and t["percent"] > 0]
    if sum(t["percent"] for t in active) != 100:
        raise ValueError("traffic percent total not 100")
    return {"uri": uri, "latestReadyRevision": ready, "trafficStatuses": statuses}


def primary_revision(d):
    s = service_summary(d)
    active = [t for t in s["trafficStatuses"] if isinstance(t, dict) and t.get("percent") == 100 ]
    if len(active) != 1:
        raise ValueError("expected one untagged revision receiving 100 percent")
    revision = require(active[0].get("revision"), "v2 trafficStatuses revision")
    return revision.rsplit("/", 1)[-1]


def revision_image(d):
    """Return an immutable digest-pinned image from the documented v2 Revision."""
    configured = d.get("containers")
    if not isinstance(configured, list) or len(configured) != 1:
        raise ValueError("v2 revision must have one container")
    image = require(configured[0].get("image"), "v2 revision image")
    if "@sha256:" not in image:
        raise ValueError("v2 revision image must be digest pinned; cannot infer tag digest")
    repo, digest = image.rsplit("@", 1)
    if not repo or "/" not in repo or not DIGEST.fullmatch(digest):
        raise ValueError("v2 revision image is not a valid immutable digest reference")
    return image


def stage_preflight(d):
    if not d.get("name", "").endswith("/services/jscc-command-api-dev"):
        raise ValueError("wrong DEV service identity")
    template = d.get("template") or {}
    env = (template.get("containers") or [{}])[0].get("env") or []
    if len(template.get("containers") or []) != 1 or not isinstance(env, list):
        raise ValueError("unexpected DEV container layout")
    values = {e.get("name"): e for e in env if isinstance(e, dict)}
    for key, expected in (("APP_ENV", "dev"), ("SEARCH_MODE", "disabled"), ("JSCC_RUNTIME_BACKEND", "gcp")):
        if (values.get(key) or {}).get("value") != expected:
            raise ValueError(f"unexpected {key}")
    secret = (values.get("NILE_DATABASE_URL") or {}).get("valueSource", {}).get("secretKeyRef", {})
    if secret.get("secret") != "NILE_DATABASE_URL" or str(secret.get("version")) != "1":
        raise ValueError("unexpected Nile secret pin")
    return "JSCC531_DEV_SERVICE_PREFLIGHT_PASS"


def tagged_uri(d, tag="rf531"):
    service_summary(d)
    targets = [x for x in d["trafficStatuses"] if isinstance(x, dict) and x.get("tag") == tag]
    if len(targets) != 1 or targets[0].get("percent", 0) != 0:
        raise ValueError("tagged v2 revision absent or receiving traffic")
    url = require(targets[0].get("uri"), "tagged uri")
    if not url.startswith("https://") or ".run.app" not in url:
        raise ValueError("unexpected tagged revision uri")
    return url


def env_value(d, key):
    template = d.get("template") or {}
    containers = template.get("containers") or []
    if len(containers) != 1:
        raise ValueError("unexpected number of containers")
    values = [x.get("value") for x in containers[0].get("env", []) if x.get("name") == key]
    if len(values) != 1:
        raise ValueError(f"{key} absent or duplicate")
    return require(values[0], key)


def fetch_v2(project, region, kind, name=None):
    if not IDENT.fullmatch(project) or not IDENT.fullmatch(region):
        raise ValueError("bad project/region")
    if kind not in ("services", "jobs", "revisions"):
        raise ValueError("bad resource type")
    if name is not None and not REV.fullmatch(name):
        raise ValueError("bad resource name")
    token = subprocess.check_output(["gcloud", "auth", "print-access-token"], text=True).strip()
    if not token:
        raise ValueError("empty access token")
    parent = f"projects/{project}/locations/{region}"
    if kind == "revisions":
        raise ValueError("revision requires parent service; use fetch_revision")
    path = f"{parent}/{kind}" + (f"/{name}" if name else "?pageSize=100")
    return get("https://run.googleapis.com/v2/" + path, token)


def get(url, token):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as response:
        result = json.load(response)
    if not isinstance(result, dict) or "error" in result:
        raise ValueError("Cloud Run v2 response invalid")
    return result


def fetch_revision(project, region, service, revision):
    for s in (project, region, service, revision):
        if not IDENT.fullmatch(s):
            raise ValueError("bad resource name")
    token = subprocess.check_output(["gcloud", "auth", "print-access-token"], text=True).strip()
    path = f"projects/{project}/locations/{region}/services/{service}/revisions/{revision}"
    return get("https://run.googleapis.com/v2/" + path, token)


def list_names(project, region, kind):
    data = fetch_v2(project, region, kind)
    if data.get("nextPageToken"):
        raise ValueError("v2 list pagination is not fully consumed")
    plural = data.get(kind)
    if not isinstance(plural, list):
        raise ValueError(f"v2 {kind} missing")
    return "\n".join(require(x.get("name"), "resource name").rsplit("/", 1)[-1] for x in plural)


def legacy_ops_deploy_guard(service, revision):
    """Prevent legacy set-env-vars rollout from silently removing operator activation."""
    parent = "projects/jscc-dev/locations/europe-west1/services/jscc-ops-gateway-dev"
    name = service.get("name")
    if name not in (parent, parent.replace("projects/jscc-dev/", "projects/828902654738/")):
        raise ValueError("legacy ops deploy service identity mismatch")
    rev = primary_revision(service)
    if revision.get("name") not in (name + "/revisions/" + rev, parent + "/revisions/" + rev):
        raise ValueError("legacy ops deploy revision identity mismatch")
    for template in (service.get("template"), revision):
        containers = (template or {}).get("containers")
        if not isinstance(containers, list) or len(containers) != 1:
            raise ValueError("legacy ops deploy container layout mismatch")
        env = containers[0].get("env", [])
        if not isinstance(env, list) or any(not isinstance(row, dict) for row in env):
            raise ValueError("legacy ops deploy environment invalid")
        if any(row.get("name", "").startswith("JSCC_DEV_OPERATOR_") for row in env):
            raise ValueError("operator activation requires guarded R6 rollout")
    if service.get("reconciling", False) or service.get("latestReadyRevision", "").rsplit("/", 1)[-1] != rev:
        raise ValueError("legacy ops deploy effective revision not settled")
    return "JSCC_LEGACY_OPS_DEPLOY_ALLOWED"



def workspace_binding_plan(gateway, revision, manager):
    """Read-only exact-resource preflight; no environment values or secrets exported."""
    root = "projects/jscc-dev/locations/europe-west1/services/"
    numeric = root.replace("projects/jscc-dev/", "projects/828902654738/")
    gw = "jscc-ops-gateway-dev"
    wm = "jscc-dev-workspace-manager"
    for resource, name in ((gateway, gw), (manager, wm)):
        if resource.get("name") not in (root + name, numeric + name):
            raise ValueError("workspace resource identity mismatch")
        active = primary_revision(resource)
        if (resource.get("reconciling", False) or
                resource.get("terminalCondition", {}).get("state") != "CONDITION_SUCCEEDED" or
                not resource.get("generation") or
                resource.get("generation") != resource.get("observedGeneration") or
                resource.get("latestReadyRevision", "").rsplit("/", 1)[-1] != active or
                resource.get("latestCreatedRevision", "").rsplit("/", 1)[-1] != active or
                resource.get("template", {}).get("serviceAccount") !=
                name + "@jscc-dev.iam.gserviceaccount.com"):
            raise ValueError("workspace resource not settled or identity mismatch")
    if manager.get("invokerIamDisabled") is not False:
        raise ValueError("workspace manager IAM enforcement not proven")
    uri = manager.get("uri", "")
    if not re.fullmatch(r"https://jscc-dev-workspace-manager-[a-z0-9-]+(?:[.]a)?[.]run[.]app", uri):
        raise ValueError("workspace manager URI invalid")
    active = primary_revision(gateway)
    if (revision.get("name") not in (root + gw + "/revisions/" + active,
                                    numeric + gw + "/revisions/" + active) or
            revision.get("serviceAccount") != gw + "@jscc-dev.iam.gserviceaccount.com"):
        raise ValueError("gateway revision identity mismatch")
    immutable = revision_image(revision)
    if not immutable.startswith("europe-west1-docker.pkg.dev/jscc-shared/jscc-ops/jscc-ops-gateway@"):
        raise ValueError("gateway image repository mismatch")

    def binding(template):
        containers = template.get("containers", [])
        if len(containers) != 1 or containers[0].get("image") != immutable:
            raise ValueError("gateway container image mismatch")
        env = containers[0].get("env", [])
        if not isinstance(env, list) or any(not isinstance(row, dict) for row in env):
            raise ValueError("gateway environment invalid")
        rows = [row for row in env if row.get("name") == "DEV_WORKSPACE_MANAGER_URL"]
        if len(rows) > 1 or (rows and ("valueSource" in rows[0] or not isinstance(rows[0].get("value"), str))):
            raise ValueError("workspace binding ambiguous")
        if any(row.get("name") == "JSCC_DEV_OPERATOR_ENABLED" and row.get("value") != "false" for row in env):
            raise ValueError("workspace repair requires disabled operator")
        return rows[0]["value"] if rows else None

    old = binding(gateway["template"])
    if binding(revision) != old:
        raise ValueError("desired/effective workspace binding drift")
    if old not in (None, "", uri):
        raise ValueError("unexpected existing workspace binding")
    return {"status": "ALREADY_CONFIGURED" if old == uri else "REPAIR_REQUIRED",
            "gateway_revision": active, "gateway_image": immutable,
            "manager_revision": primary_revision(manager), "manager_uri": uri,
            "gateway_generation": gateway["generation"],
            "invoker_policy_verified": False,
            "mutation_performed": False}


def main(argv):
    if len(argv) < 4:
        raise ValueError("usage: cloud_run_v2_read.py PROJECT REGION SERVICE MODE [ARG]")
    project, region, service, mode = argv[:4]
    if mode in ("service-names", "job-names"):
        return list_names(project, region, "services" if mode == "service-names" else "jobs")
    d = fetch_v2(project, region, "services", service)
    if mode == "uri":
        return service_summary(d)["uri"]
    if mode == "ready":
        return service_summary(d)["latestReadyRevision"]
    if mode == "percent":
        primary_revision(d)
        return "100"
    if mode == "primary-revision":
        return primary_revision(d)
    if mode == "tag-uri":
        return tagged_uri(d)
    if mode == "preflight":
        return stage_preflight(d)
    if mode == "env":
        return env_value(d, argv[4])
    if mode == "ops-legacy-deploy":
        if (project, region, service) != ("jscc-dev", "europe-west1", "jscc-ops-gateway-dev"):
            raise ValueError("legacy ops deploy target denied")
        return legacy_ops_deploy_guard(d, fetch_revision(project, region, service, primary_revision(d)))
    if mode == "workspace-binding-plan":
        if (project, region, service) != ("jscc-dev", "europe-west1", "jscc-ops-gateway-dev"):
            raise ValueError("workspace binding target denied")
        manager = fetch_v2(project, region, "services", "jscc-dev-workspace-manager")
        return json.dumps(workspace_binding_plan(d, fetch_revision(project, region, service, primary_revision(d)), manager), sort_keys=True)
    if mode == "effective-image":
        rev = primary_revision(d)
        return revision_image(fetch_revision(project, region, service, rev))
    raise ValueError("unknown v2 query mode")


if __name__ == "__main__":
    try:
        print(main(sys.argv[1:]))
    except (ValueError, urllib.error.HTTPError, urllib.error.URLError, subprocess.CalledProcessError, KeyError, IndexError) as e:
        print("CLOUD_RUN_V2_READ_FAIL: " + str(e), file=sys.stderr)
        sys.exit(2)
