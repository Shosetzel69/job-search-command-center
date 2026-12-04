#!/usr/bin/env python3
"""Render an explicit DEV-only installation binding and native build config.
No cloud calls, deployment, secrets, or mutations. Existing routes unchanged.
"""
import argparse
import json
import re
from pathlib import Path

def validate(config):
    keys = {"project", "bucket", "job", "region", "service", "build_project", "build_region", "registry", "build_service_account"}
    if not isinstance(config, dict) or set(config) != keys:
        raise ValueError("Exact installation keys required")
    if any(not isinstance(v, str) or not v or v.strip() != v for v in config.values()):
        raise ValueError("Invalid installation value")
    for k in ("project", "build_project"):
        if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", config[k]) or config[k] in {"jscc-prod", "jscc-test"}:
            raise ValueError("Invalid or protected project")
    for k in ("region", "build_region", "service", "job"):
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,62}", config[k]):
            raise ValueError("Invalid resource name")
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]", config["bucket"]):
        raise ValueError("Invalid bucket")
    prefix = config["build_region"] + "-docker.pkg.dev/" + config["build_project"] + "/"
    if not config["registry"].startswith(prefix) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,62}", config["registry"][len(prefix):]):
        raise ValueError("Registry identity mismatch")
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]@" + re.escape(config["build_project"]) + r"\.iam\.gserviceaccount\.com", config["build_service_account"]):
        raise ValueError("Build identity mismatch")
    return config

def render(config, sha):
    c = validate(config)
    if not re.fullmatch(r"[a-f0-9]{40}", sha):
        raise ValueError("Exact source SHA required")
    binding = json.dumps({k: c[k] for k in ("project", "bucket", "job", "region")}, separators=(",", ":"))
    common = {"APP_ENV": "dev", "GCP_PROJECT_ID": c["project"], "GCP_REGION": c["region"], "GCP_RUNTIME_BUCKET": c["bucket"], "JSCC_DEV_INSTALLATION": binding, "SOURCE_SHA": sha}
    images = [c["registry"] + "/" + role + ":" + sha for role in ("jscc", "jscc-service")]
    steps = [{"name": "gcr.io/cloud-builders/docker", "args": ["build", "--pull", "--file", dockerfile, "--build-arg", "GIT_SHA=" + sha, "--tag", image, "."]} for dockerfile, image in zip(("Dockerfile", "Dockerfile.service"), images)]
    build = {"steps": steps, "images": images, "serviceAccount": "projects/" + c["build_project"] + "/serviceAccounts/" + c["build_service_account"], "options": {"logging": "CLOUD_LOGGING_ONLY"}, "timeout": "1800s"}
    return {"service_env": {**common, "JSCC_RUNTIME_BACKEND": "gcp", "GCP_SEARCH_JOB": c["job"], "SEARCH_MODE": "disabled", "RUNTIME_DATA_SHA": sha}, "job_env": {**common, "CLOUD_RUN_JOB": c["job"]}, "build": build}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("sha")
    args = parser.parse_args()
    print(json.dumps(render(json.loads(args.manifest.read_text()), args.sha), indent=2))

if __name__ == "__main__":
    main()
