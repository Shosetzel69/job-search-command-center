#!/usr/bin/env python3
"""Canonical native paired DEV release. No IAM, migration, Retrieve or TEST/PROD.
Run from clean current main in owner Cloud Shell. Default is read-only preflight.
Based on reviewed PR755 V2 paired transaction and repository deployment guard;
product source and control source have distinct, verified Git identities.
"""
import argparse
import copy
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from scripts.deploy import jscc_deploy_guard as guard

REPO = "Shosetzel69/job-search-command-center"
DEV, SHARED, REGION = "jscc-dev", "jscc-shared", "europe-west1"
PROJECT_NUMBER = "828902654738"
SERVICE, JOB = "jscc-command-api-dev", "jscc-search-dev"
BUCKET, LOCK = "jscc-dev-runtime-828902654738", "locks/heavy-search.lock"
REGISTRY = "europe-west1-docker.pkg.dev/jscc-shared/jscc"
SA, BUILD_SA = guard.RUNTIME_SA, guard.BUILD_SA
SHA, DIGEST = guard.SHA_RE, guard.DIGEST_RE
CONTROL_ONLY = frozenset({
    "scripts/deploy/paired_dev.py", "scripts/test_paired_dev.py",
    "docs/runbooks/GitDeploy-GCloudDeploy.md", "docs/runbooks/523-automatic-retrieve-dev.md",
    "scripts/deploy/GCloudDeploy.sh", "scripts/deploy/jscc-dev-service.sh",
})
WORKFLOWS = {
    "Validate Command API": ".github/workflows/command-api-check.yml",
    "Secret scanning": ".github/workflows/secret-scanning.yml",
    "Cloud Run Admin API v2 contract": ".github/workflows/cloud-run-api-version.yml",
    "Project sanity snapshot": ".github/workflows/project-sanity.yml",
    "Documentation policy": ".github/workflows/documentation-policy.yml",
}
CORE = {"Validate Command API", "Secret scanning", "Cloud Run Admin API v2 contract"}
ROLES = {"jscc": "Dockerfile", "jscc-service": "Dockerfile.service"}
IMAGE_SMOKE = "LOT1 product image build and isolated smoke"

def need(ok, reason):
    if not ok:
        raise RuntimeError(reason)

def event(name, **fields):
    print(json.dumps({"event": name, **fields}), flush=True)

def cmd(*args, cwd=None):
    p = subprocess.run(args, cwd=cwd, text=True, capture_output=True)
    need(p.returncode == 0, f"{args[0]} {args[1]} failed (rc={p.returncode}); reconcile provider state")
    return p.stdout.strip()

def git(root, *args):
    return cmd("git", "-C", str(root), *args)

def gh(path):
    return json.loads(cmd("gh", "api", "repos/" + REPO + "/" + path))

def g(*args, project=DEV):
    return cmd("gcloud", *args, "--project=" + project, "--region=" + REGION, "--quiet")

def gj(*args):
    return json.loads(g(*args, "--format=json"))

def remote_main():
    return gh("git/ref/heads/main")["object"]["sha"]

