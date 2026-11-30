"""#589 operator-side R6 transport. Not packaged in the gateway or worker."""
import copy
import json
import re
import subprocess
import sys
from urllib.request import urlopen
from urllib.parse import quote

from cloud_run_v2_read import primary_revision, revision_image
from remote_executor_dev_maintenance import (
    Blocked, MaintenanceGuard, OperatorAPI, PROJECT, REGION, RUN_ROOT,
    assert_drained, protected_snapshot, require, fingerprint, MAINTENANCE_EXPIRY, STORAGE, now_ms,
)

GATEWAY = "jscc-ops-gateway-dev"
WORKER = "jscc-diagnostics-dev"
DEPLOYER = f"jscc-ops-deployer-dev@{PROJECT}.iam.gserviceaccount.com"
ROOT = "europe-west1-docker.pkg.dev/jscc-shared/jscc-ops/"
KEYS = ("SOURCE_SHA", "GATEWAY_IMAGE_DIGEST", "WORKER_IMAGE_DIGEST")
OP_KEYS = ("JSCC_DEV_OPERATOR_ENABLED", "JSCC_DEV_OPERATOR_SOURCE_SHA", "JSCC_DEV_OPERATOR_IMAGE_DIGEST",
           "JSCC_DEV_OPERATOR_REVIEW_KEY_SHA256")
OP_JOB = "jscc-ops-operator-dev"
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
REVIEW_KEY = re.compile(r"[0-9a-f]{64}")
REV = re.compile(GATEWAY + r"-[a-z0-9-]{1,40}")
URIS = {
    "https://jscc-ops-gateway-dev-828902654738.europe-west1.run.app",
    "https://jscc-ops-gateway-dev-booykgjo4a-ew.a.run.app",
}


def binding(source, gateway, worker):
    require(isinstance(source, str) and SHA.fullmatch(source), "invalid_source")
    require(all(isinstance(d, str) and DIGEST.fullmatch(d) for d in (gateway, worker)),
            "invalid_digest")
    return dict(zip(KEYS, (source, gateway, worker)))


def image(kind, values):
    return ROOT + ("jscc-ops-gateway@" + values[KEYS[1]] if kind == "gateway"
                   else "jscc-diagnostics@" + values[KEYS[2]])


def container(template):
    task = template.get("template", template)
    values = task.get("containers")
    require(isinstance(values, list) and len(values) == 1, "container_layout_denied")
    return values[0]


def metadata(template):
    env = container(template).get("env", [])
    values = {}
    for key in KEYS:
        rows = [row for row in env if row.get("name") == key]
        require(len(rows) == 1 and "valueSource" not in rows[0], "binding_missing_or_secret")
        values[key] = rows[0].get("value")
    return binding(*(values[key] for key in KEYS))


def normalized(template):
    result = copy.deepcopy(template)
    # Only revision identity and API client metadata may change on update.
    for key in ("revision", "client", "clientVersion"):
        result.pop(key, None)
    env = container(result).get("env", [])
    require(len({row.get("name") for row in env}) == len(env), "duplicate_env")
    container(result)["env"] = sorted(env, key=lambda row: row["name"])
    if "template" in result:
        for key in ("client", "clientVersion"):
            result["template"].pop(key, None)
    # #520 evidence 7165263147: gcloud rotates only this nonce label.
    # Cloud Run v2 exposes labels on the revision/execution and task templates.
    for level in (result, result.get("template", {})):
        if "labels" in level:
            labels = level["labels"]
            require(isinstance(labels, dict), "invalid_template_labels")
            labels.pop("client.knative.dev/nonce", None)
            if not labels:
                level.pop("labels")
    return result


