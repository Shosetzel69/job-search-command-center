#!/usr/bin/env python3
"""Offline standalone DEV product installer: materialize immutable Git sources and render native commands.
Never runs gcloud, reads secret values, connects to Nile or mutates a cloud resource.
"""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
try:
    from .render_dev_installation import render
except ImportError:
    from render_dev_installation import render

BLOCKED = {"jscc-dev", "jscc-shared", "jscc-test", "jscc-prod"}
BLOCKED_NUMBERS = {"828902654738", "998733117801", "458209223616"}
MANIFEST = "scripts/gcp/standalone_product_sources.json"
BASE_SECRETS = {"NILE_DATABASE_URL", "NILE_MIGRATION_DATABASE_URL", "GOOGLE_CLIENT_ID", "ALLOWED_GOOGLE_SUB"}
EMAIL_SECRETS = {"EMAIL_SMTP_USER", "EMAIL_SMTP_PASSWORD", "EMAIL_AUTH_HMAC_KEY"}

def fail(message):
    raise ValueError(message)

def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args], stderr=subprocess.DEVNULL)

def validate(config):
    keys = {"project","project_number","region","bucket","registry_name","service","job","migration_job",
            "build_sa","runtime_sa","migration_sa","frontend_origin","database_host","email_enabled","secrets"}
    if not isinstance(config,dict) or set(config) != keys:
        fail("Exact standalone installation keys required")
    c = config
    for k in keys - {"secrets","email_enabled"}:
        if not isinstance(c[k],str) or not c[k] or c[k].strip()!=c[k]:
            fail("Invalid field: "+k)
    if (not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]",c["project"])
            or c["project"] in BLOCKED or not re.fullmatch(r"[1-9][0-9]{5,14}",c["project_number"])
            or c["project_number"] in BLOCKED_NUMBERS):
        fail("New project identity required")
    if c["bucket"] != c["project"]+"-runtime-"+c["project_number"] or len(c["bucket"])>63:
        fail("Dedicated runtime bucket required")
    for k in ("service","job","migration_job","registry_name"):
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,62}",c[k]):
            fail("Invalid resource name")
    if len({c[k] for k in ("service","job","migration_job")}) != 3:
        fail("Distinct runtime resource names required")
    if not re.fullmatch(r"[a-z]+-[a-z]+[0-9]+",c["region"]):
        fail("Invalid regional location")
    for k in ("build_sa","runtime_sa","migration_sa"):
        if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]",c[k]):
            fail("Service account ID required")
    if len({c[k] for k in ("build_sa","runtime_sa","migration_sa")}) != 3:
        fail("Distinct service accounts required")
    origin=urlsplit(c["frontend_origin"])
    if (origin.scheme!="https" or not origin.hostname or origin.username or origin.password or origin.path
            or origin.query or origin.fragment or origin.netloc!=origin.hostname):
        fail("Canonical HTTPS frontend origin required")
    if not re.fullmatch(r"[A-Za-z0-9.-]+",c["database_host"]):
        fail("Explicit isolated Nile host required")
    if not isinstance(c["email_enabled"],bool):
        fail("email_enabled must be boolean")
    needed=BASE_SECRETS | (EMAIL_SECRETS if c["email_enabled"] else set())
    if not isinstance(c["secrets"],dict) or set(c["secrets"])!=needed:
        fail("Exact secret reference keys required")
    if any(not isinstance(v,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,255}:[1-9][0-9]*",v) for v in c["secrets"].values()):
        fail("Only local secret names and numeric versions permitted")
    if len({v.split(":")[0] for v in c["secrets"].values()}) != len(needed):
        fail("Distinct secret names required")
    return c

def source_files(root,sha):
    if not re.fullmatch(r"[a-f0-9]{40}",sha) or git(root,"rev-parse","HEAD").decode().strip()!=sha:
        fail("Checkout exact reviewed SHA first")
    if git(root,"status","--porcelain"):
        fail("Clean checkout required; write output outside repository")
    manifest=json.loads(git(root,"show",sha+":"+MANIFEST))
    paths=manifest.get("paths")
    if manifest.get("schema")!=1 or not isinstance(paths,list) or len(set(paths))!=len(paths):
        fail("Invalid source manifest")
    tracked={}
    for entry in git(root,"ls-tree","-r","-z",sha).split(b"\0"):
        if not entry: continue
        meta,path=entry.decode().split("\t",1)
        mode,kind,oid=meta.split()
        tracked[path]=(mode,kind,oid)
    docker=git(root,"show",sha+":Dockerfile").decode()
    py=set(re.findall(r"scripts/[\w-]+\.py",docker))
    fixed={"Dockerfile","Dockerfile.service","requirements-search.txt","command-api/package.json",
           "data/sources.json","data/source-categories.json","data/nomenclatures.json",
           "command-api/scripts/refresh-optimized-nile.mjs"}
    expected=fixed | py | {p for p in tracked if p.startswith(("command-api/src/","command-api/migrations/","frontend/src/","frontend/public/","shared/"))
                                  or p in {"frontend/package.json","frontend/index.html","frontend/postcss.config.js","frontend/tailwind.config.js","frontend/vite.config.js"}
                                  or re.fullmatch(r"command-api/scripts/db-.*\.mjs",p)}
    if set(paths)!=expected:
        fail("Product source path drift: review manifest and Dockerfile")
    for path in paths:
        if path not in tracked or tracked[path][0] not in ("100644","100755") or tracked[path][1]!="blob":
            fail("Nonregular or missing product source")
    return {p:tracked[p] for p in paths}

def native_plan(config,sha,service_digest=None,job_digest=None):
    c=validate(config)
    project=c["project"]; region=c["region"]
    sa=lambda k:c[k]+"@"+project+".iam.gserviceaccount.com"
    registry=region+"-docker.pkg.dev/"+project+"/"+c["registry_name"]
    scope=["--project",project,"--region",region]
    bind=dict(project=project,bucket=c["bucket"],job=c["job"],region=region,service=c["service"],
              build_project=project,build_region=region,registry=registry,build_service_account=sa("build_sa"))
    rendered=render(bind,sha)
    api={**rendered["service_env"],"FRONTEND_ORIGIN":c["frontend_origin"],
         "SERVICE_ORIGIN":c["frontend_origin"],"EMAIL_AUTH_ENABLED":"1" if c["email_enabled"] else "0",
         "JSCC_ALLOW_DEV_TEST_SHARED_DB_ROLE":"false"}
    job={**rendered["job_env"],"JSCC_ALLOW_DEV_TEST_SHARED_DB_ROLE":"false"}
    def envarg(d): return "^|^"+"|".join(k+"="+v for k,v in sorted(d.items()))
    def secrets(keys): return ",".join(k+"="+c["secrets"][k] for k in sorted(keys))
    setup=[
      ["gcloud","projects","describe",project,"--format=json"],
      ["gcloud","services","enable","run.googleapis.com","cloudbuild.googleapis.com","artifactregistry.googleapis.com","secretmanager.googleapis.com","storage.googleapis.com","--project",project],
      *[["gcloud","iam","service-accounts","create",c[k],"--project",project] for k in ("build_sa","runtime_sa","migration_sa")],
      ["gcloud","artifacts","repositories","create",c["registry_name"],"--repository-format=docker","--immutable-tags","--location",region,"--project",project],
      ["gcloud","storage","buckets","create","gs://"+c["bucket"],"--location",region,"--uniform-bucket-level-access","--public-access-prevention","--project",project]
    ]
    seeds=["applications.json","jobs.json","run-status.json","run-history.json","search-state.json","search-config.json","sources.json"]
    plan={"mode":"REVIEW_ONLY_NEVER_EXECUTED","source_sha":sha,"project":project,"project_number":c["project_number"],
          "setup_commands":setup,
          "build_command":["gcloud","builds","submit","product","--config=cloudbuild.json",*scope],
          "seed_commands":[["gcloud","storage","cp","--if-generation-match=0","--content-type=application/json","seed/"+p,"gs://"+c["bucket"]+"/seed/"+p,"--project",project] for p in seeds],
          "operator_gates":["Confirm project number/ownership and fresh project; no reuse of existing resources",
             "Approve API activation, resource creation and minimal IAM separately; no blanket project editor",
             "Create isolated Nile jobsearch_dev database and distinct runtime/migration principals; confirm provider database identity and single-writer separation",
             "Create pinned secret versions in target project only; no secret values in manifest",
             "Grant build identity registry writer and logging; grant runtime bucket object access and exact Search Job run-with-overrides; scoped secret access per role; approve precise IAM before running",
             "Configure canonical Google OAuth origin and optional Gmail SMTP; verify domain routing before public exposure",
             "Inspect existing resources and approved costs before any command; commands are not an execution script",
             "After paired build, independently verify digest provenance before rendering deploy commands",
             "Fresh DB bootstrap is a separate approved operation; never execute against existing DB; no auto retry or destructive rollback"],
          "service_env":api,"job_env":job,"build":rendered["build"]}
    if (service_digest is None)!=(job_digest is None): fail("Both digests required")
    if service_digest is not None:
        if any(not re.fullmatch(r"sha256:[a-f0-9]{64}",v) for v in (service_digest,job_digest)):
            fail("Exact immutable digests required")
        image=registry+"/jscc-service@"+service_digest
        plan["create_search_job"]=["gcloud","run","jobs","create",c["job"],*scope,"--image",registry+"/jscc@"+job_digest,
          "--service-account",sa("runtime_sa"),"--tasks=1","--parallelism=1","--max-retries=0","--task-timeout=60m",
          "--cpu=2","--memory=2Gi","--set-env-vars",envarg(job),"--set-secrets",secrets({"NILE_DATABASE_URL"})]
        mig_env={"APP_ENV":"dev","GCP_PROJECT_ID":project,"SOURCE_SHA":sha,"JSCC_ALLOW_DEV_TEST_SHARED_DB_ROLE":"false",
                 "JSCC_EXPECTED_DB_HOST":c["database_host"],"JSCC_STANDALONE_DB_BOOTSTRAP":"REFUSE"}
        plan["create_migration_job"]=["gcloud","run","jobs","create",c["migration_job"],*scope,"--image",image,
          "--service-account",sa("migration_sa"),"--tasks=1","--parallelism=1","--max-retries=0","--task-timeout=10m",
          "--command=node","--args=command-api/scripts/db-standalone-bootstrap.mjs","--set-env-vars",envarg(mig_env),
          "--set-secrets",secrets({"NILE_DATABASE_URL","NILE_MIGRATION_DATABASE_URL"})]
        plan["migration_execution_requires_separate_approval"]=["gcloud","run","jobs","execute",c["migration_job"],*scope,
          "--update-env-vars","JSCC_STANDALONE_DB_BOOTSTRAP=FRESH_DEV_DB:"+project,"--wait"]
        api_secrets=BASE_SECRETS-{"NILE_MIGRATION_DATABASE_URL"}
        if c["email_enabled"]: api_secrets |= EMAIL_SECRETS
        plan["create_private_service"]=["gcloud","run","deploy",c["service"],*scope,"--image",image,
           "--service-account",sa("runtime_sa"),"--no-allow-unauthenticated","--min-instances=0","--max-instances=2",
           "--cpu=1","--memory=512Mi","--set-env-vars",envarg(api),"--set-secrets",secrets(api_secrets)]
        plan["release_gate"]="Verify isolated schema and privileges, seed and private authenticated health, then owner approves ingress/domain and user acceptance. Never execute Search as part of install."
    return plan

def seed_payloads(search_config,source_catalog):
    if not isinstance(search_config,dict) or search_config.get("schema_version")!="1.0":
        fail("Explicit approved schema_version 1.0 search-config required")
    if not isinstance(source_catalog,dict) or not source_catalog:
        fail("Invalid source catalog")
    return {
       "applications.json":{"schema_version":"1.0","applications":[]},
       "jobs.json":{"schema_version":"1.0","generated_at":"2026-01-01T00:00:00+00:00","freshness_hours":24,"criteria":{},"records_inspected":0,"results":0,"excluded_count":0,"jobs":[]},
       "run-status.json":{"schema_version":"1.0","run_id":"gcp-bootstrap","status":"completed","started_at":"2026-01-01T00:00:00+00:00","completed_at":"2026-01-01T00:00:00+00:00","sources":[],"sources_processed":0,"records_inspected":0,"jobs_published":0,"excluded":0,"limitations":[]},
       "run-history.json":{"schema_version":"1.0","runs":[]},
       "search-state.json":{"schema_version":"1.0","query_progress":{},"job_first_seen":{},"usage":{}},
       "search-config.json":search_config,"sources.json":source_catalog}

def prepare(root,sha,config,search_config,out,sd=None,jd=None):
    root=root.resolve(); out=out.resolve()
    if out==root or root in out.parents or out.exists(): fail("New output directory outside checkout required")
    plan=native_plan(config,sha,sd,jd)
    tracked=source_files(root,sha)
    catalog=json.loads(git(root,"show",sha+":data/sources.json"))
    seeds=seed_payloads(search_config,catalog)
    out.mkdir(mode=0o700,parents=True,exist_ok=False)
    hashes={}
    for path,(mode,kind,oid) in sorted(tracked.items()):
        blob=git(root,"cat-file","blob",oid); dest=out/"product"/path
        dest.parent.mkdir(parents=True,exist_ok=True)
        dest.write_bytes(blob); dest.chmod(0o755 if mode=="100755" else 0o644)
        hashes[path]=hashlib.sha256(blob).hexdigest()
    def write(path,obj):
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_text(json.dumps(obj,indent=2,sort_keys=True)+"\n",encoding="utf-8")
    for name,payload in seeds.items(): write(out/"seed"/name,payload)
    write(out/"cloudbuild.json",plan.pop("build"))
    write(out/"plan.json",plan)
    write(out/"source-manifest.json",{"source_sha":sha,"file_sha256":hashes})
    print(json.dumps({"status":"PREPARED_NOT_EXECUTED","source_sha":sha,"files":len(hashes),"output":str(out)}))

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root",type=Path,required=True)
    parser.add_argument("--sha",required=True)
    parser.add_argument("--config",type=Path,required=True)
    parser.add_argument("--search-config",type=Path,required=True)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--service-digest")
    parser.add_argument("--job-digest")
    a=parser.parse_args()
    prepare(a.root,a.sha,json.loads(a.config.read_text()),json.loads(a.search_config.read_text()),a.out,a.service_digest,a.job_digest)

if __name__=="__main__":
    main()