def hash_json(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

def write(directory, name, obj):
    with (directory / name).open("x", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, sort_keys=True)
        f.write("\n")

def control_scope(paths):
    need(set(paths) <= CONTROL_ONLY, "Product or unreviewed control changes after candidate; select current reviewed product SHA")

def check_control(root, selected):
    need(git(root, "rev-parse", "--abbrev-ref", "HEAD") == "main", "Control checkout must be main")
    need(not git(root, "status", "--porcelain", "--untracked-files=all"), "Control checkout must be clean")
    need(git(root, "remote", "get-url", "origin") in (
        "https://github.com/" + REPO, "https://github.com/" + REPO + ".git",
        "git@github.com:" + REPO, "git@github.com:" + REPO + ".git"), "Untrusted origin")
    control = git(root, "rev-parse", "HEAD")
    need(control == remote_main(), "Control main is stale; update with git pull --ff-only")
    git(root, "merge-base", "--is-ancestor", selected, control)
    control_scope(git(root, "diff", "--name-only", "--no-renames", selected, control).splitlines())
    return control

def validate_review(c, pr, head, tree):
    need(c.get("issue_url") == f"https://api.github.com/repos/{REPO}/issues/{pr}",
         "Review not on selected PR")
    user = c.get("user") or {}
    need(user.get("login") == "Shosetzel69" and user.get("id") == 266585932
         and c.get("author_association") == "OWNER", "Unrecognized review record author")
    need(c.get("created_at") and c.get("created_at") == c.get("updated_at"), "Edited review record")
    body = c.get("body") or ""
    lines = [line.strip() for line in body.splitlines() if line.strip()]
    if lines and lines[0].startswith("## "):
        lines = lines[1:]
    need(bool(lines), "Empty review")
    need(lines[0] == "REVIEW_PASS" or re.fullmatch(r"\*\*Verdict: \x60REVIEW_PASS\x60\*\*(?: — .+)?", lines[0]),
         "Expected actual standalone positive review verdict")
    need(not re.search(r"\bREVIEW_(?:FAIL|BLOCKED)\b", body), "Conflicting review verdict")
    canonical = ("HEAD_SHA=" + head in lines and "TREE_SHA=" + tree in lines)
    report = (any(re.match(r"^\| Reviewed HEAD \| \x60" + head + r"\x60 \|$", line) for line in lines)
              and any(re.match(r"^\| Tree \| \x60" + tree + r"\x60(?: [^|]*)? \|$", line) for line in lines))
    need(canonical or report, "Review must identify exact HEAD and tree")
    return hash_json({"id": c["id"], "body": body, "created_at": c["created_at"]})

def select_ci(rows, sha, kind, branch):
    selected = {}
    for row in rows:
        name = row.get("name")
        if name not in WORKFLOWS or row.get("path") != WORKFLOWS[name]:
            continue
        if row.get("head_sha") != sha or row.get("event") != kind or row.get("head_branch") != branch:
            continue
        if row.get("repository", {}).get("full_name") != REPO or row.get("head_repository", {}).get("full_name") != REPO:
            continue
        if name not in selected or row["id"] > selected[name]["id"]:
            selected[name] = row
    required = CORE | ({"Project sanity snapshot"} if kind == "push" else set())
    need(required <= set(selected), "Missing canonical CI workflow")
    need(all(x.get("status") == "completed" and x.get("conclusion") == "success"
             and x.get("run_attempt") == 1 for x in selected.values()),
         "CI latest run not successful or rerun needs reconciliation")
    return {name: x["id"] for name, x in selected.items()}

def verify_ci(sha, kind, branch):
    page = gh(f"actions/runs?head_sha={sha}&event={kind}&per_page=100")
    need(page.get("total_count", 101) <= 100, "CI listing too large; reconcile")
    ids = select_ci(page["workflow_runs"], sha, kind, branch)
    data = gh(f"actions/runs/{ids['Validate Command API']}/jobs?filter=latest&per_page=100")
    need(data.get("total_count", 101) <= 100, "CI job listing too large")
    jobs = {j["name"]: j.get("conclusion") if j.get("status") == "completed" else None for j in data["jobs"]}
    need(all(jobs.get(n) == "success" for n in ("validate", "Nile-only native provider CI",
             "RB09 real Chromium regression")), "Mandatory CI job missing or failing")
    need(jobs.get(IMAGE_SMOKE) in ("success", "skipped"), "Image smoke missing or failing")
    event("CI_PASS", sha=sha, kind=kind, runs=ids, image_smoke_ci=jobs[IMAGE_SMOKE])
    return {"runs": ids, "jobs": jobs}

def verify_release(pr, sha, review_id):
    p = gh(f"pulls/{pr}")
    need(p.get("merged") is True and p.get("merge_commit_sha") == sha and p["base"]["ref"] == "main"
         and p["head"]["repo"]["full_name"] == REPO, "Selected SHA is not this merged product PR")
    head = p["head"]["sha"]
    merged, reviewed = gh("git/commits/" + sha), gh("git/commits/" + head)
    tree = merged["tree"]["sha"]
    need(merged["sha"] == sha and reviewed["sha"] == head and reviewed["tree"]["sha"] == tree
         and len(merged["parents"]) == 1, "Reviewed and merged trees differ or not squash merge")
    receipt = gh(f"issues/comments/{review_id}")
    need(receipt.get("id") == review_id, "Wrong review ID")
    fingerprint = validate_review(receipt, pr, head, tree)
    epoch = int(datetime.datetime.fromisoformat(merged["committer"]["date"].replace("Z", "+00:00")).timestamp())
    need(epoch > 0, "Invalid source epoch")
    return {"pr": pr, "sha": sha, "head": head, "tree": tree, "epoch": epoch,
            "review_id": review_id, "review_fingerprint": fingerprint,
            "pr_ci": verify_ci(head, "pull_request", p["head"]["ref"]),
            "main_ci": verify_ci(sha, "push", "main")}

def check_channel(execute):
    need(not os.environ.get("GITHUB_ACTIONS"), "GitHub Actions is not a deployment channel")
    need(os.environ.get("CLOUD_SHELL") == "true" or os.environ.get("DEVSHELL_PROJECT_ID"),
         "Owner Cloud Shell required")
    actor = cmd("gcloud", "auth", "list", "--filter=status:ACTIVE", "--format=value(account)")
    need(re.fullmatch(r"[^@\s]+@[^@\s]+", actor) and not actor.endswith(".gserviceaccount.com"),
         "Authenticated human gcloud session required")
    if execute:
        need(sys.stdin.isatty() and sys.stdout.isatty(), "Interactive owner confirmation required")
    need(cmd("gcloud", "config", "get-value", "project", "--quiet") == DEV, "Select jscc-dev")
    need(cmd("gcloud", "projects", "describe", DEV, "--format=value(projectNumber)") == PROJECT_NUMBER,
         "Wrong DEV project number")

def storage(name, method="GET", body=None, generation=None):
    quoted = urllib.parse.quote(name, safe="")
    url = f"https://storage.googleapis.com/storage/v1/b/{BUCKET}/o/{quoted}"
    if method == "POST":
        url = f"https://storage.googleapis.com/upload/storage/v1/b/{BUCKET}/o?uploadType=media&ifGenerationMatch=0&name={quoted}"
    elif method == "DELETE":
        need(str(generation).isdigit(), "Invalid owned lock generation")
        url += "?ifGenerationMatch=" + generation
    else:
        url += "?fields=name,generation"
    headers = {"Authorization": "Bearer " + cmd("gcloud", "auth", "print-access-token", "--quiet")}
    if body is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=40) as res:
            return res.status, json.load(res) if res.status != 204 else {}
    except urllib.error.HTTPError as e:
        return e.code, {}

def absent(name):
    code, _ = storage(name)
    need(code == 404, f"{name} exists or unreadable (HTTP {code}); no override")