def operator_env(template):
    rows = [row for row in container(template).get("env", []) if row.get("name") in OP_KEYS]
    require(len({row["name"] for row in rows}) == len(rows) and
            all("valueSource" not in row and isinstance(row.get("value"), str) for row in rows),
            "operator_env_invalid")
    values = {row["name"]: row["value"] for row in rows}
    if values:
        require(values.get(OP_KEYS[0]) in ("true", "false") and
                (set(values) == {OP_KEYS[0]} and values[OP_KEYS[0]] == "false" or
                 set(values) == set(OP_KEYS) and SHA.fullmatch(values[OP_KEYS[1]]) and
                 DIGEST.fullmatch(values[OP_KEYS[2]]) and REVIEW_KEY.fullmatch(values[OP_KEYS[3]])), "operator_env_invalid")
    return values


def expected_template(template, kind, values, activation=None):
    result = copy.deepcopy(template)
    c = container(result)
    c["image"] = image(kind, values)
    metadata(result)
    for row in c["env"]:
        if row["name"] in KEYS:
            row["value"] = values[row["name"]]
    if kind == "gateway" and activation is not None:
        c["env"] = [row for row in c["env"] if row["name"] not in OP_KEYS]
        c["env"].extend({"name": key, "value": value} for key, value in activation.items())
    return result


def policy(resource, kind):
    # Explicit top-level configuration fields outside the revision/execution template.
    common = ("description", "labels", "annotations", "launchStage", "binaryAuthorization")
    service = ("ingress", "customAudiences", "scaling", "invokerIamDisabled",
               "defaultUriDisabled", "multiRegionSettings", "iapEnabled", "sshEnabled")
    keys = common + service if kind == "gateway" else common
    return {key: copy.deepcopy(resource.get(key)) for key in keys}


def tags(service):
    rows = service.get("trafficStatuses", [])
    result = {}
    for row in rows:
        if row.get("tag"):
            require(row.get("percent", 0) == 0 and row["tag"] not in result,
                    "tag_traffic_or_duplicate")
            revision = row.get("revision", "").rsplit("/", 1)[-1]
            require(REV.fullmatch(revision), "invalid_tag_revision")
            result[row["tag"]] = revision
    return result


def ready(resource, name):
    require(resource.get("name") == f"projects/{PROJECT}/locations/{REGION}/{name}"
            and resource.get("reconciling", False) is False
            and resource.get("terminalCondition", {}).get("state") == "CONDITION_SUCCEEDED"
            and resource.get("generation") == resource.get("observedGeneration")
            and bool(resource.get("generation")),
            "resource_not_reconciled")


