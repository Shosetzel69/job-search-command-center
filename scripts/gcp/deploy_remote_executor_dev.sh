#!/usr/bin/env bash
set -euo pipefail

PROJECT=jscc-dev
REGION=europe-west1
DEPLOYER="jscc-ops-deployer-dev@$PROJECT.iam.gserviceaccount.com"
OPS_BUCKET="${OPS_BUCKET:-jscc-dev-ops-state}"
RUNTIME_BUCKET="${GCP_RUNTIME_BUCKET:?GCP_RUNTIME_BUCKET required}"
GATEWAY_IMAGE="${GATEWAY_IMAGE:?digest-pinned GATEWAY_IMAGE required}"
WORKER_IMAGE="${WORKER_IMAGE:?digest-pinned WORKER_IMAGE required}"
SOURCE_SHA="${SOURCE_SHA:?SOURCE_SHA required}"
DEV_BASE_URL="${DEV_BASE_URL:?DEV_BASE_URL required}"
LEGACY_CHATGPT_CLIENT_ID="${LEGACY_CHATGPT_CLIENT_ID:-}"

[[ "$DEV_BASE_URL" == https://* ]]
[[ "$GATEWAY_IMAGE" == *@sha256:* && "$WORKER_IMAGE" == *@sha256:* ]]
[[ "$SOURCE_SHA" =~ ^[0-9a-f]{40}$ ]]

GATEWAY_DIGEST="${GATEWAY_IMAGE##*@}"
WORKER_DIGEST="${WORKER_IMAGE##*@}"

LOG_LOCATION="$(gcloud logging buckets list --project="$PROJECT" --format=json | python3 -c 'import json,re,sys
for b in json.load(sys.stdin):
    name=str(b.get("name",""))
    m=re.match(r"^projects/[^/]+/locations/([^/]+)/buckets/_Default$",name)
    if m:
        print(m.group(1))
        break
')"
[[ -n "$LOG_LOCATION" ]] || { echo "cannot resolve _Default log bucket location" >&2; exit 3; }

gcloud run jobs describe jscc-diagnostics-dev \
  --project="$PROJECT" \
  --region="$REGION" \
  --impersonate-service-account="$DEPLOYER" >/dev/null

# Resolve the existing DEV-only Workspace Manager before any workload mutation.
# The gateway's set-env-vars replaces its entire plain environment; include the
# manager binding explicitly so a legacy release cannot silently disable it.
DEV_WORKSPACE_MANAGER_URL="$(gcloud run services describe jscc-dev-workspace-manager \
  --project="$PROJECT" \
  --region="$REGION" \
  --impersonate-service-account="$DEPLOYER" \
  --format='value(status.url)')"
[[ "$DEV_WORKSPACE_MANAGER_URL" =~ ^https://jscc-dev-workspace-manager-[a-z0-9-]+([.]a)?[.]run[.]app$ ]] || {
  echo "DEV Workspace Manager URL missing or invalid; refusing legacy deployment" >&2
  exit 3
}

# The old set-env-vars route cannot preserve activated operator bindings.
# Observe desired and effective revision before either workload is mutated.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ "$(python3 "$SCRIPT_DIR/cloud_run_v2_read.py" "$PROJECT" "$REGION" jscc-ops-gateway-dev ops-legacy-deploy)" == JSCC_LEGACY_OPS_DEPLOY_ALLOWED ]]

gcloud run jobs deploy jscc-diagnostics-dev \
  --project="$PROJECT" \
  --region="$REGION" \
  --impersonate-service-account="$DEPLOYER" \
  --image="$WORKER_IMAGE" \
  --service-account="jscc-diagnostics-dev@$PROJECT.iam.gserviceaccount.com" \
  --tasks=1 \
  --max-retries=0 \
  --task-timeout=15m \
  --set-env-vars="GCP_PROJECT=$PROJECT,GCP_REGION=$REGION,OPS_BUCKET=$OPS_BUCKET,GCP_RUNTIME_BUCKET=$RUNTIME_BUCKET,SOURCE_SHA=$SOURCE_SHA,GATEWAY_IMAGE_DIGEST=$GATEWAY_DIGEST,WORKER_IMAGE_DIGEST=$WORKER_DIGEST,DIAGNOSTICS_JOB=jscc-diagnostics-dev,DEV_BASE_URL=$DEV_BASE_URL,LOG_VIEW_RESOURCE=projects/$PROJECT/locations/$LOG_LOCATION/buckets/_Default/views/jscc-ops-dev"

# Routine deploy deliberately preserves the gateway's existing Secret Manager
# version bindings. Bootstrap/provisioning owns secret-version selection.
gcloud run deploy jscc-ops-gateway-dev \
  --project="$PROJECT" \
  --region="$REGION" \
  --impersonate-service-account="$DEPLOYER" \
  --image="$GATEWAY_IMAGE" \
  --service-account="jscc-ops-gateway-dev@$PROJECT.iam.gserviceaccount.com" \
  --min=0 \
  --max=1 \
  --concurrency=20 \
  --timeout=60 \
  --remove-secrets=OAUTH_CLIENT_SIGNING_KEY \
  --set-env-vars="GCP_PROJECT=$PROJECT,GCP_REGION=$REGION,OPS_BUCKET=$OPS_BUCKET,GCP_RUNTIME_BUCKET=$RUNTIME_BUCKET,SOURCE_SHA=$SOURCE_SHA,GATEWAY_IMAGE_DIGEST=$GATEWAY_DIGEST,WORKER_IMAGE_DIGEST=$WORKER_DIGEST,DIAGNOSTICS_JOB=jscc-diagnostics-dev,DEV_WORKSPACE_MANAGER_URL=$DEV_WORKSPACE_MANAGER_URL,LEGACY_CHATGPT_CLIENT_ID=$LEGACY_CHATGPT_CLIENT_ID"

echo "Remote Executor DEV updated through dedicated deployer identity."