def acquire(sha, operation):
    absent(LOCK)
    body = json.dumps({"purpose": "NATIVE_PAIRED_DEV_RELEASE", "owner": str(uuid.uuid4()),
                       "source_sha": sha, "operation": operation, "started_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}).encode()
    code, obj = storage(LOCK, "POST", body)
    gen = str(obj.get("generation", ""))
    need(code in (200, 201) and gen.isdigit(), "Atomic lock acquisition failed or ambiguous; reconcile")
    event("LOCK_ACQUIRED", generation=gen)
    return gen

def held(gen):
    code, obj = storage(LOCK)
    need(code == 200 and str(obj.get("generation")) == gen, "Release lock ownership lost")

def release_lock(gen):
    held(gen)
    code, _ = storage(LOCK, "DELETE", generation=gen)
    need(code == 204, "Owned lock release not confirmed")
    event("LOCK_RELEASED", generation=gen)

def idle():
    for row in gj("run", "jobs", "executions", "list", "--job=" + JOB):
        need(any(c.get("type") == "Completed" and c.get("status") in ("True", "False")
                 for c in row.get("status", {}).get("conditions", [])), "Search execution not proven terminal")
    absent("active.json")

def service():
    s = gj("run", "services", "describe", SERVICE)
    need(s.get("metadata", {}).get("name") == SERVICE, "Wrong Service")
    guard.fixed_dev(s)
    return s

def revision(name):
    need(guard.REV_RE.fullmatch(name), "Wrong revision identity")
    return gj("run", "revisions", "describe", name)

def task():
    j = gj("run", "jobs", "describe", JOB)
    need(j.get("metadata", {}).get("name") == JOB, "Wrong Search Job")
    t = j["spec"]["template"]["spec"]["template"]["spec"]
    need(t.get("serviceAccountName") == SA and len(t["containers"]) == 1, "Wrong Search task identity")
    return t

def normalized(t):
    result = copy.deepcopy(t)
    c = result["containers"][0]
    entries = c.get("env", [])
    need(len({x["name"] for x in entries}) == len(entries), "Duplicate runtime env")
    c["env"] = sorted(entries, key=lambda x: x["name"])
    return result

def values(t):
    return {x["name"]: x.get("value") for x in normalized(t)["containers"][0]["env"]}

def expected_task(old, image, sha):
    result = normalized(old)
    c = result["containers"][0]
    c["image"] = image
    for x in c["env"]:
        if x["name"] in ("SOURCE_SHA", "RUNTIME_DATA_SHA"):
            need("value" in x and "valueFrom" not in x, "Source identity not plain value")
            x["value"] = sha
    return result

def update_job(t):
    c = t["containers"][0]
    v = values(t)
    keys = [k for k in ("SOURCE_SHA", "RUNTIME_DATA_SHA") if k in v]
    g("run", "jobs", "update", JOB, "--image=" + c["image"],
      "--update-env-vars=" + ",".join(k + "=" + v[k] for k in keys))

def image_digest(role, sha):
    need(role in ROLES and SHA.fullmatch(sha), "Invalid image lookup")
    p = subprocess.run(["gcloud", "artifacts", "docker", "images", "describe",
                        f"{REGISTRY}/{role}:{sha}", "--project=" + SHARED,
                        "--format=value(image_summary.digest)", "--quiet"], text=True, capture_output=True)
    if p.returncode:
        need(re.search(r"not found|NOT_FOUND|404", p.stderr, re.I), "Unverified image lookup failure")
        return None
    d = p.stdout.strip()
    need(DIGEST.fullmatch(d), "Invalid registry digest")
    return d

def registry_preflight(sha):
    immutable = cmd("gcloud", "artifacts", "repositories", "describe", "jscc",
        "--project=" + SHARED, "--location=" + REGION, "--format=value(dockerConfig.immutableTags)", "--quiet")
    need(immutable.lower() == "true", "Registry tags not immutable")
    need(all(image_digest(role, sha) is None for role in ROLES),
         "Candidate tag already exists; reconcile build provenance, never reuse or overwrite silently")

def baseline(s, j):
    old = guard.serving(s)
    rev = revision(old)
    v = values(j)
    sv = {k: item.get("value") for k, item in guard.env(s).items()}
    sha = sv.get("SOURCE_SHA") or ""
    need(SHA.fullmatch(sha) and guard.serving_revision_identity(s, rev, sha),
         "Serving Service or template identity unresolved")
    need(v.get("APP_ENV") == "dev" and v.get("SOURCE_SHA") == sha
         and v.get("RUNTIME_DATA_SHA", sha) == sha and v.get("GCP_RUNTIME_BUCKET") == BUCKET,
         "Baseline Service/Search SHA or DEV binding drift")
    need(sv.get("GCP_PROJECT_ID") == DEV and sv.get("GCP_REGION") == REGION
         and sv.get("GCP_RUNTIME_BUCKET") == BUCKET and sv.get("GCP_SEARCH_JOB") == JOB,
         "Wrong DEV Service binding")
    for role, image in (("jscc", j["containers"][0]["image"]), ("jscc-service", guard.shape(s)["containers"][0]["image"])):
        digest = image_digest(role, sha)
        need(digest and image == f"{REGISTRY}/{role}@{digest}", "Baseline immutable registry identity mismatch")
    return old, sha

def health(url, sha):
    u = urllib.parse.urlparse(url)
    need(u.scheme == "https" and u.hostname and u.hostname.endswith(".run.app")
         and not u.username and not u.password and not u.query and not u.fragment,
         "Unexpected health URL")
    jwt = cmd("gcloud", "auth", "print-identity-token", "--quiet")
    for endpoint in ("health", "health/db"):
        req = urllib.request.Request(url.rstrip("/") + "/" + endpoint, headers={"Authorization": "Bearer " + jwt})
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.load(resp)
        if endpoint == "health":
            guard.check_health(body, "staged", sha)
        else:
            guard.check_db(body)
    event("HEALTH_PASS", sha=sha)

SEARCH_SMOKE = """import sys
from pathlib import Path
sys.path.insert(0, "/app/scripts")
import job_search_runner, source_orchestration, gcp_dev_run_supervisor, gcp_finalize_run, psycopg
from playwright.sync_api import sync_playwright
assert not Path("/app/scripts/gcp").exists()
assert not list(Path("/app/scripts").glob("test_*.py"))
assert {p.name for p in Path("/app/data").iterdir()} == {"sources.json","source-categories.json","nomenclatures.json"}
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    page.set_content("<title>LOT1</title>")
    assert page.title() == "LOT1"
    browser.close()
print("SEARCH_IMAGE_SMOKE=PASS")
"""
WORKER_SMOKE = "import('./command-api/src/optimized-nile-orchestrator.js').then(m=>{if(typeof m.refreshAfterRetrieve!=='function')process.exit(1);console.log('P659_WORKER_IMPORT_SMOKE=PASS')})"
SERVICE_SMOKE = """import {BUILD_IDENTITY} from './command-api/src/build-identity.generated.js';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [sha,date]=process.argv.slice(1);
if(BUILD_IDENTITY.sourceSha!==sha||BUILD_IDENTITY.runtimeDataSha!==sha)throw Error('Build identity');
const root='/app/frontend/dist', html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const entries=[...html.matchAll(/<script[^>]*type=["']module["'][^>]*src=["']([^"']+)["']/g)];
if(entries.length!==1)throw Error('Entry identity');
const entry=entries[0][1].replace(/^\\//,'');
if(!/^assets\\/[A-Za-z0-9._-]+\\.js$/.test(entry)||entry.includes('..'))throw Error('Entry path');
const bundle=fs.readFileSync(path.join(root,entry),'utf8');
if(!bundle.includes(JSON.stringify(date))&&!bundle.includes("'"+date+"'"))throw Error('Source date absent');
const child=spawn(process.execPath,['command-api/src/server.js'],{stdio:'ignore'});
try{
 let ready=false;
 for(let i=0;i<30;i++){try{const r=await fetch('http://127.0.0.1:8080/');if(r.ok&&(await r.text()).includes('<html')){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
 if(!ready)throw Error('SPA startup failed');
 if((await fetch('http://127.0.0.1:8080/me/jobs')).status!==401)throw Error('Anonymous protection failed');
 console.log('SERVICE_IMAGE_SMOKE=PASS DP1_IMAGE_METADATA_PASS');
}finally{child.kill();}
"""

def build_plan(sha, epoch):
    need(SHA.fullmatch(sha) and type(epoch) is int and epoch > 0, "Invalid build identity")
    steps, tags = [], {}
    for role, df in ROLES.items():
        tag = tags[role] = f"{REGISTRY}/{role}:{sha}"
        args = ["build", "--pull", "-f", df, "--build-arg", "GIT_SHA=" + sha]
        if role == "jscc-service":
            args += ["--build-arg", "SOURCE_DATE_EPOCH=" + str(epoch)]
        steps.append({"id": "build-" + role, "name": "gcr.io/cloud-builders/docker", "args": args + ["-t", tag, "."]})
        # Same actual-image OCI label check as isolated CI; no second build.
        label = "docker image inspect --format '{{ index .Config.Labels \"org.opencontainers.image.revision\" }}' " + tag + " | grep -Fx " + sha
        steps.append({"id": "oci-" + role, "name": "gcr.io/cloud-builders/docker",
                      "entrypoint": "bash", "args": ["-o", "pipefail", "-ec", label]})
    for name, role, args in (
        ("search-smoke", "jscc", ["--entrypoint", "python3", "-e", "JSCC_RUNTIME_DATA_DIR=/tmp/lot1-runtime", tags["jscc"], "-c", SEARCH_SMOKE]),
        ("worker-smoke", "jscc", ["--entrypoint", "node", tags["jscc"], "--input-type=module", "-e", WORKER_SMOKE]),
        ("service-smoke", "jscc-service", ["--entrypoint", "node", tags["jscc-service"], "--input-type=module", "-e", SERVICE_SMOKE,
            sha, datetime.datetime.fromtimestamp(epoch, datetime.timezone.utc).date().isoformat()]),
    ):
        steps.append({"id": name, "name": "gcr.io/cloud-builders/docker", "args": ["run", "--rm", "--network", "none"] + args})
    return {"steps": steps, "images": list(tags.values()), "serviceAccount": BUILD_SA,
            "options": {"logging": "CLOUD_LOGGING_ONLY"}, "timeout": "1800s"}

def verify_build(build, bid, plan):
    need(build.get("id") == bid and build.get("status") == "SUCCESS"
         and build.get("serviceAccount") == BUILD_SA, "Build identity or status mismatch")
    actual = build.get("steps", [])
    need(len(actual) == len(plan["steps"]), "Build step count mismatch")
    for observed, expected in zip(actual, plan["steps"]):
        need(all(observed.get(k) == expected.get(k) for k in ("id", "name", "args", "entrypoint"))
             and observed.get("status") == "SUCCESS", "Build step evidence mismatch")
    images = build.get("results", {}).get("images", [])
    dig = {x.get("name"): x.get("digest") for x in images}
    need(len(images) == len(dig) and set(dig) == set(plan["images"])
         and all(DIGEST.fullmatch(d or "") for d in dig.values()), "Build output identity mismatch")
    src = build.get("source", {}).get("storageSource", {})
    resolved = build.get("sourceProvenance", {}).get("resolvedStorageSource", {})
    need(all(src.get(k) and src[k] == resolved.get(k) for k in ("bucket", "object"))
         and str(resolved.get("generation", "")).isdigit() and int(resolved["generation"]) > 0
         and (not src.get("generation") or str(src["generation"]) == str(resolved["generation"])),
         "Build source archive provenance mismatch")
    return {role: dig[tag] for role, tag in zip(ROLES, plan["images"])}

def verify_checkout(src, rel):
    need(git(src, "rev-parse", "HEAD") == rel["sha"] and git(src, "rev-parse", "HEAD^{tree}") == rel["tree"]
         and git(src, "show", "-s", "--format=%ct", rel["sha"]) == str(rel["epoch"])
         and not git(src, "status", "--porcelain", "--untracked-files=all"), "Candidate checkout mismatch")
    need("ARG SOURCE_DATE_EPOCH" in (src / "Dockerfile.service").read_text(), "DP1 source epoch arg missing")
    cmd(sys.executable, "-B", "scripts/validate_container_packaging.py", "Dockerfile", cwd=src)

def build_pair(src, rel, work, evidence, gen, control):
    sha = rel["sha"]
    verify_checkout(src, rel)
    registry_preflight(sha)
    held(gen); idle()
    need(remote_main() == control, "Control main drift before build")
    plan = build_plan(sha, rel["epoch"])
    config = work / "build.json"
    config.write_text(json.dumps(plan))
    write(evidence, "build-plan.json", plan)
    bid = g("builds", "submit", str(src), "--config=" + str(config), "--async", "--format=value(id)", project=SHARED)
    need(re.fullmatch(r"[0-9a-fA-F-]{36}", bid), "Build ID missing; no resubmission")
    write(evidence, "build-id.json", {"id": bid, "sha": sha, "plan_sha256": hash_json(plan)})
    event("BUILD_SUBMITTED", id=bid, sha=sha)
    deadline = time.monotonic() + 2100
    while True:
        obj = json.loads(g("builds", "describe", bid, "--format=json", project=SHARED))
        if obj.get("status") in ("SUCCESS", "FAILURE", "INTERNAL_ERROR", "TIMEOUT", "CANCELLED", "EXPIRED"):
            break
        held(gen)
        need(time.monotonic() < deadline, "Build wait limit; reconcile ID, do not resubmit")
        time.sleep(10)
    write(evidence, "build-result.json", {k: obj.get(k) for k in ("id", "status", "serviceAccount", "steps", "results", "source", "sourceProvenance")})
    digests = verify_build(obj, bid, plan)
    need(all(image_digest(role, sha) == digest for role, digest in digests.items()), "Registry/build digest mismatch")
    event("IMAGES_READY", digests=digests, image_smoke="PASS", dp1_image_metadata="PASS")
    return digests

def canonical_url(s):
    url = s["status"]["url"].rstrip("/")
    u = urllib.parse.urlparse(url)
    need(u.scheme == "https" and u.hostname and u.hostname.endswith(".run.app")
         and "---" not in u.hostname and not u.username and not u.password
         and not u.port and not u.path and not u.query and not u.fragment,
         "Canonical Service URL unverified")
    return url

def tag_rows(s, tag=None, candidate=None, *, abort_old_revision=None):
    """Strict tag agreement except a proven desired-only, pre-cutover staging abort."""
    observed = [r for r in guard.traffic(s) if r.get("tag")]
    desired = [r for r in s.get("spec", {}).get("traffic", []) if r.get("tag")]
    for rows in (observed, desired):
        need(not rows or (tag and len(rows) == 1 and rows[0]["tag"] == tag),
             "Unexpected tag; separate inventory/approval required")
    if desired and not observed and abort_old_revision:
        # Only the failed stage command may enter this recovery lane. Both
        # traffic views must pin the old pair; latestRevision is allowed only
        # for the zero-percent, operation-owned candidate tag.
        row = desired[0]
        active = [r for r in s["spec"]["traffic"] if int(r.get("percent", 0)) != 0]
        need(candidate != abort_old_revision
             and guard.serving(s) == abort_old_revision
             and len(active) == 1 and active[0].get("revisionName") == abort_old_revision
             and not active[0].get("latestRevision") and not active[0].get("tag")
             and int(active[0].get("percent", 0)) == 100
             and int(row.get("percent", 0)) == 0
             and s["status"].get("latestCreatedRevisionName") == candidate
             and s["status"].get("latestReadyRevisionName") == abort_old_revision
             and ((row.get("revisionName") == candidate and not row.get("latestRevision"))
                  or (not row.get("revisionName") and row.get("latestRevision") is True)),
             "Desired-only abort ownership or traffic unverified")
        return desired
    need(bool(observed) == bool(desired), "Desired/observed tag state unsettled")
    if observed:
        need(observed[0].get("revisionName") == candidate, "Observed tag ownership drift")
        row = desired[0]
        # Cloud Run v1 may express desired tag routing via latestRevision.
        # It is safe only while both observed and latest-created identities
        # resolve to the exact operation-owned revision.
        need((row.get("revisionName") == candidate and not row.get("latestRevision"))
             or (not row.get("revisionName") and row.get("latestRevision") is True
                 and s["status"].get("latestCreatedRevisionName") == candidate),
             "Desired tag ownership drift")
    return observed

def clean_preflight(s):
    tag_rows(s)
    guard.serving(s)
    canonical_url(s)

SCHEDULER_JOB = "jscc-retrieve-tick-dev"
SCHEDULER_SA = "jscc-retrieve-scheduler-dev@jscc-dev.iam.gserviceaccount.com"
SCHEDULER_AUDIENCE = "urn:jscc:dev:retrieve-scheduler"

def scheduler_snapshot(s):
    """Read only: preserve target/config/state, not changing invocation timestamps."""
    jobs = json.loads(cmd("gcloud", "scheduler", "jobs", "list",
                         "--project=" + DEV, "--location=" + REGION, "--format=json", "--quiet"))
    need(isinstance(jobs, list), "Scheduler inventory unverified")
    stable = {}
    allowed = {canonical_url(s), f"https://{SERVICE}-{PROJECT_NUMBER}.{REGION}.run.app"}
    for job in jobs:
        name = job["name"]
        need(name not in stable and name.startswith(f"projects/{DEV}/locations/{REGION}/jobs/"),
             "Scheduler inventory identity ambiguous")
        target = job.get("httpTarget") or {}
        uri = target.get("uri", "")
        host = urllib.parse.urlparse(uri).hostname or ""
        need(not ("---" in host and SERVICE in host), "Scheduler uses a temporary Service tag")
        if name.rsplit("/", 1)[-1] == SCHEDULER_JOB:
            need(uri in {url + "/admin/dev/scheduler/tick" for url in allowed}
                 and target.get("httpMethod") == "POST"
                 and target.get("oidcToken") == {"serviceAccountEmail": SCHEDULER_SA,
                                                "audience": SCHEDULER_AUDIENCE},
                 "Scheduler target or caller is not canonical")
        stable[name] = {k: job.get(k) for k in ("state", "schedule", "timeZone", "httpTarget",
                      "appEngineHttpTarget", "pubsubTarget", "retryConfig", "attemptDeadline")}
    return stable

def scheduler_unchanged(s, snapshot):
    need(scheduler_snapshot(s) == snapshot, "Scheduler configuration/state drift")

def config_delta(caller):
    need(re.fullmatch(r"[0-9]{15,30}", caller or ""), "Invalid scheduler caller subject")
    actual = cmd("gcloud", "iam", "service-accounts", "describe", SCHEDULER_SA,
                 "--project=" + DEV, "--format=value(uniqueId)", "--quiet")
    need(actual == caller, "Scheduler caller subject mismatch")
    return {"JSCC_DEV_SCHEDULER_ENABLED": "true", "JSCC_DEV_SCHEDULER_CALLER_SUB": caller}

def target_template(before, sha, digest, delta):
    result = copy.deepcopy(before)
    c = guard.shape(result)["containers"][0]
    c["image"] = f"{REGISTRY}/jscc-service@{digest}"
    entries = {item["name"]: item for item in c["env"]}
    changes = delta if delta is not None else {"SOURCE_SHA": sha, "RUNTIME_DATA_SHA": sha}
    for key, value in changes.items():
        need(key not in entries or ("value" in entries[key] and "valueFrom" not in entries[key]),
             "Cannot replace secret/nonliteral environment value")
        entries[key] = {"name": key, "value": value}
    c["env"] = list(entries.values())
    return result

def template_matches(s, expected):
    return (guard.protected(s) == guard.protected(expected)
            and guard.env(s) == guard.env(expected)
            and guard.shape(s)["containers"][0]["image"] == guard.shape(expected)["containers"][0]["image"]
            and canonical_url(s) == canonical_url(expected))

def revision_proof(name, expected, digest, *, allow_unready=False):
    rr = revision(name)
    reported = rr.get("status", {}).get("imageDigest") or ""
    # A failed startup may not have an observed image digest. Only the
    # desired-only abort lane may rely on the exact immutable spec image;
    # a conflicting observed digest is never accepted.
    need(rr.get("metadata", {}).get("name") == name
         and (reported.rsplit("@", 1)[-1] == digest or (allow_unready and not reported))
         and normalized(rr["spec"])["containers"][0]["image"] == f"{REGISTRY}/jscc-service@{digest}"
         and rr["spec"]["serviceAccountName"] == SA
         and {x["name"]: x for x in normalized(rr["spec"])["containers"][0]["env"]} == guard.env(expected),
         "Revision ownership/image/env proof failed")
    return hash_json({"spec": normalized(rr["spec"]), "digest": digest})

def stage_verify(before, after, expected, sha, digest, tag, candidate):
    need(guard.serving(after) == guard.serving(before), "Early traffic cutover")
    need(template_matches(after, expected), "Staged config/image drift")
    rows = tag_rows(after, tag, candidate)
    need(len(rows) == 1 and int(rows[0].get("percent", 0)) == 0
         and after["status"].get("latestCreatedRevisionName") == candidate
         and after["status"].get("latestReadyRevisionName") == candidate, "Candidate not uniquely staged/ready")
    u = urllib.parse.urlparse(rows[0]["url"])
    need(u.hostname and u.hostname.startswith(tag + "---"), "Candidate URL ownership mismatch")
    revision_proof(candidate, expected, digest)
    return rows[0]["url"]

def verify_pair(s, expected, job, rev, sha, digest, scheduler, tag=None, candidate=None, rollback=False,
                *, abort_old_revision=None):
    need(guard.serving(s) == rev and normalized(task()) == normalized(job),
         "Service/Search pair drift")
    need(abort_old_revision is None or (rollback and rev == abort_old_revision), "Invalid abort pair")
    tag_rows(s, tag, candidate, abort_old_revision=abort_old_revision)
    need(canonical_url(s) == canonical_url(expected), "Canonical URL changed")
    if not rollback:
        need(template_matches(s, expected) and guard.serving_revision_identity(s, revision(rev), sha),
             "Serving template/revision mismatch")
    revision_proof(rev, expected, digest)
    health(canonical_url(s), sha)
    scheduler_unchanged(s, scheduler)

def cleanup_owned(gen, current, tag, candidate, candidate_template, candidate_digest, expected_job, scheduler,
                  required=False, *, abort_old_revision=None):
    """Caller first proves healthy serving pair (new or restored). Remove one exact owned tag only."""
    need(abort_old_revision is None or not required, "Abort cleanup cannot be used after cutover")
    rows = tag_rows(current, tag, candidate, abort_old_revision=abort_old_revision)
    if not rows:
        need(not required, "Owned tag disappeared before cleanup; reconcile")
        return
    desired_only = not any(r.get("tag") for r in guard.traffic(current))
    if desired_only:
        need(template_matches(current, candidate_template), "Desired-only candidate template drift")
        revision_proof(candidate, candidate_template, candidate_digest, allow_unready=True)
    else:
        revision_proof(candidate, candidate_template, candidate_digest)
    scheduler_unchanged(current, scheduler)
    held(gen); idle()
    need(service() == current and normalized(task()) == normalized(expected_job), "Pre-cleanup drift")
    held(gen)
    g("run", "services", "update-traffic", SERVICE, "--remove-tags=" + tag)

def confirm(rel, control, old_sha, delta=None):
    config = delta is not None
    event("DEPLOY_PREVIEW", control_sha=control, candidate=rel["sha"], baseline=old_sha,
          mode="CONFIG_ONLY" if config else "PAIRED",
          plan_sha256=hash_json(delta if config else build_plan(rel["sha"], rel["epoch"])),
          review_comment=rel["review_id"])
    phrase = ("CONFIG DEV " if config else "DEPLOY DEV ") + rel["sha"]
    if config:
        phrase += " " + hash_json(delta)
    print("Verify the independent report; GitHub records are evidence, not owner authorization.")
    print(f"https://github.com/{REPO}/pull/{rel['pr']}#issuecomment-{rel['review_id']}")
    need(input("Type " + phrase + " : ") == phrase, "Owner did not confirm")

def deploy(rel, control, src, work, evidence, before, old_job, old_rev, old_sha, delta=None, scheduler_before=None):
    sha = rel["sha"]
    config = delta is not None
    operation = uuid.uuid4().hex[:16]
    tag = "gc" + operation if config else "gd" + sha[:10]
    suffix = "r" + operation
    candidate = SERVICE + "-" + suffix
    need(guard.REV_RE.fullmatch(candidate), "Invalid candidate revision")
    gen = acquire(sha, operation)
    expected_job = None
    expected_service = None
    candidate_digest = None
    scheduler = None
    old_digest = guard.shape(before)["containers"][0]["image"].rsplit("@", 1)[-1]
    old_proof = None
    stage_attempted = False
    stage_completed = False
    cutover_attempted = False
    healthy_cutover = False
    safe = False
    try:
        held(gen); idle()
        need(remote_main() == control and service() == before and normalized(task()) == normalized(old_job),
             "Runtime/control drift after lock")
        clean_preflight(before)
        scheduler = scheduler_snapshot(before)
        need(scheduler_before is None or scheduler == scheduler_before, "Scheduler drift since owner preflight")
        old_proof = revision_proof(old_rev, before, old_digest)
        write(evidence, "baseline.json", {"sha": old_sha, "revision": old_rev, "lock_generation": gen,
              "service_image": guard.shape(before)["containers"][0]["image"], "search_image": old_job["containers"][0]["image"],
              "revision_proof": old_proof, "canonical_url": canonical_url(before), "scheduler_hash": hash_json(scheduler),
              "traffic": guard.traffic(before), "protected_config_hash": hash_json(guard.protected(before))})
        health(canonical_url(before), old_sha)
        if config:
            need(sha == old_sha and delta == config_delta(delta["JSCC_DEV_SCHEDULER_CALLER_SUB"]),
                 "Config-only mode must preserve paired product and use approved delta")
            dig = {"jscc-service": old_digest, "jscc": old_job["containers"][0]["image"].rsplit("@", 1)[-1]}
            expected_job = normalized(old_job)
            args = ["--update-env-vars=" + ",".join(k + "=" + v for k, v in delta.items())]
        else:
            dig = build_pair(src, rel, work, evidence, gen, control)
            expected_job = expected_task(old_job, REGISTRY + "/jscc@" + dig["jscc"], sha)
            args = ["--image=" + REGISTRY + "/jscc-service@" + dig["jscc-service"],
                    "--update-env-vars=SOURCE_SHA=" + sha + ",RUNTIME_DATA_SHA=" + sha]
        candidate_digest = dig["jscc-service"]
        expected_service = target_template(before, sha, candidate_digest, delta)
        held(gen); idle()
        need(remote_main() == control and service() == before and normalized(task()) == normalized(old_job), "Prestage drift")
        clean_preflight(before)
        scheduler_unchanged(before, scheduler)
        write(evidence, "operation.json", {"operation": operation, "mode": "CONFIG_ONLY" if config else "PAIRED",
              "tag": tag, "candidate": candidate, "sha": sha, "digests": dig, "lock_generation": gen,
              "candidate_config_hash": hash_json(guard.protected(expected_service)), "delta_hash": hash_json(delta)})
        held(gen)
        stage_attempted = True
        g("run", "services", "update", SERVICE, *args, "--revision-suffix=" + suffix, "--tag=" + tag, "--no-traffic")
        stage_completed = True
        staged_service = service()
        url = stage_verify(before, staged_service, expected_service, sha, candidate_digest, tag, candidate)
        health(url, sha); held(gen); idle()
        need(service() == staged_service and normalized(task()) == normalized(old_job), "Pre-Job update drift")
        scheduler_unchanged(staged_service, scheduler)
        held(gen)
        if not config:
            update_job(expected_job)
        need(normalized(task()) == expected_job, "Search task parity failed")
        held(gen); idle()
        need(remote_main() == control and service() == staged_service and normalized(task()) == expected_job, "Precutover drift")
        scheduler_unchanged(staged_service, scheduler)
        held(gen)
        cutover_attempted = True
        g("run", "services", "update-traffic", SERVICE, "--to-revisions=" + candidate + "=100")
        current = service()
        verify_pair(current, expected_service, expected_job, candidate, sha, candidate_digest, scheduler, tag, candidate)
        healthy_cutover = True
        need(len(tag_rows(current, tag, candidate)) == 1, "Owned tag disappeared after cutover")
        write(evidence, "cutover-readback.json", {"revision": candidate, "sha": sha, "traffic": guard.traffic(current),
              "pair_health": "PASS", "cleanup": "PENDING"})
        cleanup_owned(gen, current, tag, candidate, expected_service, candidate_digest, expected_job, scheduler, required=True)
        final = service()
        verify_pair(final, expected_service, expected_job, candidate, sha, candidate_digest, scheduler)
        need(revision_proof(old_rev, before, old_digest) == old_proof, "Rollback revision changed")
        held(gen)
        write(evidence, "release-readback.json", {"sha": sha, "tree": rel["tree"], "control_sha": control,
              "revision": candidate, "digests": dig, "traffic": guard.traffic(final), "tags": [],
              "rollback_revision": old_rev, "rollback_digest": old_digest, "scheduler_hash": hash_json(scheduler),
              "functional_acceptance": "PENDING", "retrieve": "NOT_EXECUTED"})
        safe = True
    except BaseException as failure:
        event("RELEASE_FAILURE", lock_generation=gen, reason=str(failure))
        if healthy_cutover:
            # The pair was proven healthy. Never undo it just because cleanup/readback failed.
            event("CLEANUP_UNVERIFIED", revision=candidate, tag=tag, lock_generation=gen)
        elif stage_attempted:
            try:
                held(gen); idle()
                current = service()
                current_job = normalized(task())
                active = guard.serving(current)
                abort_old = (old_rev if not stage_completed and not cutover_attempted
                             and current_job == normalized(old_job) else None)
                tag_rows(current, tag, candidate, abort_old_revision=abort_old)
                need(active in (old_rev, candidate) and (active == old_rev or cutover_attempted)
                     and (template_matches(current, before) or template_matches(current, expected_service))
                     and current_job in (normalized(old_job), expected_job), "Concurrent change; no forced rollback")
                need(revision_proof(old_rev, before, old_digest) == old_proof, "Rollback identity changed")
                scheduler_unchanged(current, scheduler)
                if active != old_rev:
                    revision_proof(candidate, expected_service, candidate_digest)
                    held(gen)
                    need(service() == current and normalized(task()) == current_job, "Pre-rollback drift")
                    g("run", "services", "update-traffic", SERVICE, "--to-revisions=" + old_rev + "=100")
                restored = service()
                need(guard.serving(restored) == old_rev and
                     (template_matches(restored, before) or template_matches(restored, expected_service)),
                     "Rollback traffic/config drift")
                tag_rows(restored, tag, candidate, abort_old_revision=abort_old)
                held(gen); idle()
                need(service() == restored and normalized(task()) == current_job, "Pre-Job rollback drift")
                if current_job != normalized(old_job):
                    update_job(old_job)
                restored = service()
                verify_pair(restored, before, old_job, old_rev, old_sha, old_digest, scheduler, tag, candidate,
                            rollback=True, abort_old_revision=abort_old)
                need(revision_proof(old_rev, before, old_digest) == old_proof, "Rollback revision changed")
                write(evidence, "rollback-pair.json", {"revision": old_rev, "sha": old_sha, "digest": old_digest,
                      "traffic": guard.traffic(restored), "lock_generation": gen, "cleanup": "PENDING"})
            except BaseException as e:
                event("ROLLBACK_UNVERIFIED", reason=str(e))
            else:
                try:
                    cleanup_owned(gen, restored, tag, candidate, expected_service, candidate_digest, old_job, scheduler,
                                  abort_old_revision=abort_old)
                    final = service()
                    verify_pair(final, before, old_job, old_rev, old_sha, old_digest, scheduler, rollback=True)
                    need(revision_proof(old_rev, before, old_digest) == old_proof, "Rollback revision changed")
                    write(evidence, "rollback-readback.json", {"revision": old_rev, "sha": old_sha, "digest": old_digest,
                          "traffic": guard.traffic(final), "tags": [], "template_restored": template_matches(final, before),
                          "lock_generation": gen})
                    event("ROLLBACK_READBACK_PASS", revision=old_rev, tags=0)
                except BaseException as e:
                    event("CLEANUP_UNVERIFIED", revision=old_rev, tag=tag, lock_generation=gen, reason=str(e))
        else:
            event("BLOCKED_BEFORE_STAGE", lock_generation=gen)
        raise
    finally:
        if safe:
            release_lock(gen)
        else:
            event("LOCK_RETAINED_FOR_RECOVERY", generation=gen, evidence=str(evidence))
    event("DEV_TECHNICAL_DEPLOY_PASS", sha=sha, revision=candidate, functional_acceptance="PENDING", retrieve="NOT_EXECUTED")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--pr", required=True, type=int)
    parser.add_argument("--review-comment-id", required=True, type=int)
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--scheduler-caller-sub", help="Config-only #523 enablement; no build or Job update")
    args = parser.parse_args()
    need(SHA.fullmatch(args.sha) and args.pr > 0 and args.review_comment_id > 0, "Invalid release arguments")
    root = Path(__file__).resolve().parents[2]
    control = check_control(root, args.sha)
    check_channel(args.execute)
    rel = verify_release(args.pr, args.sha, args.review_comment_id)
    before, old_job = service(), task()
    clean_preflight(before)
    scheduler_before = scheduler_snapshot(before)
    old_rev, old_sha = baseline(before, old_job)
    delta = config_delta(args.scheduler_caller_sub) if args.scheduler_caller_sub is not None else None
    if delta is not None:
        need(old_sha == args.sha, "Config-only source must already serve")
        need(any(guard.env(before).get(k, {}).get("value") != v for k, v in delta.items()),
             "Config already applied; reconcile, no blind retry")
    else:
        need(old_sha != args.sha, "Candidate already serving; reconcile evidence, no blind repeat")
    git(root, "merge-base", "--is-ancestor", old_sha, args.sha)
    need(not git(root, "diff", "--name-only", old_sha, args.sha, "--", "command-api/migrations",
                 "data/sources.json", "data/source-categories.json", "data/nomenclatures.json"),
         "Migration/catalog delta outside paired release contract")
    absent(LOCK); idle()
    if delta is None:
        registry_preflight(args.sha)
    else:
        health(canonical_url(before), old_sha)
        event("CONFIG_PREFLIGHT_PASS", baseline=old_sha, control_sha=control, delta_hash=hash_json(delta),
              scheduler_hash=hash_json(scheduler_before))
        if not args.execute:
            return
        confirm(rel, control, old_sha, delta)
        need(remote_main() == control and check_control(root, args.sha) == control, "Control changed during confirmation")
        receipt = gh(f"issues/comments/{args.review_comment_id}")
        need(validate_review(receipt, args.pr, rel["head"], rel["tree"]) == rel["review_fingerprint"], "Review changed during confirmation")
        evidence = Path.home() / ".jscc" / "releases" / ("config-" + uuid.uuid4().hex)
        evidence.mkdir(mode=0o700, parents=True, exist_ok=False)
        write(evidence, "authorization.json", {**rel, "control_sha": control, "baseline": old_sha,
              "method": "INTERACTIVE_OWNER_CONFIRMATION", "delta_hash": hash_json(delta)})
        deploy(rel, control, None, None, evidence, before, old_job, old_rev, old_sha, delta, scheduler_before)
        return
    with tempfile.TemporaryDirectory(prefix="jscc-paired-dev-") as tmp:
        work = Path(tmp)
        src = work / "source"
        git(root, "worktree", "add", "--detach", str(src), args.sha)
        try:
            verify_checkout(src, rel)
            health(before["status"]["url"], old_sha)
            event("PREFLIGHT_PASS", baseline=old_sha, candidate=args.sha, control_sha=control,
                  source_date_epoch=rel["epoch"], plan_sha256=hash_json(build_plan(args.sha, rel["epoch"])),
                  scheduler_hash=hash_json(scheduler_before))
            if not args.execute:
                return
            confirm(rel, control, old_sha)
            need(remote_main() == control and check_control(root, args.sha) == control, "Control changed during confirmation")
            receipt = gh(f"issues/comments/{args.review_comment_id}")
            need(validate_review(receipt, args.pr, rel["head"], rel["tree"]) == rel["review_fingerprint"],
                 "Review changed during confirmation")
            evidence = Path.home() / ".jscc" / "releases" / args.sha
            evidence.mkdir(mode=0o700, parents=True, exist_ok=False)
            write(evidence, "authorization.json", {**rel, "control_sha": control, "baseline": old_sha,
                  "method": "INTERACTIVE_OWNER_CONFIRMATION"})
            deploy(rel, control, src, work, evidence, before, old_job, old_rev, old_sha, scheduler_before=scheduler_before)
        finally:
            git(root, "worktree", "remove", "--force", str(src))

if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as e:
        event("STOP", reason=str(e))
        sys.exit(1)