class PairOperator:
    def __init__(self, api, runner=subprocess.run, health_reader=None):
        self.api = api
        self.capacity_reports = []
        self.guard = MaintenanceGuard(api, capacity_reporter=self.capacity_reports.append)
        self.runner = runner
        self.health_reader = health_reader or self.health
        self.old = None
        self.new = None
        self.candidate = None
        self.uncertain = False
        self.release_attempted = False
        self.verified = None
        self.admitted = False
        self.old_operator_env = None
        self.new_operator_env = None

    def desired_template(self, kind, values):
        activation = self.new_operator_env if values == self.new else self.old_operator_env
        return expected_template(self.old[kind], kind, values, activation)

    def verify_operator_job(self):
        if self.new_operator_env is None:
            return
        x = self.new_operator_env
        raw = self.api.request(RUN_ROOT + "/jobs/" + OP_JOB)[0]
        ready(raw, "jobs/" + OP_JOB)
        execution = raw.get("template", {})
        task = execution.get("template", {})
        c = container(task)
        env = c.get("env", [])
        required = {"SOURCE_SHA": x[OP_KEYS[1]], "GCP_PROJECT": PROJECT, "GCP_REGION": REGION,
                    "OPS_BUCKET": "jscc-dev-ops-state"}
        required[OP_KEYS[3]] = x[OP_KEYS[3]]
        require(execution.get("taskCount") == 1 and execution.get("parallelism") == 1 and
                task.get("maxRetries") == 0 and task.get("timeout") == "1800s" and
                task.get("serviceAccount") == OP_JOB + "@" + PROJECT + ".iam.gserviceaccount.com" and
                c.get("image") == ROOT + "jscc-ops-operator@" + x[OP_KEYS[2]] and
                not task.get("volumes") and not c.get("volumeMounts") and
                not c.get("command") and not c.get("args") and
                c.get("resources", {}).get("limits") == {"cpu": "1", "memory": "1Gi"} and
                len(env) == len(required) and all("valueSource" not in row for row in env) and
                {row.get("name"): row.get("value") for row in env} == required,
                "operator_activation_job_binding_mismatch")

    def gateway(self):
        value = self.api.request(RUN_ROOT + "/services/" + GATEWAY)[0]
        ready(value, "services/" + GATEWAY)
        return value

    def revision(self, revision):
        require(isinstance(revision, str) and REV.fullmatch(revision), "invalid_revision")
        data = self.api.request(RUN_ROOT + "/services/" + GATEWAY + "/revisions/" + revision)[0]
        require(data.get("name") == f"projects/{PROJECT}/locations/{REGION}/services/{GATEWAY}/revisions/{revision}",
                "revision_identity_mismatch")
        require(any(c.get("type") == "Ready" and c.get("state") == "CONDITION_SUCCEEDED"
                    for c in data.get("conditions", [])), "revision_not_ready")
        return data

    def worker_resource(self):
        value = self.api.job(WORKER)
        ready(value, "jobs/" + WORKER)
        return value

    def worker(self):
        return self.worker_resource()["template"]

    def health(self, uri):
        require(uri in URIS, "gateway_uri_denied")
        with urlopen(uri + "/health", timeout=20) as response:
            require(response.geturl() == uri + "/health", "health_redirect_denied")
            data = json.load(response)
        require(data.get("ok") is True and data.get("project") == PROJECT
                and data.get("component") == GATEWAY and data.get("privileged") is True,
                "gateway_health_invalid")
        return data.get("catalog_version")

    def verify_revision(self, revision, values):
        data = self.revision(revision)
        require(data.get("reconciling", False) is False
                and data.get("serviceAccount") == f"{GATEWAY}@{PROJECT}.iam.gserviceaccount.com"
                and revision_image(data) == image("gateway", values) and metadata(data) == values,
                "effective_revision_binding_mismatch")
        if self.new_operator_env is not None:
            expected = self.new_operator_env if values == self.new else self.old_operator_env
            require(operator_env(data) == expected, "effective_operator_activation_mismatch")

    def capture(self, request):
        require(self.old is None, "session_already_prepared")
        self.new = binding(request["source_sha"], request["gateway_digest"], request["worker_digest"])
        self.new_catalog = request["catalog"]
        self.old_catalog = request["previous_catalog"]
        require(all(isinstance(x, str) and re.fullmatch(r"[a-z0-9-]{1,80}", x)
                    for x in (self.new_catalog, self.old_catalog)), "invalid_catalog")
        svc, worker = self.gateway(), self.worker_resource()
        job = worker["template"]
        require(job.get("taskCount") == 1, "unexpected_worker_task_count")
        revision = primary_revision(svc)
        values = metadata(svc["template"])
        require(metadata(job) == values and container(job)["image"] == image("worker", values)
                and container(svc["template"])["image"] == image("gateway", values),
                "current_pair_binding_mismatch")
        require(svc["template"].get("serviceAccount") == f"{GATEWAY}@{PROJECT}.iam.gserviceaccount.com"
                and job["template"].get("serviceAccount") == f"{WORKER}@{PROJECT}.iam.gserviceaccount.com",
                "runtime_identity_mismatch")
        if "operator_activation" in request:
            x = request["operator_activation"]
            require(isinstance(x, dict) and set(x) == {"source_sha", "image_digest", "activation_ref", "publisher_ref", "review_key_sha256"} and
                    x["source_sha"] == request["source_sha"] and isinstance(x["image_digest"], str) and
                    DIGEST.fullmatch(x["image_digest"]) and isinstance(x["review_key_sha256"], str) and
                    REVIEW_KEY.fullmatch(x["review_key_sha256"]) and values[KEYS[1]] != self.new[KEYS[1]] and
                    all(isinstance(x[key], str) and re.fullmatch(r"#589/[1-9][0-9]{0,19}", x[key])
                        for key in ("activation_ref", "publisher_ref")) and
                    x["activation_ref"] != x["publisher_ref"], "operator_activation_binding_denied")
            self.old_operator_env = operator_env(svc["template"])
            self.new_operator_env = dict(zip(OP_KEYS, ("true", x["source_sha"], x["image_digest"], x["review_key_sha256"])))
            require(not operator_env(job), "worker_operator_env_denied")
            self.verify_operator_job()
        self.verify_revision(revision, values)
        # Rollout starts only from explicit revision-pinned canonical traffic.
        traffic = svc.get("traffic", [])
        positive = [row for row in traffic if row.get("percent", 0) > 0]
        require(len(positive) == 1 and positive[0].get("percent") == 100
                and positive[0].get("type") == "TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION"
                and positive[0].get("revision", "").rsplit("/", 1)[-1] == revision
                and not positive[0].get("tag"), "unpinned_canonical_traffic")
        require(svc.get("uri") in URIS, "gateway_uri_denied")
        self.old = {"values": values, "gateway": svc["template"], "worker": job,
                    "revision": revision, "tags": tags(svc), "uri": svc["uri"],
                    "gateway_policy": policy(svc, "gateway"), "worker_policy": policy(worker, "worker")}
        self.protected_baseline = protected_snapshot(self.api)
        return {"source_sha": values[KEYS[0]], "gateway_digest": values[KEYS[1]],
                "worker_digest": values[KEYS[2]], "revision": revision,
                "tags": self.old["tags"], "uri": self.old["uri"],
                "gateway_template_hash": fingerprint(normalized(self.old["gateway"])),
                "worker_template_hash": fingerprint(normalized(self.old["worker"])),
                "gateway_policy_hash": fingerprint(self.old["gateway_policy"]),
                "worker_policy_hash": fingerprint(self.old["worker_policy"]),
                "next_gateway_template_hash": fingerprint(normalized(self.desired_template("gateway", self.new))),
                "next_worker_template_hash": fingerprint(normalized(expected_template(
                    self.old["worker"], "worker", self.new))),
                "protected_baseline": self.protected_baseline}

    def observe_recovery(self, maintenance_id):
        # This path never reconstructs mutation authority from a stale process.
        require(isinstance(maintenance_id, str) and
                re.fullmatch(r"maintenance-[a-f0-9]{64}", maintenance_id),
                "invalid_maintenance_id")
        svc, worker = self.gateway(), self.worker_resource()
        revision = primary_revision(svc)
        rev = self.revision(revision)
        def observed_binding(template, kind):
            values = metadata(template)
            require(container(template)["image"] == image(kind, values), "observed_image_binding_mismatch")
            return dict(zip(("source_sha", "gateway_digest", "worker_digest"),
                            (values[k] for k in KEYS)))
        record, generation = self.api.read_lease()
        lease_state = "ABSENT" if record is None else "OTHER"
        lease_generation = None
        if record is not None and record.get("operation_id") == maintenance_id:
            lease_generation = generation
            lease_state = ("OWNED_ACTIVE" if record.get("state") == "ACTIVE" and
                           record.get("expires_at_ms") == MAINTENANCE_EXPIRY else
                           "OWNED_RELEASED" if record.get("state") == "RELEASED" else "AMBIGUOUS")
        return {"gateway_binding": observed_binding(svc["template"], "gateway"),
                "worker_binding": observed_binding(worker["template"], "worker"),
                "effective_binding": observed_binding(rev, "gateway"),
                "gateway_template_hash": fingerprint(normalized(svc["template"])),
                "worker_template_hash": fingerprint(normalized(worker["template"])),
                "gateway_policy_hash": fingerprint(policy(svc, "gateway")),
                "worker_policy_hash": fingerprint(policy(worker, "worker")),
                "revision": revision, "tags": tags(svc), "uri": svc["uri"],
                "catalog": self.health_reader(svc["uri"]),
                "protected_baseline": protected_snapshot(self.api),
                "lease_state": lease_state, "lease_generation": lease_generation}

    def check_config(self, kind, values):
        resource = self.gateway() if kind == "gateway" else self.worker_resource()
        template = resource["template"]
        require(policy(resource, kind) == self.old[kind + "_policy"], "resource_policy_drift")
        require(normalized(template) == normalized(self.desired_template(kind, values)),
                "template_drift")

    def verify(self, restored=False):
        values = self.old["values"] if restored else self.new
        revision = self.old["revision"] if restored else self.candidate
        self.check_config("gateway", values)
        self.check_config("worker", values)
        svc = self.gateway()
        require(primary_revision(svc) == revision and tags(svc) == self.old["tags"]
                and svc["uri"] == self.old["uri"], "effective_traffic_mismatch")
        self.verify_revision(revision, values)
        if not restored:
            self.verify_operator_job()
        require(self.health_reader(self.old["uri"]) == (self.old_catalog if restored else self.new_catalog),
                "catalog_mismatch")
        return {"gateway_image": image("gateway", values), "worker_image": image("worker", values)}

    def freeze(self, maintenance_id=None):
        require(self.old is not None, "session_not_prepared")
        # Cost and owner proof are checked by R6 before this callback.
        self.verify(restored=True)
        baseline = self.guard.inspect()
        require(baseline == self.protected_baseline, "protected_state_drift_since_capture")
        self.guard.freeze(baseline, maintenance_id)
        self.verify(restored=True)
        self.admitted = True
        return True

    def before_mutation(self):
        require(self.admitted, "maintenance_not_admitted")
        require(not self.uncertain and not self.release_attempted, "mutation_outcome_uncertain")
        self.guard.assert_owned()
        assert_drained(self.api)
        require(protected_snapshot(self.api) == self.guard.baseline, "protected_state_drift")
        self.guard.assert_owned()

    def command(self, *args):
        self.before_mutation()
        self.verified = None
        try:
            # Fixed argv; never accept a shell command, secret value, or target from RPC.
            self.runner(["gcloud", "run", *args, "--project=" + PROJECT, "--region=" + REGION,
                         "--impersonate-service-account=" + DEPLOYER, "--quiet"],
                        check=True, timeout=300, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            # A timed-out/failed command may still be reconciling remotely.
            self.uncertain = True
            raise Blocked("cloud_run_mutation_outcome_uncertain") from None
        self.guard.assert_owned()

    def update(self, kind, values):
        resource = ("services", GATEWAY) if kind == "gateway" else ("jobs", WORKER)
        updates = {k: values[k] for k in KEYS}
        removes = []
        if kind == "gateway" and self.new_operator_env is not None:
            target = self.new_operator_env if values == self.new else self.old_operator_env
            if values == self.new:
                self.verify_operator_job()
            updates.update(target)
            current = operator_env(self.gateway()["template"])
            removes = [key for key in current if key not in target]
        args = [resource[0], "update", resource[1], "--image=" + image(kind, values),
                "--update-env-vars=" + ",".join(k + "=" + v for k, v in updates.items())]
        if removes:
            args.append("--remove-env-vars=" + ",".join(removes))
        if kind == "gateway":
            args.append("--no-traffic")
        self.command(*args)
        self.check_config(kind, values)

    def route(self, revision):
        require(isinstance(revision, str) and REV.fullmatch(revision), "invalid_revision")
        self.command("services", "update-traffic", GATEWAY, "--to-revisions=" + revision + "=100")
        svc = self.gateway()
        require(primary_revision(svc) == revision and tags(svc) == self.old["tags"],
                "cutover_not_effective")

    def deploy_worker(self):
        self.check_config("gateway", self.old["values"])
        self.check_config("worker", self.old["values"])
        self.update("worker", self.new)
        return True

    def deploy_gateway(self):
        self.check_config("gateway", self.old["values"])
        self.check_config("worker", self.new)
        self.update("gateway", self.new)
        svc = self.gateway()
        require(primary_revision(svc) == self.old["revision"] and tags(svc) == self.old["tags"],
                "unexpected_staging_traffic")
        # With --no-traffic Cloud Run can retain the serving revision in the
        # service-level latestReadyRevision during staging. The new immutable
        # revision is identified by latestCreatedRevision and must independently
        # pass Ready, identity, digest and environment checks before cutover.
        candidate = svc.get("latestCreatedRevision", "").rsplit("/", 1)[-1]
        latest_ready = svc.get("latestReadyRevision", "").rsplit("/", 1)[-1]
        require(REV.fullmatch(candidate) and candidate != self.old["revision"] and
                latest_ready in (self.old["revision"], candidate),
                "candidate_revision_not_proven")
        self.verify_revision(candidate, self.new)
        self.candidate = candidate
        self.verify_operator_job()
        self.route(candidate)
        return True

    def rollback_gateway(self):
        self.before_mutation()
        current = self.gateway()["template"]
        require(normalized(current) in (
            normalized(self.desired_template("gateway", self.old["values"])),
            normalized(self.desired_template("gateway", self.new))), "unexpected_gateway_drift")
        if metadata(current) != self.old["values"]:
            self.update("gateway", self.old["values"])
        self.verify_revision(self.old["revision"], self.old["values"])
        self.route(self.old["revision"])
        return True

    def rollback_worker(self):
        self.before_mutation()
        current = self.worker()
        require(normalized(current) in (
            normalized(expected_template(self.old["worker"], "worker", self.old["values"])),
            normalized(expected_template(self.old["worker"], "worker", self.new))), "unexpected_worker_drift")
        if metadata(current) != self.old["values"]:
            self.update("worker", self.old["values"])
        return True

    def verify_pair(self, restored=False):
        self.before_mutation()
        result = self.verify(restored)
        self.verified = restored
        return result

    def release(self):
        require(self.verified is not None, "pair_not_verified")
        self.release_attempted = True
        restored = self.verified
        self.guard.release_after_verified(lambda: bool(self.verify(restored)))
        return True



def require_journal_intent(api, maintenance_id, step, previous, target):
    """An operator RPC cannot mutate without the corresponding durable intent.
    IAM and the separately verified pin still establish the trust boundary.
    """
    require(isinstance(maintenance_id, str) and
            re.fullmatch(r"maintenance-[a-f0-9]{64}", maintenance_id),
            "invalid_maintenance_id")
    operation_id = maintenance_id[len("maintenance-"):]
    name = "control/v1/deployments/" + operation_id + ".json"
    record, headers = api.request(STORAGE + "/" + quote(name, safe="") + "?alt=media")
    require(isinstance(headers.get("x-goog-generation"), str) and
            re.fullmatch(r"[1-9][0-9]{0,19}", headers["x-goog-generation"]),
            "journal_generation_missing")
    bundle = record.get("bundle", {})
    history = record.get("history", [])
    last = history[-1] if isinstance(history, list) and history else {}
    require(record.get("schema_version") == "1.0" and
            record.get("environment") == "dev" and
            record.get("operation_kind") == "dev-ops-pair" and
            record.get("operation_id") == operation_id and
            record.get("maintenance_id") == maintenance_id and
            record.get("state") == "RUNNING" and
            bundle.get("environment") == "dev" and bundle.get("work_item_ref") == "#589" and
            bundle.get("previous") == previous and bundle.get("next") == target and
            record.get("evidence_hash") == fingerprint(bundle) and
            last.get("step") == step and last.get("outcome") == "INTENT",
            "durable_intent_mismatch")
    approval = record.get("approval_ref")
    require(isinstance(approval, str) and re.fullmatch(r"#589/[1-9][0-9]{0,19}", approval) and
            bundle.get("evidence", {}).get("approval") == approval and
            fingerprint({"environment": "dev", "work_item_ref": "#589",
                         "operation": "dev-ops-pair", "approval_ref": approval}) == operation_id,
            "durable_approval_mismatch")
    issued, expires = bundle.get("issued_at_ms"), bundle.get("expires_at_ms")
    current = now_ms()
    require(type(issued) is int and type(expires) is int and
            0 < expires - issued <= 60 * 60 * 1000 and issued <= current,
            "journal_window_closed")
    if current >= expires:
        prior = history[:-1]
        def confirmed(name):
            return any(e.get("step") == name and e.get("outcome") == "CONFIRMED" for e in prior)
        previous_event = prior[-1] if prior else {}
        completion = (step in ("rollback_gateway", "rollback_worker", "verify_previous") or
                      (step == "verify_next" and confirmed("deploy_worker") and confirmed("deploy_gateway")) or
                      (step == "release" and previous_event.get("outcome") == "CONFIRMED" and
                       previous_event.get("step") in ("verify_next", "verify_previous")))
        require(completion and confirmed("freeze"), "journal_window_closed")
        # PairOperator still requires same-session admission, owned generation,
        # protected Retrieve parity, drain and verified pair before release.


def serve():
    """Private operator subprocess. No MCP tool or public endpoint."""
    operator = None
    previous = None
    target = None
    maintenance_id = None
    methods = {"capture", "freeze", "deploy_worker", "deploy_gateway", "rollback_gateway",
               "rollback_worker", "verify_pair", "release", "observe_recovery"}
    for line in sys.stdin:
        method = None
        if operator is not None:
            operator.capacity_reports.clear()
        try:
            request = json.loads(line)
            method = request["method"]
            require(method in methods, "method_denied")
            if operator is None:
                require(method in ("capture", "observe_recovery"), "session_not_prepared")
                operator = PairOperator(OperatorAPI())
            args = request.get("args", [])
            require(isinstance(args, list) and
                    ((method == "capture" and len(args) == 1 and isinstance(args[0], dict)) or
                     (method == "verify_pair" and len(args) == 1 and type(args[0]) is bool) or
                     (method in ("freeze", "observe_recovery") and len(args) == 1 and
                      isinstance(args[0], str) and re.fullmatch(r"maintenance-[a-f0-9]{64}", args[0])) or
                     (method not in ("capture", "verify_pair", "freeze", "observe_recovery") and not args)),
                    "argument_denied")
            if method == "capture":
                require(previous is None, "session_already_prepared")
                target = args[0]
                result = operator.capture(target)
                previous = result
            elif method == "observe_recovery":
                result = operator.observe_recovery(*args)
            else:
                require(previous is not None and target is not None, "session_not_prepared")
                if method == "freeze":
                    require(maintenance_id is None, "maintenance_session_already_started")
                    maintenance_id = args[0]
                step = ("verify_previous" if args[0] else "verify_next") if method == "verify_pair" else method
                require_journal_intent(operator.api, maintenance_id, step, previous, target)
                result = getattr(operator, method)(*args)
            reply = {"ok": True, "result": result}
        except Exception:
            # No raw exception, CLI output, environment, or credential crosses the RPC.
            reply = {"ok": False, "error": "operator_step_blocked"}
        if method == "freeze" and operator is not None:
            reply["capacity_reports"] = operator.capacity_reports
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    serve()
